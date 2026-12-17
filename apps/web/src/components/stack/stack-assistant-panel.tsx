"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { Loader2, Sparkles } from "lucide-react";
import ReactMarkdown from "react-markdown";
import { Prism as SyntaxHighlighter } from "react-syntax-highlighter";
import { oneDark } from "react-syntax-highlighter/dist/cjs/styles/prism";

import { AssistantChat } from "@/components/assistant/assistant-panel";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { useT } from "@/i18n/provider";
import type { Translator } from "@/i18n/translate";
import type { AssistantEvent } from "@/services/assistant";
import { getStackAssistantState } from "@/services/stack";
import { parseStackSuggestions } from "@/lib/stack/suggestions";
import type { StackSuggestion } from "@/lib/stack/types";

type CodeProps = {
  inline?: boolean;
  className?: string;
  children?: React.ReactNode;
};

const MARKDOWN_COMPONENTS = {
  code({ inline, className, children, ...props }: CodeProps) {
    const match = /language-(\w+)/.exec(className || "");
    return !inline && match ? (
      <SyntaxHighlighter
        style={oneDark as { [key: string]: React.CSSProperties }}
        language={match[1]}
        PreTag="div"
        customStyle={{ margin: 0, fontSize: 13, borderRadius: 6 }}
        {...props}
      >
        {String(children).replace(/\n$/, "")}
      </SyntaxHighlighter>
    ) : (
      <code className={className} {...props}>
        {children}
      </code>
    );
  },
};

export function describePatch(t: Translator<"features">, s: StackSuggestion): string {
  const parts: string[] = [];
  const p = s.patch ?? {};
  // A new repo node carries its name here; without this line a suggestion that
  // only creates a node (no patch fields) reads as "no changes".
  if (s.createNode) {
    parts.push(
      s.createNode.workdir
        ? t("patchNewNodeWorkdir", { name: s.createNode.name, workdir: s.createNode.workdir })
        : t("patchNewNode", { name: s.createNode.name }),
    );
  }
  if (s.createService) {
    parts.push(
      t("patchNewService", {
        name: s.createService.name ?? s.createService.catalogKey ?? s.createService.image ?? "",
      }),
    );
  }
  if (p.runMode) parts.push(t("patchMode", { value: p.runMode }));
  if (p.localCommand) parts.push(t("patchCmd", { value: p.localCommand }));
  if (p.command) parts.push(t("patchCommand", { value: p.command }));
  if (p.image) parts.push(t("patchImage", { value: p.image }));
  if (p.dockerfile) parts.push(t("patchDockerfile", { value: p.dockerfile }));
  if (p.ports?.length) {
    parts.push(t("patchPorts", { ports: p.ports.map((x) => `${x.host}:${x.container}`).join(", ") }));
  }
  if (p.env?.length) parts.push(t("patchEnv", { count: p.env.length }));
  if (p.volumes?.length) parts.push(t("patchVolumes", { count: p.volumes.length }));
  // Named, not counted: an arrow to the wrong service is the kind of mistake a
  // reviewer can only catch if they can see which one.
  if (s.dependsOn?.length) parts.push(t("stackListNeeds", { deps: s.dependsOn.join(", ") }));
  return parts.join(" · ") || t("patchNoChanges");
}

export function SuggestionCard({
  suggestion,
  onApply,
  applied,
}: {
  suggestion: StackSuggestion;
  onApply: (s: StackSuggestion) => void;
  applied: boolean;
}) {
  const t = useT("features");
  return (
    <div className="rounded-md border border-primary/30 bg-primary/5 px-3 py-2.5 space-y-1.5">
      <div className="flex items-start gap-1.5">
        <Sparkles className="h-3.5 w-3.5 text-primary shrink-0 mt-0.5" />
        <span className="text-sm flex-1">{suggestion.reason}</span>
      </div>
      <div className="text-xs font-mono text-muted-foreground ml-5 break-all">
        {describePatch(t, suggestion)}
      </div>
      <div className="flex justify-end">
        <Button
          size="sm"
          variant={applied ? "outline" : "default"}
          className="h-7 text-xs"
          disabled={applied}
          onClick={() => onApply(suggestion)}
        >
          {applied ? (
            <>
              {t("suggestionApplied")}
            </>
          ) : (
            t("suggestionApply")
          )}
        </Button>
      </div>
    </div>
  );
}

type Props = {
  projectId: string;
  onApplySuggestion: (s: StackSuggestion) => boolean;
};

/**
 * The Stack tab's assistant: the project's "stack" thread of the global
 * assistant (spec 30). Same conversation, tools and action cards as ⌘I —
 * plus the Stack assistant's instructions and its apply-to-canvas cards,
 * parsed out of each reply.
 */
export function StackAssistantPanel({ projectId, onApplySuggestion }: Props) {
  const t = useT("features");
  const tc = useT("common");
  const { toast } = useToast();
  const [appliedKeys, setAppliedKeys] = useState<Set<string>>(new Set());
  const stateQuery = useQuery({
    queryKey: ["stack-assistant", projectId],
    queryFn: () => getStackAssistantState(projectId),
  });

  const handleApply = (key: string, s: StackSuggestion) => {
    if (onApplySuggestion(s)) {
      setAppliedKeys((prev) => new Set(prev).add(key));
      toast({ title: t("assistantSuggestionApplied") });
    }
  };

  const renderAssistant = (event: AssistantEvent) => {
    const { message, suggestions } = parseStackSuggestions(event.content.text);
    return (
      <div className="space-y-2">
        {message && (
          <div className="rounded-lg border bg-background px-3 py-2 text-sm leading-relaxed prose dark:prose-invert prose-sm max-w-none [&_p]:my-1.5 [&_ul]:my-1.5 [&_pre]:my-1.5">
            <ReactMarkdown components={MARKDOWN_COMPONENTS}>{message}</ReactMarkdown>
          </div>
        )}
        {suggestions.map((sug, i) => {
          const key = `${event.id}:${i}`;
          return (
            <SuggestionCard
              key={key}
              suggestion={sug}
              applied={appliedKeys.has(key)}
              onApply={(x) => handleApply(key, x)}
            />
          );
        })}
      </div>
    );
  };

  return (
    // FloatingPanel owns the header and the close button.
    <div className="flex h-full w-full min-w-0 flex-col bg-card/40">
      {stateQuery.data && !stateQuery.data.indexStatus.indexed ? (
        <div className="border-b bg-amber-500/10 px-3 py-2 text-xs text-amber-500">
          {t.rich("assistantNoIndex", undefined, {
            link: (c) => (
              <Link href={`/projects/${projectId}?tab=search`} className="underline">
                {c}
              </Link>
            ),
          })}
        </div>
      ) : null}
      {stateQuery.isLoading || !stateQuery.data ? (
        <div className="flex items-center justify-center py-8 text-xs text-muted-foreground">
          <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
          {tc("loading")}
        </div>
      ) : (
        <AssistantChat
          threadId={stateQuery.data.threadId}
          contextProjectId={projectId}
          renderAssistant={renderAssistant}
          placeholder={t("assistantPlaceholder")}
          emptyState={
            <p className="px-4 pt-6 text-center text-sm text-muted-foreground">
              {t("assistantEmpty")}
            </p>
          }
          starters={[
            t("assistantStarterRun"),
            t("assistantStarterServices"),
            t("assistantStarterSetup"),
          ]}
        />
      )}
    </div>
  );
}
