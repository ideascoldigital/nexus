"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, FlaskConical, Loader2, Sparkles } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { useT } from "@/i18n/provider";
import type { Key, Translator } from "@/i18n/translate";
import { describeSimilarity } from "@/lib/embedding-test";
import {
  getEmbedderHealth,
  installEmbeddingModel,
  installSearchEngine,
  testEmbeddings,
  type EmbedderHealth,
  type InstallProgress,
} from "@/services/projects";

const QUERY_KEY = ["embedder-health"];

/**
 * Where the address came from, so a wrong one is fixed in the right place:
 * the saved Ollama URL wins over OLLAMA_URL, which wins over localhost.
 */
function hostHint(t: Translator<"settings">, source: EmbedderHealth["hostSource"]) {
  if (source === "setting") {
    return <>{t("embeddingsHostSetting")}</>;
  }
  return (
    <>
      {t.rich(source === "env" ? "embeddingsHostFromEnv" : "embeddingsHostFromDefault", undefined, {
        code: (c) => <code>{c}</code>,
      })}
    </>
  );
}

/** describeSimilarity's bands, by the text it returns. */
const SIMILARITY_LABEL: Record<string, Key<"settings">> = {
  "very close — the model reads these as the same idea": "embeddingsSimVeryClose",
  related: "embeddingsSimRelated",
  "loosely related": "embeddingsSimLoose",
  unrelated: "embeddingsSimUnrelated",
};

function similarityLabel(t: Translator<"settings">, score: number): string {
  const text = describeSimilarity(score);
  const key = SIMILARITY_LABEL[text];
  return key ? t(key) : text;
}

/**
 * The local embedding model behind semantic search and ⌘K: whether it is
 * there, installing it, and — the part that was missing — trying it. Two texts
 * that mean the same thing should score well above two that do not; if they
 * do, search has what it needs.
 */
