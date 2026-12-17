"use client";

/**
 * Backup & migration panel. Spec: `specs/18-config-export-import.md`.
 *
 * Two halves with deliberately different shapes:
 *
 * - **Export** is one click. The only decision that changes what leaves the
 *   machine is "include secrets", which reveals a passphrase field because a
 *   sealed file is the only form secrets are allowed to travel in.
 * - **Import** is never one click. Dropping a file runs a *dry run* and shows
 *   the plan; Apply is a second, separate action. `replace` adds a third gate,
 *   because it deletes rows the file does not carry.
 */

import { useRef, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  AlertTriangle,
  Download,
  FileJson,
  Loader2,
  Lock,
  Upload,
  Users,
} from "lucide-react";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { TeamInstallDialog } from "@/components/bots/team-install-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/hooks/use-toast";
import { useT } from "@/i18n/provider";
import type { Translator } from "@/i18n/translate";
import { NO_AUTOFILL } from "@/lib/utils";
import { getProjects } from "@/services/projects";
import {
  MIN_PASSPHRASE,
  commitImport,
  downloadExport,
  fileIsEncrypted,
  previewImport,
  type ImportMode,
  type ImportPlan,
} from "@/services/export";

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error ? err.message : fallback;
}

/** Sum a plan's per-model counts into one create/update/delete triple. */
function totals(plan: ImportPlan) {
  let create = 0;
  let update = 0;
  let del = 0;
  for (const project of plan.projects) {
    for (const c of Object.values(project.counts)) {
      create += c.create;
      update += c.update;
      del += c.delete;
    }
  }
  return { create, update, delete: del };
}

/** "3 created · 1 updated", with " · 2 deleted" only when something is. */
function totalsLine(t: Translator<"settings">, n: { create: number; update: number; delete: number }) {
  const parts = [
    t("backupCountCreated", { count: n.create }),
    t("backupCountUpdated", { count: n.update }),
  ];
  if (n.delete) parts.push(t("backupCountDeleted", { count: n.delete }));
  return parts.join(" · ");
}

