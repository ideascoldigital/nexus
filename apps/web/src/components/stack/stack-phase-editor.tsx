"use client";

import { ArrowDown, ArrowUp, Plus, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { SimpleSelect } from "@/components/ui/simple-select";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useT } from "@/i18n/provider";
import type { Key } from "@/i18n/translate";
import { nodePhases } from "@/lib/stack/phases";
import type {
  ExecKind,
  PhaseRole,
  StackNodeInput,
  StackPhase,
} from "@/lib/stack/types";

const ROLES: Array<{ value: PhaseRole; label: Key<"features">; hint: Key<"features"> }> = [
  { value: "install", label: "phaseRoleInstall", hint: "phaseRoleInstallHint" },
  { value: "build", label: "phaseRoleBuild", hint: "phaseRoleBuildHint" },
  { value: "services", label: "phaseRoleServices", hint: "phaseRoleServicesHint" },
  { value: "run", label: "phaseRoleRun", hint: "phaseRoleRunHint" },
  { value: "stop", label: "phaseRoleStop", hint: "phaseRoleStopHint" },
];

const EXECS: Array<{ value: ExecKind; label: Key<"features">; hint: Key<"features"> }> = [
  { value: "host", label: "phaseExecHost", hint: "phaseExecHostHint" },
  { value: "compose", label: "phaseExecCompose", hint: "phaseExecComposeHint" },
  {
    value: "compose-extern",
    label: "phaseExecRepoCompose",
    hint: "phaseExecRepoComposeHint",
  },
  { value: "container", label: "phaseExecContainer", hint: "phaseExecContainerHint" },
];

/** Install and build prepare a checkout; they never run it. */
const HOST_ONLY_ROLES: PhaseRole[] = ["install", "build"];

type Props = {
  node: StackNodeInput;
  onChange: (patch: Partial<StackNodeInput>) => void;
};

/**
 * Edits a node's phases directly. The command fields above this panel stay the
 * quick path for the common node; this is what a mixed repo needs — one that
 * installs on the host, brings infra up in Docker, then runs the app.
 *
 * Phases are the source of truth on save, so an edit here wins over the fields
 * above: the server writes the command columns back from whatever is set here.
 */
export function StackPhaseEditor({ node, onChange }: Props) {
  const t = useT("features");
  const tc = useT("common");
  // A node that has never been edited shows its derived phases, so the panel is
  // never blank and the first edit starts from what the node actually does.
  const phases = nodePhases(node);

  const commit = (next: StackPhase[]) => onChange({ phases: next });

  const patch = (index: number, changes: Partial<StackPhase>) =>
    commit(phases.map((p, i) => (i === index ? { ...p, ...changes } : p)));

  const remove = (index: number) =>
    commit(phases.filter((_, i) => i !== index));

  const move = (index: number, delta: number) => {
    const target = index + delta;
    if (target < 0 || target >= phases.length) return;
    const next = [...phases];
    [next[index], next[target]] = [next[target], next[index]];
    commit(next);
  };

  const add = () =>
    commit([
      ...phases,
      { role: "run", exec: "host", command: "", workdir: node.workdir ?? null },
    ]);

  return (
    <div className="space-y-2 rounded-lg border border-border/60 p-2.5">
      <div className="flex items-center justify-between gap-2">
        <Label className="text-sm">{t("phaseTitle")}</Label>
        <Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={add}>
          <Plus className="mr-1 h-3 w-3" />
          {tc("add")}
        </Button>
      </div>
      <p className="text-[11px] text-muted-foreground">
        {t("phaseHint")}
      </p>

      {phases.length === 0 ? (
        <p className="text-[11px] text-muted-foreground">
          {t("phaseEmpty")}
        </p>
      ) : null}

      {phases.map((phase, i) => {
        const hostOnly = HOST_ONLY_ROLES.includes(phase.role);
        return (
          <div
            key={i}
            className="space-y-1.5 rounded-md border border-border/40 bg-secondary/20 p-2"
          >
            <div className="flex items-center gap-1">
              <SimpleSelect
                size="sm"
                className="flex-1 text-[11px]"
                aria-label={t("phaseRoleAria")}
                value={phase.role}
                onChange={(v) => {
                  const role = v as PhaseRole;
                  patch(i, {
                    role,
                    // Install and build cannot be anything but host steps.
                    ...(HOST_ONLY_ROLES.includes(role) ? { exec: "host" as ExecKind } : {}),
                  });
                }}
                options={ROLES.map((r) => ({ value: r.value, label: t(r.label), description: t(r.hint) }))}
              />
              <SimpleSelect
                size="sm"
                className="flex-1 text-[11px]"
                aria-label={hostOnly ? t("phaseExecAriaHostOnly") : t("phaseExecAria")}
                value={phase.exec}
                disabled={hostOnly}
                onChange={(v) => patch(i, { exec: v as ExecKind })}
                options={EXECS.map((x) => ({ value: x.value, label: t(x.label), description: t(x.hint) }))}
              />
              <Button
                size="sm"
                variant="ghost"
                className="h-7 w-7 shrink-0 p-0"
                aria-label={t("phaseMoveUp")}
                disabled={i === 0}
                onClick={() => move(i, -1)}
              >
                <ArrowUp className="h-3 w-3" />
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className="h-7 w-7 shrink-0 p-0"
                aria-label={t("phaseMoveDown")}
                disabled={i === phases.length - 1}
                onClick={() => move(i, 1)}
              >
                <ArrowDown className="h-3 w-3" />
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className="h-7 w-7 shrink-0 p-0"
                aria-label={t("phaseRemove")}
                onClick={() => remove(i)}
              >
                <X className="h-3 w-3" />
              </Button>
            </div>

            <Input
              className="h-8 font-mono text-xs"
              value={phase.command ?? ""}
              placeholder={t("phaseCommandPlaceholder")}
              aria-label={t("phaseCommandAria")}
              onChange={(e) => patch(i, { command: e.target.value || null })}
            />

            {phase.exec !== "host" ? (
              <Input
                className="h-8 font-mono text-xs"
                value={phase.composePath ?? ""}
                placeholder={t("phaseComposePlaceholder")}
                aria-label={t("phaseComposeAria")}
                onChange={(e) =>
                  patch(i, { composePath: e.target.value || null })
                }
              />
            ) : null}

            {phase.provides?.length ? (
              <p className="text-[11px] text-muted-foreground">
                {t.rich(
                  "phaseStarts",
                  { services: phase.provides.join(", ") },
                  { mono: (c) => <span className="font-mono">{c}</span> },
                )}
              </p>
            ) : null}

            {phase.role !== "stop" ? (
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-muted-foreground">
                  {t("phaseDetached")}
                </span>
                <Switch
                  checked={!!phase.detached}
                  aria-label={t("phaseDetachedAria")}
                  onCheckedChange={(checked) =>
                    patch(i, { detached: checked || undefined })
                  }
                />
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
