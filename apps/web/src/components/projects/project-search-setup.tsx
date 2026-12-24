"use client";

import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { formatDistanceToNow } from "date-fns";
import { es } from "date-fns/locale";
import {
  AlertCircle,
  CheckCircle2,
  Database,
  Loader2,
  Search,
  Sparkles,
  Trash2,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { SimpleSelect } from "@/components/ui/simple-select";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import { useT } from "@/i18n/provider";
import {
  getEmbedderHealth,
  installEmbeddingModel,
  installSearchEngine,
  getIndexStatus,
  runIndex,
  dropIndex,
  searchProject,
  type SearchHit,
  type GroupedSearchResults,
  type InstallProgress,
} from "@/services/projects";

type Props = { projectId: string };

export function ProjectSearchSetup({ projectId }: Props) {
  const t = useT("projects");
  const tc = useT("common");
  const qc = useQueryClient();

  const health = useQuery({
    queryKey: ["embedder-health"],
    queryFn: getEmbedderHealth,
    refetchInterval: 10_000,
  });

  const status = useQuery({
    queryKey: ["embedding-index-status", projectId],
    queryFn: () => getIndexStatus(projectId),
  });

  const [installProgress, setInstallProgress] = useState<InstallProgress | null>(null);
  const installMutation = useMutation({
    mutationFn: async () => {
      setInstallProgress({ status: "starting" });
      await installEmbeddingModel((p) => setInstallProgress(p));
      setInstallProgress({ done: true, status: "complete" });
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ["embedder-health"] });
    },
  });

  const [engineProgress, setEngineProgress] = useState<InstallProgress | null>(null);
  const engineMutation = useMutation({
    mutationFn: async () => {
      setEngineProgress({ status: "starting" });
      await installSearchEngine((p) => setEngineProgress(p));
      setEngineProgress({ done: true, status: "complete" });
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ["embedder-health"] });
    },
  });

  const indexMutation = useMutation({
    mutationFn: (mode: "incremental" | "full") => runIndex(projectId, mode),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["embedding-index-status", projectId] });
    },
  });

  const dropMutation = useMutation({
    mutationFn: () => dropIndex(projectId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["embedding-index-status", projectId] });
    },
  });

  const [query, setQuery] = useState("");
  const [groups, setGroups] = useState<GroupedSearchResults | null>(null);
  const [activeFilters, setActiveFilters] = useState<string[]>([]);
  const [k, setK] = useState(8);
  const searchMutation = useMutation({
    mutationFn: (q: string) =>
      searchProject(projectId, q, {
        k,
        sourceTypes: activeFilters.length ? activeFilters : undefined,
      }),
    onSuccess: (data) => setGroups(data),
  });

  function toggleFilter(type: string) {
    setActiveFilters((prev) =>
      prev.includes(type) ? prev.filter((x) => x !== type) : [...prev, type],
    );
  }

  const ollamaOk = health.data?.ollamaReachable === true;
  const modelOk = health.data?.modelPresent === true;
  const indexedCount = status.data?.total ?? 0;
  const lance = health.data?.lance;
  const engineOk = lance !== "missing";
  const ready = ollamaOk && modelOk && engineOk;

  return (
    <div className="mt-4 space-y-4">
      <Card className="border-border/50">
        <CardHeader className="pb-3">
          <CardTitle className="text-sm font-medium flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-violet-400" />
            {t("searchSetupTitle")}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="flex flex-wrap gap-2">
            <StatusPill
              ok={ollamaOk}
              loading={health.isLoading}
              label="Ollama"
              detail={health.data?.host ?? "127.0.0.1:11434"}
            />
            <StatusPill
              ok={modelOk}
              loading={health.isLoading}
              label={t("searchModel")}
              detail={health.data?.modelName ?? "nomic-embed-text"}
            />
            {lance && lance !== "bundled" && (
              <StatusPill
                ok={engineOk}
                loading={health.isLoading}
                label={t("searchEngine")}
                detail="LanceDB"
              />
            )}
            <StatusPill
              ok={indexedCount > 0}
              loading={status.isLoading}
              label={t("searchIndex")}
              detail={
                indexedCount > 0
                  ? t("searchSources", { count: indexedCount })
                  : t("searchEmpty")
              }
            />
          </div>

          {!ollamaOk && (
            <div className="rounded-md border border-amber-500/20 bg-amber-500/5 p-3 text-xs text-amber-300/90">
              {t.rich(
                "searchOllamaDown",
                { host: health.data?.host ?? "127.0.0.1:11434" },
                {
                  code: (c) => <code>{c}</code>,
                  a: (c) => (
                    <a
                      href="https://ollama.com/download"
                      target="_blank"
                      rel="noreferrer"
                      className="underline"
                    >
                      {c}
                    </a>
                  ),
                },
              )}
            </div>
          )}

          {ollamaOk && !modelOk && (
            <div className="space-y-2">
              <p className="text-xs text-muted-foreground">
                {t.rich("searchModelMissing", undefined, {
                  code: (c) => <code>{c}</code>,
                })}
              </p>
              <Button
                size="sm"
                onClick={() => installMutation.mutate()}
                disabled={installMutation.isPending}
              >
                {installMutation.isPending && <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />}
                {t("searchInstallModel")}
              </Button>
              {installProgress && (
                <InstallProgressBar progress={installProgress} pulling={t("searchPulling")} />
              )}
            </div>
          )}

          {!engineOk && (
            <div className="space-y-2">
              <p className="text-xs text-muted-foreground">{t("searchEngineMissing")}</p>
              <Button
                size="sm"
                onClick={() => engineMutation.mutate()}
                disabled={engineMutation.isPending}
              >
                {engineMutation.isPending && <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />}
                {t("searchEngineDownload")}
              </Button>
              {engineProgress && (
                <InstallProgressBar progress={engineProgress} pulling={t("searchPulling")} />
              )}
              {engineMutation.error && (
                <p className="text-xs text-destructive">{(engineMutation.error as Error).message}</p>
              )}
            </div>
          )}

          {ready && (
            <>
              <Separator />
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm font-medium">{t("searchIndex")}</p>
                    <p className="text-xs text-muted-foreground">
                      {status.data?.lastIndexedAt
                        ? t("searchLastIndexed", {
                            when: formatDistanceToNow(
                              new Date(status.data.lastIndexedAt),
                              { addSuffix: true, locale: t.locale === "es" ? es : undefined },
                            ),
                          })
                        : t("searchNeverIndexed")}
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => indexMutation.mutate("incremental")}
                      disabled={indexMutation.isPending}
                    >
                      {indexMutation.isPending && <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />}
                      {t("searchIndexButton")}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => indexMutation.mutate("full")}
                      disabled={indexMutation.isPending}
                    >
                      {t("searchFullReindex")}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => dropMutation.mutate()}
                      disabled={dropMutation.isPending || indexedCount === 0}
                    >
                      <Trash2 className="h-3.5 w-3.5 text-destructive" />
                    </Button>
                  </div>
                </div>

                {indexMutation.data && (
                  <div className="rounded-md border border-border/50 bg-muted/30 p-3 text-xs">
                    <div className="font-medium mb-1 flex items-center gap-1.5">
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                      {t("searchIndexingComplete", { ms: indexMutation.data.durationMs })}
                    </div>
                    <div className="grid grid-cols-4 gap-2 text-muted-foreground">
                      <Stat label={t("searchStatScanned")} value={indexMutation.data.scanned} />
                      <Stat label={t("searchStatEmbedded")} value={indexMutation.data.embedded} />
                      <Stat label={t("searchStatSkipped")} value={indexMutation.data.skipped} />
                      <Stat label={t("searchStatRemoved")} value={indexMutation.data.removed} />
                    </div>
                  </div>
                )}

                {indexMutation.error && (
                  <p className="text-xs text-destructive">
                    {(indexMutation.error as Error).message}
                  </p>
                )}

                {status.data && status.data.counts.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {status.data.counts.map((c) => (
                      <Badge
                        key={`${c.sourceType}-${c.provider}`}
                        variant="outline"
                        className="text-[10px]"
                      >
                        {t("searchCountChunks", {
                          type: c.sourceType,
                          n: c._count,
                          count: c._sum.chunkCount ?? 0,
                        })}
                      </Badge>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </CardContent>
      </Card>

      {ready && indexedCount > 0 && (
        <Card className="border-border/50">
          <CardHeader className="pb-3">
            <CardTitle className="text-sm font-medium flex items-center gap-2">
              <Search className="h-4 w-4" />
              {tc("search")}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {status.data && status.data.counts.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {Array.from(new Set(status.data.counts.map((c) => c.sourceType))).map(
                  (type) => {
                    const active = activeFilters.includes(type);
                    return (
                      <button
                        key={type}
                        type="button"
                        onClick={() => toggleFilter(type)}
                        className={`rounded-full border px-2 py-0.5 text-[10px] transition ${
                          active
                            ? "border-violet-500/40 bg-violet-500/15 text-violet-200"
                            : "border-border bg-muted/30 text-muted-foreground hover:bg-muted/60"
                        }`}
                      >
                        {type}
                      </button>
                    );
                  },
                )}
                {activeFilters.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setActiveFilters([])}
                    className="rounded-full px-2 py-0.5 text-[10px] text-muted-foreground hover:text-foreground"
                  >
                    {t("searchClearFilters")}
                  </button>
                )}
              </div>
            )}

            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (query.trim()) searchMutation.mutate(query.trim());
              }}
            >
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t("searchPlaceholder")}
                className="flex-1"
              />
              <SimpleSelect
                size="sm"
                className="w-auto text-xs"
                aria-label={t("searchResultsPerCategory")}
                value={String(k)}
                onChange={(v) => setK(Number(v))}
                options={[4, 8, 12, 20, 30, 50].map((n) => ({ value: String(n), label: t("searchPerCategory", { n }) }))}
              />
              <Button
                type="submit"
                size="sm"
                disabled={searchMutation.isPending || !query.trim()}
              >
                {searchMutation.isPending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  tc("search")
                )}
              </Button>
            </form>

            {searchMutation.error && (
              <p className="text-xs text-destructive">
                {(searchMutation.error as Error).message}
              </p>
            )}

            {groups && (
              <div className="space-y-4">
                <BucketSection title={t("searchBucketRepos")} hits={groups.repos} />
                <BucketSection title={t("searchBucketConversations")} hits={groups.conversations} />
                <BucketSection title={t("searchBucketProjectData")} hits={groups.projectData} />
                {groups.repos.length === 0 &&
                  groups.conversations.length === 0 &&
                  groups.projectData.length === 0 && (
                    <p className="text-xs text-muted-foreground">{t("searchNoResults")}</p>
                  )}
              </div>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function StatusPill({
  ok,
  loading,
  label,
  detail,
}: {
  ok: boolean;
  loading: boolean;
  label: string;
  detail: string;
}) {
  const color = loading
    ? "border-border bg-muted/30 text-muted-foreground"
    : ok
      ? "border-emerald-500/20 bg-emerald-500/10 text-emerald-300"
      : "border-amber-500/20 bg-amber-500/10 text-amber-300";

  const Icon = loading ? Loader2 : ok ? CheckCircle2 : AlertCircle;

  return (
    <div
      className={`flex items-center gap-2 rounded-md border px-2.5 py-1.5 text-xs ${color}`}
    >
      <Icon className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
      <span className="font-medium">{label}</span>
      <span className="opacity-70">{detail}</span>
    </div>
  );
}

function InstallProgressBar({
  progress,
  pulling,
}: {
  progress: InstallProgress;
  pulling: string;
}) {
  const pct =
    progress.total && progress.completed
      ? Math.min(100, Math.floor((progress.completed / progress.total) * 100))
      : null;
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-[10px] text-muted-foreground">
        <span>{progress.status ?? pulling}</span>
        {pct !== null && <span>{pct}%</span>}
      </div>
      <div className="h-1 w-full rounded bg-muted">
        <div
          className="h-1 rounded bg-violet-500 transition-all"
          style={{ width: `${pct ?? (progress.done ? 100 : 5)}%` }}
        />
      </div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div>
      <div className="text-foreground tabular-nums">{value}</div>
      <div className="text-[10px]">{label}</div>
    </div>
  );
}

function BucketSection({ title, hits }: { title: string; hits: SearchHit[] }) {
  if (!hits.length) return null;
  return (
    <div>
      <div className="mb-1.5 flex items-center gap-2">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
          {title}
        </span>
        <span className="text-[10px] text-muted-foreground">({hits.length})</span>
      </div>
      <div className="space-y-2">
        {hits.map((hit, idx) => (
          <SearchResult
            key={`${hit.bucket}-${hit.sourceType}-${hit.sourceId}-${hit.chunkIndex}-${idx}`}
            hit={hit}
          />
        ))}
      </div>
    </div>
  );
}

function SearchResult({ hit }: { hit: SearchHit }) {
  const t = useT("projects");
  return (
    <div className="rounded-md border border-border/50 bg-muted/20 p-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Database className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
          <span className="text-xs font-mono truncate">{hit.filePath}</span>
          {hit.startLine ? (
            <span className="text-[10px] text-muted-foreground">
              :{hit.startLine}-{hit.endLine}
            </span>
          ) : null}
        </div>
        <Badge variant="outline" className="text-[10px] shrink-0">
          {hit.sourceType}
        </Badge>
      </div>
      {hit.heading && (
        <div className="mt-1 text-[11px] font-medium text-muted-foreground">
          {hit.heading}
        </div>
      )}
      <pre className="mt-1 max-h-32 overflow-hidden text-[11px] leading-snug text-muted-foreground whitespace-pre-wrap line-clamp-6">
        {hit.snippet}
      </pre>
      <div className="mt-1 text-[10px] text-muted-foreground">
        {t("searchScore", { score: hit.score.toFixed(3) })}
      </div>
    </div>
  );
}