export function EmbeddingsSection() {
  const qc = useQueryClient();
  const t = useT("settings");
  const health = useQuery({ queryKey: QUERY_KEY, queryFn: getEmbedderHealth });
  const [progress, setProgress] = useState<InstallProgress | null>(null);
  const [a, setA] = useState("How do I reset my password?");
  const [b, setB] = useState("I forgot my login credentials");

  const install = useMutation({
    mutationFn: () => installEmbeddingModel(setProgress),
    onSettled: () => {
      setProgress(null);
      void qc.invalidateQueries({ queryKey: QUERY_KEY });
    },
  });
  const [engineProgress, setEngineProgress] = useState<InstallProgress | null>(null);
  const engine = useMutation({
    mutationFn: () => installSearchEngine(setEngineProgress),
    onSettled: () => {
      setEngineProgress(null);
      void qc.invalidateQueries({ queryKey: QUERY_KEY });
    },
  });
  const run = useMutation({
    mutationFn: () => testEmbeddings([a, b].map((t) => t.trim()).filter(Boolean)),
  });

  const h = health.data;
  const ready = Boolean(h?.ollamaReachable && h?.modelPresent);
  const pct =
    progress?.total && progress.completed ? Math.round((progress.completed / progress.total) * 100) : null;
  const enginePct =
    engineProgress?.total && engineProgress.completed
      ? Math.round((engineProgress.completed / engineProgress.total) * 100)
      : null;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Sparkles className="h-5 w-5" />
          {t("embeddingsTitle")}
        </CardTitle>
        <CardDescription>
          {t("embeddingsDescription", { model: h?.modelName ?? "nomic-embed-text" })}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {health.isLoading ? (
            <span className="text-muted-foreground">{t("embeddingsChecking")}</span>
          ) : (
            <>
              <Badge variant="outline" className={h?.ollamaReachable ? "text-emerald-400" : "text-destructive"}>
                {h?.ollamaReachable ? t("embeddingsOllamaAnswering") : t("embeddingsOllamaNotAnswering")}
              </Badge>
              <Badge variant="outline" className={h?.modelPresent ? "text-emerald-400" : "text-amber-400"}>
                {h?.modelPresent ? t("embeddingsModelInstalled") : t("embeddingsModelMissing")}
              </Badge>
              {h?.lance && h.lance !== "bundled" && (
                <Badge variant="outline" className={h.lance === "installed" ? "text-emerald-400" : "text-amber-400"}>
                  {h.lance === "installed" ? t("embeddingsEngineInstalled") : t("embeddingsEngineMissing")}
                </Badge>
              )}
              <code className="text-muted-foreground">{h?.host}</code>
              <Button variant="ghost" size="sm" className="h-6 px-2 text-xs" onClick={() => health.refetch()}>
                {t("embeddingsCheckAgain")}
              </Button>
            </>
          )}
        </div>
        {h && !h.ollamaReachable && (
          <p className="text-xs text-muted-foreground">
            {t.rich("embeddingsStartOllama", undefined, { code: (c) => <code>{c}</code> })}{" "}
            {hostHint(t, h.hostSource)}
          </p>
        )}
        {h?.ollamaReachable && !h.modelPresent && (
          <Button size="sm" onClick={() => install.mutate()} disabled={install.isPending}>
            {install.isPending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Download className="h-3.5 w-3.5" />
            )}
            {install.isPending
              ? pct !== null
                ? t("embeddingsInstallingPct", { model: h.modelName, pct })
                : t("embeddingsInstalling", { model: h.modelName })
              : t("embeddingsInstall", { model: h.modelName })}
          </Button>
        )}
        {install.isError && (
          <p className="text-xs text-destructive">{(install.error as Error).message}</p>
        )}
        {h?.lance === "missing" && (
          <div className="space-y-2">
            <p className="text-xs text-muted-foreground">{t("embeddingsEngineHint")}</p>
            <Button size="sm" onClick={() => engine.mutate()} disabled={engine.isPending}>
              {engine.isPending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Download className="h-3.5 w-3.5" />
              )}
              {engine.isPending
                ? enginePct !== null
                  ? t("embeddingsEngineDownloadingPct", { pct: enginePct })
                  : t("embeddingsEngineDownloading")
                : t("embeddingsEngineDownload")}
            </Button>
          </div>
        )}
        {engine.isError && (
          <p className="text-xs text-destructive">{(engine.error as Error).message}</p>
        )}

        <div className="space-y-2 rounded-md border border-border/50 p-3">
          <div className="flex items-center gap-2 text-xs font-medium">
            <FlaskConical className="h-3.5 w-3.5" />
            {t("embeddingsTryIt")}
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <Textarea value={a} onChange={(e) => setA(e.target.value)} rows={2} maxLength={2000} aria-label={t("embeddingsFirstText")} />
            <Textarea
              value={b}
              onChange={(e) => setB(e.target.value)}
              rows={2}
              maxLength={2000}
              aria-label={t("embeddingsSecondText")}
              placeholder={t("embeddingsSecondPlaceholder")}
            />
          </div>
          <Button
            size="sm"
            variant="outline"
            onClick={() => run.mutate()}
            disabled={!ready || run.isPending || !a.trim()}
          >
            {run.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {t("embeddingsEmbedAndCompare")}
          </Button>
          {run.isError && <p className="text-xs text-destructive">{(run.error as Error).message}</p>}
          {run.data && (
            <div className="space-y-1 font-mono text-xs">
              {run.data.similarity !== null && (
                <p className="text-sm">
                  {t.rich("embeddingsSimilarity", { score: run.data.similarity.toFixed(3) }, {
                    b: (c) => <strong>{c}</strong>,
                  })}{" "}
                  <span className="font-sans text-muted-foreground">
                    — {similarityLabel(t, run.data.similarity)}
                  </span>
                </p>
              )}
              <p className="text-muted-foreground">
                {t("embeddingsDimensions", { count: run.data.dimensions })} ·{" "}
                {run.data.results.map((r) => `${r.latencyMs} ms`).join(" / ")}
                {run.data.results[0]?.latencyMs > 300 && ` ${t("embeddingsFirstCallLoads")}`}
              </p>
              <p className="truncate text-muted-foreground" title={t("embeddingsPreviewTitle")}>
                [{run.data.results[0]?.preview.join(", ")}, …]
              </p>
            </div>
          )}
          <p className="text-[11px] text-muted-foreground">
            {t("embeddingsScoreHint")}
          </p>
        </div>
      </CardContent>
    </Card>
  );
}