export function BackupMigrationSection() {
  const [team, setTeam] = useState(false);
  const t = useT("settings");
  return (
    <div className="space-y-6">
      <ExportCard />
      <ImportCard />
      {/* The other thing that arrives from outside: somebody's team folder.
          Making your own is a conversation in the New bot dialog (D-127); this
          is for a folder a person handed you, which is why it lives here. */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Users className="h-4 w-4" />
            {t("backupTeamTitle")}
          </CardTitle>
          <CardDescription>{t("backupTeamDescription")}</CardDescription>
        </CardHeader>
        <CardContent>
          <Button variant="secondary" onClick={() => setTeam(true)}>
            {t("backupTeamRead")}
          </Button>
        </CardContent>
      </Card>
      <TeamInstallDialog open={team} onClose={() => setTeam(false)} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------

function ExportCard() {
  const { toast } = useToast();
  const t = useT("settings");
  const tc = useT("common");
  const [includeSecrets, setIncludeSecrets] = useState(false);
  const [includeConversations, setIncludeConversations] = useState(false);
  const [template, setTemplate] = useState(false);
  const [onlySelected, setOnlySelected] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [passphrase, setPassphrase] = useState("");
  const [busy, setBusy] = useState(false);

  // Fetched lazily: the list only matters once "only selected" is on.
  const { data: projects } = useQuery({
    queryKey: ["projects"],
    queryFn: getProjects,
    enabled: onlySelected,
  });

  const secretsAllowed = !template;
  const passphraseTooShort =
    secretsAllowed && includeSecrets && passphrase.length < MIN_PASSPHRASE;
  const nothingSelected = onlySelected && selectedIds.size === 0;

  const toggleProject = (id: string, on: boolean) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  const run = async () => {
    setBusy(true);
    try {
      const filename = await downloadExport({
        scope: onlySelected
          ? { kind: "project", projectIds: [...selectedIds] }
          : { kind: "all" },
        template,
        includeSecrets: secretsAllowed && includeSecrets,
        includeConversations: !template && includeConversations,
        passphrase:
          secretsAllowed && includeSecrets ? passphrase : undefined,
      });
      toast({ title: t("backupExportDownloaded"), description: filename });
      setPassphrase("");
    } catch (err) {
      toast({
        title: t("backupExportFailed"),
        description: errorMessage(err, tc("somethingWentWrong")),
        variant: "destructive",
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Download className="h-5 w-5" />
          {t("backupExportTitle")}
        </CardTitle>
        <CardDescription>{t("backupExportDescription")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1">
            <Label className="text-base font-medium">
              {t("backupOnlySelected")}
            </Label>
            <p className="text-sm text-muted-foreground">
              {t("backupOnlySelectedDesc")}
            </p>
          </div>
          <Switch checked={onlySelected} onCheckedChange={setOnlySelected} />
        </div>

        {onlySelected && (
          <div className="space-y-2 rounded-lg border p-4">
            {projects === undefined ? (
              <p className="text-sm text-muted-foreground">{t("backupLoadingProjects")}</p>
            ) : projects.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("backupNoProjects")}</p>
            ) : (
              projects.map((p) => (
                <div
                  key={p.id}
                  className="flex items-center justify-between gap-4"
                >
                  <span className="text-sm">{p.name}</span>
                  <Switch
                    checked={selectedIds.has(p.id)}
                    onCheckedChange={(on) => toggleProject(p.id, on)}
                  />
                </div>
              ))
            )}
          </div>
        )}

        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1">
            <Label className="text-base font-medium">{t("backupAsTemplate")}</Label>
            <p className="text-sm text-muted-foreground">
              {t("backupAsTemplateDesc")}
            </p>
          </div>
          <Switch checked={template} onCheckedChange={setTemplate} />
        </div>

        {!template && (
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1">
            <Label className="text-base font-medium">{t("backupIncludeSecrets")}</Label>
            <p className="text-sm text-muted-foreground">
              {t("backupIncludeSecretsDesc")}
            </p>
          </div>
          <Switch checked={includeSecrets} onCheckedChange={setIncludeSecrets} />
        </div>
        )}

        {!template && includeSecrets && (
          <div className="space-y-2 rounded-lg border border-amber-500/40 bg-amber-500/5 p-4">
            <div className="flex items-center gap-2">
              <Lock className="h-4 w-4 text-amber-600" />
              <Label htmlFor="export-passphrase" className="font-medium">
                {t("backupPassphrase")}
              </Label>
            </div>
            <p className="text-sm text-muted-foreground">
              {t("backupPassphraseDesc")}
            </p>
            <Input
              id="export-passphrase"
              type="password"
              autoComplete="new-password"
              {...NO_AUTOFILL}
              placeholder={t("backupPassphraseMin", { min: MIN_PASSPHRASE })}
              value={passphrase}
              onChange={(e) => setPassphrase(e.target.value)}
            />
          </div>
        )}

        {!template && (
          <div className="flex items-start justify-between gap-4">
            <div className="space-y-1">
              <Label className="text-base font-medium">
                {t("backupIncludeConversations")}
              </Label>
              <p className="text-sm text-muted-foreground">
                {t("backupIncludeConversationsDesc")}
              </p>
            </div>
            <Switch
              checked={includeConversations}
              onCheckedChange={setIncludeConversations}
            />
          </div>
        )}

        <Button
          onClick={run}
          disabled={busy || passphraseTooShort || nothingSelected}
        >
          {busy ? (
            <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />
          ) : (
            <Download className="h-4 w-4 mr-1.5" />
          )}
          {t("backupDownload")}
        </Button>
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Import
// ---------------------------------------------------------------------------

function ImportCard() {
  const { toast } = useToast();
  const t = useT("settings");
  const tc = useT("common");
  const fileInput = useRef<HTMLInputElement>(null);

  const [filename, setFilename] = useState<string | null>(null);
  const [data, setData] = useState<unknown>(null);
  const [encrypted, setEncrypted] = useState(false);
  const [passphrase, setPassphrase] = useState("");
  const [pathRoot, setPathRoot] = useState("");
  const [mode, setMode] = useState<ImportMode>("merge");
  const [plan, setPlan] = useState<ImportPlan | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmReplace, setConfirmReplace] = useState(false);

  const reset = () => {
    setFilename(null);
    setData(null);
    setEncrypted(false);
    setPassphrase("");
    setPlan(null);
    if (fileInput.current) fileInput.current.value = "";
  };

  const onPick = async (file: File | undefined) => {
    if (!file) return;
    // The plan belongs to the previous file — drop it before anything else, or
    // a failed parse would leave a stale plan next to a new filename.
    setPlan(null);
    setPassphrase("");
    try {
      const parsed: unknown = JSON.parse(await file.text());
      setData(parsed);
      setFilename(file.name);
      setEncrypted(fileIsEncrypted(parsed));
    } catch {
      reset();
      toast({
        title: t("backupReadFailed"),
        description: t("backupNotJson"),
        variant: "destructive",
      });
    }
  };

  const preview = async () => {
    if (!data) return;
    setBusy(true);
    try {
      const result = await previewImport({
        data,
        mode,
        pathRoot: pathRoot || undefined,
        passphrase: encrypted ? passphrase : undefined,
      });
      setPlan(result);
    } catch (err) {
      setPlan(null);
      toast({
        title: t("backupPreviewFailed"),
        description: errorMessage(err, tc("somethingWentWrong")),
        variant: "destructive",
      });
    } finally {
      setBusy(false);
    }
  };

  const apply = async () => {
    if (!data) return;
    setBusy(true);
    try {
      const result = await commitImport({
        data,
        mode,
        pathRoot: pathRoot || undefined,
        passphrase: encrypted ? passphrase : undefined,
      });
      setPlan(result);
      if (result.ok) {
        toast({
          title: t("backupImportApplied"),
          description: `${t("backupCountProjects", { count: result.projects.length })} · ${totalsLine(t, totals(result))}`,
        });
        // A full reload is the honest move: this rewrites projects, catalogs
        // and settings, so every cached query on the page is now suspect.
        setTimeout(() => window.location.reload(), 1200);
      } else {
        toast({
          title: t("backupImportRefused"),
          description: result.errors[0] ?? t("backupSeeDetails"),
          variant: "destructive",
        });
      }
    } catch (err) {
      toast({
        title: t("backupImportFailed"),
        description: errorMessage(err, tc("somethingWentWrong")),
        variant: "destructive",
      });
    } finally {
      setBusy(false);
    }
  };

  const needsPassphrase = encrypted && passphrase.length === 0;
  const canPreview = !!data && !busy && !needsPassphrase;
  const canApply = !!plan && plan.ok && !busy;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Upload className="h-5 w-5" />
          {t("backupImportTitle")}
        </CardTitle>
        <CardDescription>{t("backupImportDescription")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        <div className="space-y-2">
          <Label htmlFor="import-file">{t("backupExportFile")}</Label>
          <div className="flex items-center gap-3">
            <Input
              id="import-file"
              ref={fileInput}
              type="file"
              accept=".json,.enc,application/json"
              onChange={(e) => void onPick(e.target.files?.[0])}
              className="max-w-md"
            />
            {filename && (
              <Badge variant="secondary" className="gap-1.5">
                <FileJson className="h-3.5 w-3.5" />
                {filename}
              </Badge>
            )}
            {encrypted && (
              <Badge variant="outline" className="gap-1.5">
                <Lock className="h-3.5 w-3.5" />
                {t("backupEncrypted")}
              </Badge>
            )}
          </div>
        </div>

        {encrypted && (
          <div className="space-y-2">
            <Label htmlFor="import-passphrase">{t("backupPassphrase")}</Label>
            <Input
              id="import-passphrase"
              type="password"
              autoComplete="off"
              {...NO_AUTOFILL}
              placeholder={t("backupPassphrasePlaceholder")}
              value={passphrase}
              onChange={(e) => setPassphrase(e.target.value)}
              className="max-w-md"
            />
          </div>
        )}

        <div className="space-y-2">
          <Label htmlFor="import-path-root">{t("backupPathRoot")}</Label>
          <p className="text-sm text-muted-foreground">
            {t("backupPathRootDesc")}
          </p>
          <Input
            id="import-path-root"
            placeholder={t("backupPathRootPlaceholder")}
            value={pathRoot}
            onChange={(e) => setPathRoot(e.target.value)}
            className="max-w-md font-mono text-sm"
          />
        </div>

        <div className="space-y-2">
          <Label htmlFor="import-mode">{t("backupMode")}</Label>
          <Select
            value={mode}
            onValueChange={(v) => {
              setMode(v as ImportMode);
              // The plan is mode-specific — `replace` counts deletions that
              // `merge` does not. Showing the old one would understate it.
              setPlan(null);
            }}
          >
            <SelectTrigger id="import-mode" className="max-w-md">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="merge">
                {t("backupModeMerge")}
              </SelectItem>
              <SelectItem value="replace">
                {t("backupModeReplace")}
              </SelectItem>
            </SelectContent>
          </Select>
          {mode === "replace" && (
            <p className="text-sm text-amber-600 flex items-start gap-1.5">
              <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
              {t("backupReplaceWarning")}
            </p>
          )}
        </div>

        <div className="flex gap-2">
          <Button variant="outline" onClick={preview} disabled={!canPreview}>
            {busy && !plan ? (
              <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />
            ) : null}
            {t("backupPreview")}
          </Button>
          <Button
            onClick={() => {
              if (mode === "replace") setConfirmReplace(true);
              else void apply();
            }}
            disabled={!canApply}
          >
            {busy && plan ? (
              <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />
            ) : null}
            {t("backupApply")}
          </Button>
          {(filename || plan) && (
            <Button variant="ghost" onClick={reset} disabled={busy}>
              {t("backupClear")}
            </Button>
          )}
        </div>

        {plan && <PlanReport plan={plan} />}
      </CardContent>

      <AlertDialog
        open={confirmReplace}
        onOpenChange={(open) => {
          if (!open) setConfirmReplace(false);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("backupReplaceTitle")}</AlertDialogTitle>
            <AlertDialogDescription>
              {plan
                ? t("backupReplaceConfirm", {
                    count: totals(plan).delete,
                    projects: t("backupCountProjects", { count: plan.projects.length }),
                    created: totals(plan).create,
                    updated: totals(plan).update,
                  })
                : t("backupReplaceNoPlan")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{tc("cancel")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setConfirmReplace(false);
                void apply();
              }}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {t("backupReplace")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Plan report
// ---------------------------------------------------------------------------

function CountPills({
  counts,
}: {
  counts: { create: number; update: number; delete: number };
}) {
  return (
    <span className="flex gap-1.5 text-xs">
      {counts.create > 0 && (
        <span className="text-emerald-600">+{counts.create}</span>
      )}
      {counts.update > 0 && (
        <span className="text-muted-foreground">~{counts.update}</span>
      )}
      {counts.delete > 0 && (
        <span className="text-destructive">−{counts.delete}</span>
      )}
      {counts.create === 0 && counts.update === 0 && counts.delete === 0 && (
        <span className="text-muted-foreground">—</span>
      )}
    </span>
  );
}

function PlanReport({ plan }: { plan: ImportPlan }) {
  const t = useT("settings");
  const sums = totals(plan);
  const bold = { b: (c: ReactNode) => <span className="font-medium text-foreground">{c}</span> };

  return (
    <div className="space-y-4 rounded-lg border p-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className="font-medium">
            {plan.dryRun ? t("backupPlanned") : t("backupApplied")}
          </span>
          <Badge variant={plan.ok ? "secondary" : "destructive"}>
            {plan.ok
              ? plan.mode === "replace"
                ? t("backupModeReplaceShort")
                : t("backupModeMergeShort")
              : t("backupRefused")}
          </Badge>
        </div>
        <span className="text-sm text-muted-foreground">
          {totalsLine(t, sums)}
        </span>
      </div>

      {plan.errors.length > 0 && (
        <div className="space-y-1 rounded-md border border-destructive/50 bg-destructive/5 p-3">
          {plan.errors.map((e) => (
            <p key={e} className="text-sm text-destructive flex gap-1.5">
              <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
              {e}
            </p>
          ))}
        </div>
      )}

      {plan.warnings.length > 0 && (
        <div className="space-y-1">
          {plan.warnings.map((w) => (
            <p key={w} className="text-sm text-amber-600 flex gap-1.5">
              <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
              {w}
            </p>
          ))}
        </div>
      )}

      {plan.projects.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-muted-foreground">
                <th className="pb-2 pr-4 font-medium">{t("backupColProject")}</th>
                <th className="pb-2 pr-4 font-medium">{t("backupColRepos")}</th>
                <th className="pb-2 pr-4 font-medium">{t("backupColStack")}</th>
                <th className="pb-2 pr-4 font-medium">{t("backupColFeatures")}</th>
                <th className="pb-2 pr-4 font-medium">{t("backupColEnvVars")}</th>
                <th className="pb-2 font-medium">{t("backupColSchedules")}</th>
              </tr>
            </thead>
            <tbody>
              {plan.projects.map((p) => (
                <tr key={p.id} className="border-t">
                  <td className="py-2 pr-4">
                    <span className="font-medium">{p.name}</span>{" "}
                    <span className="text-xs text-muted-foreground">
                      {p.action === "update" ? t("backupActionUpdate") : t("backupActionCreate")}
                    </span>
                  </td>
                  <td className="py-2 pr-4">
                    <CountPills counts={p.counts.repositories} />
                  </td>
                  <td className="py-2 pr-4">
                    <CountPills counts={p.counts.stackNodes} />
                  </td>
                  <td className="py-2 pr-4">
                    <CountPills counts={p.counts.features} />
                  </td>
                  <td className="py-2 pr-4">
                    <CountPills counts={p.counts.envVars} />
                  </td>
                  <td className="py-2">
                    <CountPills counts={p.counts.schedules} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* What the import cannot do for you — a checklist, not a failure. */}
      <div className="space-y-1.5 text-sm text-muted-foreground">
        {plan.credentials.needsSecret.length > 0 && (
          <p>
            {t.rich(
              "backupNeedsSecret",
              {
                count: plan.credentials.needsSecret.length,
                names: plan.credentials.needsSecret.join(", "),
              },
              bold,
            )}
          </p>
        )}
        {plan.envVars.needsValue > 0 && (
          <p>{t.rich("backupEnvEmpty", { count: plan.envVars.needsValue }, bold)}</p>
        )}
        {plan.schedules.importedDisabled > 0 && (
          <p>
            {t.rich("backupSchedulesDisabled", { count: plan.schedules.importedDisabled }, bold)}
          </p>
        )}
        {plan.projects.some((p) => p.paths.some((x) => !x.existsOnDisk)) && (
          <p>{t("backupFoldersMissing")}</p>
        )}
      </div>
    </div>
  );
}
