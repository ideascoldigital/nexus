"use client";

// The global assistant (spec 30 phase 2): a panel on every page. It talks to
// /api/assistant/threads — reads run inside a turn, writes come back as
// action cards the user runs or cancels. The page's project travels with each
// message as context, shown as a chip the user can drop.

import { useEffect, useMemo, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Check,
  ChevronDown,
  Eye,
  Loader2,
  MessageSquarePlus,
  Play,
  Sparkles,
  Trash2,
  Wrench,
  X,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { MarkdownReport } from "@/components/ui/markdown-report";
import { Textarea } from "@/components/ui/textarea";
import { getProject } from "@/services/projects";
import {
  cancelAssistantWatch,
  createAssistantThread,
  decideAssistantAction,
  deleteAssistantThread,
  getAssistantThread,
  listAssistantThreads,
  streamApproveAction,
  streamAssistantMessage,
  type AssistantAction,
  type AssistantEvent,
  type AssistantThread,
  type AssistantThreadSummary,
} from "@/services/assistant";
import { useT } from "@/i18n/provider";
import type { Translator } from "@/i18n/translate";

const THREAD_KEY = "nexux:assistant:thread";

/** Ask the shell to open the assistant (a button far from AppShell). */
export const OPEN_ASSISTANT_EVENT = "nexux:open-assistant";

function readStoredThread(): string | null {
  try {
    return localStorage.getItem(THREAD_KEY);
  } catch {
    return null;
  }
}
function storeThread(id: string | null) {
  try {
    if (id) localStorage.setItem(THREAD_KEY, id);
    else localStorage.removeItem(THREAD_KEY);
  } catch {
    // private window — the thread just is not remembered
  }
}

/** The project a dashboard path is about, if any. */
export function projectIdFromPath(pathname: string | null): string | null {
  return pathname?.match(/^\/projects\/([^/?#]+)/)?.[1] ?? null;
}

export function AssistantPanel({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const t = useT("integrations");
  const pathname = usePathname();
  const routeProjectId = projectIdFromPath(pathname);
  // The chip can be dropped; it comes back when the page changes.
  const [contextDropped, setContextDropped] = useState(false);
  useEffect(() => {
    setContextDropped(false);
  }, [routeProjectId]);
  const contextProjectId = contextDropped ? null : routeProjectId;
  const contextProject = useQuery({
    queryKey: ["project", contextProjectId],
    queryFn: () => getProject(contextProjectId!),
    enabled: !!contextProjectId,
  });

  const [threadId, setThreadIdState] = useState<string | null>(null);
  useEffect(() => {
    setThreadIdState(readStoredThread());
  }, []);
  const setThreadId = (id: string | null) => {
    storeThread(id);
    setThreadIdState(id);
  };

  const threads = useQuery({ queryKey: ["assistant-threads"], queryFn: listAssistantThreads });
  const remove = useMutation({
    mutationFn: (id: string) => deleteAssistantThread(id),
    onSuccess: (_d, id) => {
      if (id === threadId) setThreadId(null);
      void qc.invalidateQueries({ queryKey: ["assistant-threads"] });
    },
  });
  const current = threads.data?.find((th) => th.id === threadId);

  return (
    <aside className="fixed inset-0 z-50 flex flex-col border-l bg-background md:static md:z-auto md:w-[420px] md:shrink-0">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b px-3">
        <Sparkles className="h-4 w-4 shrink-0 text-primary" />
        <DropdownMenu>
          <DropdownMenuTrigger className="flex min-w-0 flex-1 items-center gap-1 text-left text-sm font-medium">
            <span className="truncate">{current?.title ?? (threadId ? t("asstConversation") : t("asstNewConversation"))}</span>
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-80">
            <DropdownMenuItem onClick={() => setThreadId(null)}>
              <MessageSquarePlus className="mr-2 h-4 w-4" /> {t("asstNewConversation")}
            </DropdownMenuItem>
            {(threads.data?.length ?? 0) > 0 && <DropdownMenuSeparator />}
            {threads.data?.slice(0, 20).map((th) => (
              <DropdownMenuItem key={th.id} onClick={() => setThreadId(th.id)} className="gap-2">
                <span className="min-w-0 flex-1 truncate">{th.title ?? t("asstUntitled")}</span>
                {th.id === threadId && <Check className="h-3.5 w-3.5 shrink-0" />}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        {threadId && (
          <Button
            variant="ghost"
            size="icon-sm"
            title={t("asstDeleteConversation")}
            disabled={remove.isPending}
            onClick={() => remove.mutate(threadId)}
          >
            <Trash2 className="h-3.5 w-3.5" />
          </Button>
        )}
        <Button variant="ghost" size="icon-sm" title={t("asstClose")} onClick={onClose}>
          <X className="h-4 w-4" />
        </Button>
      </header>
      <AssistantChat
        threadId={threadId}
        onNeedThread={async () => {
          const created = await createAssistantThread(contextProjectId);
          setThreadId(created.id);
          return created;
        }}
        onThreadMissing={() => setThreadId(null)}
        contextProjectId={contextProjectId}
        contextChip={
          contextProjectId ? (
            <span className="inline-flex max-w-full items-center gap-1 rounded-full border bg-muted/40 px-2 py-0.5 text-xs">
              <span className="truncate">{t("asstProjectChip", { name: contextProject.data?.name ?? "…" })}</span>
              <button
                type="button"
                title={t("asstDropProject")}
                className="text-muted-foreground hover:text-foreground"
                onClick={() => setContextDropped(true)}
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          ) : null
        }
        emptyState={
          <div className="space-y-2 pt-6 text-center text-muted-foreground">
            <p className="font-medium text-foreground">{t("asstEmptyTitle")}</p>
            <p className="text-xs">
              {t("asstEmptyBody")}
            </p>
          </div>
        }
      />
    </aside>
  );
}

/**
 * One thread's conversation: transcript, action cards, watches, input.
 * Shared by the ⌘I panel and the Stack tab (spec 30), which differ only in
 * where the thread comes from and how an assistant reply renders.
 */
export function AssistantChat({
  threadId,
  onNeedThread,
  onThreadMissing,
  contextProjectId,
  contextChip,
  emptyState,
  renderAssistant,
  starters,
  placeholder,
  className = "",
}: {
  threadId: string | null;
  /** Called on the first message when there is no thread yet. */
  onNeedThread?: () => Promise<AssistantThreadSummary>;
  onThreadMissing?: () => void;
  contextProjectId: string | null;
  contextChip?: React.ReactNode;
  emptyState?: React.ReactNode;
  /** How an assistant reply renders — the Stack tab adds its Apply cards. */
  renderAssistant?: (event: AssistantEvent) => React.ReactNode;
  /** One-click first questions, shown while the conversation is empty. */
  starters?: string[];
  placeholder?: string;
  className?: string;
}) {
  const qc = useQueryClient();
  const t = useT("integrations");
  const thread = useQuery({
    queryKey: ["assistant-thread", threadId],
    queryFn: () => getAssistantThread(threadId!),
    enabled: !!threadId,
    retry: false,
    // A watch report lands in the thread from the server's side; while one is
    // open, look for it. Nothing to wait for → no polling.
    refetchInterval: (q) => ((q.state.data?.watches?.length ?? 0) > 0 ? 4000 : false),
  });
  // A remembered thread that was deleted elsewhere.
  useEffect(() => {
    if (thread.isError) onThreadMissing?.();
  }, [thread.isError, onThreadMissing]);

  const [draft, setDraft] = useState("");
  const [sentText, setSentText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const setThread = (next: AssistantThread) => {
    qc.setQueryData(["assistant-thread", next.id], next);
    void qc.invalidateQueries({ queryKey: ["assistant-threads"] });
  };
  // Each step as the server stores it — the thread grows while the turn runs.
  const appendEvent = (id: string) => (event: AssistantEvent) => {
    if (event.kind === "user") setSentText(null);
    qc.setQueryData<AssistantThread>(["assistant-thread", id], (prev) =>
      prev && !prev.events.some((e) => e.id === event.id) ? { ...prev, events: [...prev.events, event] } : prev,
    );
  };

  const send = useMutation({
    mutationFn: async (message: string) => {
      let id = threadId;
      if (!id) {
        if (!onNeedThread) throw new Error(t("asstNoConversation"));
        const created = await onNeedThread();
        id = created.id;
        qc.setQueryData<AssistantThread>(["assistant-thread", id], { ...created, events: [], actions: [], watches: [] });
      }
      return streamAssistantMessage(id, message, contextProjectId, appendEvent(id));
    },
    onMutate: (message) => {
      setError(null);
      setSentText(message);
      setDraft("");
    },
    onSuccess: setThread,
    onError: (err: Error, message) => {
      setError(err.message);
      setDraft(message);
    },
    onSettled: () => setSentText(null),
  });

  const decide = useMutation({
    mutationFn: ({ actionId, decision }: { actionId: string; decision: "approve" | "cancel" }) =>
      decision === "approve"
        ? streamApproveAction(threadId!, actionId, appendEvent(threadId!))
        : decideAssistantAction(threadId!, actionId, decision),
    onMutate: () => setError(null),
    onSuccess: (next) => {
      setThread(next);
      // A write changed something the rest of the app shows.
      void qc.invalidateQueries({ queryKey: ["sandboxes"] });
      void qc.invalidateQueries({ queryKey: ["activity"] });
      void qc.invalidateQueries({ queryKey: ["project-stack"] });
    },
    onError: (err: Error) => setError(err.message),
  });

  const unwatch = useMutation({
    mutationFn: (watchId: string) => cancelAssistantWatch(threadId!, watchId),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["assistant-thread", threadId] }),
  });

  const events = thread.data?.events ?? [];
  const actions = useMemo(() => new Map((thread.data?.actions ?? []).map((a) => [a.id, a])), [thread.data]);
  const pending = (thread.data?.actions ?? []).some((a) => a.status === "pending" || a.status === "running");
  const busy = send.isPending || decide.isPending;

  const endRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [events.length, sentText, busy]);

  const submit = () => {
    const text = draft.trim();
    if (!text || busy || pending) return;
    send.mutate(text);
  };

  return (
    <div className={`flex min-h-0 flex-1 flex-col ${className}`}>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3 py-3 text-sm">
        {events.length === 0 && !sentText && !thread.isLoading && (
          <>
            {emptyState}
            {starters?.length ? (
              <div className="space-y-1">
                {starters.map((q) => (
                  <button
                    key={q}
                    type="button"
                    className="block w-full rounded border px-2.5 py-1.5 text-left text-xs hover:border-primary/60"
                    disabled={busy}
                    onClick={() => send.mutate(q)}
                  >
                    {q}
                  </button>
                ))}
              </div>
            ) : null}
          </>
        )}
        {thread.isLoading && threadId && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
        <Transcript
          events={events}
          actions={actions}
          deciding={decide.isPending ? decide.variables?.actionId ?? null : null}
          onDecide={(actionId, decision) => decide.mutate({ actionId, decision })}
          busy={busy}
          renderAssistant={renderAssistant}
        />
        {sentText && <UserBubble text={sentText} />}
        {busy && (
          <p className="flex items-center gap-2 text-xs text-muted-foreground">
            <Loader2 className="h-3.5 w-3.5 animate-spin" /> {decide.isPending ? t("asstRunning") : t("asstThinking")}
          </p>
        )}
        {error && <p className="text-xs text-destructive">{error}</p>}
        <div ref={endRef} />
      </div>

      <footer className="shrink-0 space-y-2 border-t p-3">
        {(thread.data?.watches?.length ?? 0) > 0 && (
          <div className="space-y-1">
            {thread.data!.watches.map((w) => (
              <div key={w.id} className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <Eye className="h-3 w-3 shrink-0 text-primary" />
                <span className="min-w-0 flex-1 truncate">
                  {t.rich(
                    "asstWatching",
                    { kind: watchKindLabel(t, w.kind), id: w.targetId.slice(0, 12), until: watchUntilLabel(t, w.until) },
                    { code: (c) => <span className="font-mono">{c}</span> },
                  )}
                </span>
                <button
                  type="button"
                  title={t("asstStopWatching")}
                  className="hover:text-foreground"
                  disabled={unwatch.isPending}
                  onClick={() => unwatch.mutate(w.id)}
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            ))}
          </div>
        )}
        {contextChip}
        <Textarea
          value={draft}
          rows={3}
          placeholder={pending ? t("asstPendingPlaceholder") : (placeholder ?? t("asstPlaceholder"))}
          disabled={pending}
          className="resize-none text-sm"
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              submit();
            }
          }}
        />
      </footer>
    </div>
  );
}

function UserBubble({ text }: { text: string }) {
  return (
    <div className="flex justify-end">
      <p className="max-w-[85%] whitespace-pre-wrap rounded-lg bg-primary/10 px-3 py-2">{text}</p>
    </div>
  );
}

function Transcript({
  events,
  actions,
  deciding,
  onDecide,
  busy,
  renderAssistant,
}: {
  events: AssistantEvent[];
  actions: Map<string, AssistantAction>;
  deciding: string | null;
  onDecide: (actionId: string, decision: "approve" | "cancel") => void;
  busy: boolean;
  renderAssistant?: (event: AssistantEvent) => React.ReactNode;
}) {
  const t = useT("integrations");
  const items: React.ReactNode[] = [];
  for (let i = 0; i < events.length; i++) {
    const e = events[i];
    if (e.kind === "user") items.push(<UserBubble key={e.id} text={e.content.text} />);
    else if (e.kind === "assistant")
      items.push(
        renderAssistant ? (
          <div key={e.id}>{renderAssistant(e)}</div>
        ) : (
          <div key={e.id} className="prose-sm max-w-none">
            <MarkdownReport>{e.content.text}</MarkdownReport>
          </div>
        ),
      );
    else if (e.kind === "watch_report")
      // The raw report is for the model; the reply after it is for the user.
      items.push(
        <p key={e.id} className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
          <Eye className="h-3 w-3" />{" "}
          {t("asstUpdateOn", { tool: e.content.tool ?? "", id: String(e.content.args?.id ?? "").slice(0, 12) })}
        </p>,
      );
    else if (e.kind === "tool_call") {
      // A read and its result, folded together.
      const next = events[i + 1];
      const result = next?.kind === "tool_result" && !next.content.actionId ? next : null;
      if (result) i++;
      items.push(<ToolStep key={e.id} call={e} result={result} />);
    } else if (e.kind === "action" && e.content.actionId) {
      const action = actions.get(e.content.actionId);
      if (action)
        items.push(
          <ActionCard
            key={e.id}
            action={action}
            deciding={deciding === action.id}
            disabled={busy}
            onDecide={(d) => onDecide(action.id, d)}
          />,
        );
    } else if (e.kind === "error")
      items.push(
        <p key={e.id} className="rounded border border-destructive/40 bg-destructive/5 px-2 py-1 text-xs text-destructive">
          {e.content.text}
        </p>,
      );
    // tool_result for an action is shown on its card.
  }
  return <>{items}</>;
}

function ToolStep({ call, result }: { call: AssistantEvent; result: AssistantEvent | null }) {
  const args = call.content.args && Object.keys(call.content.args).length ? JSON.stringify(call.content.args) : "";
  return (
    <details className="group rounded-md border bg-muted/20 text-xs">
      <summary className="flex cursor-pointer list-none items-center gap-1.5 px-2 py-1 text-muted-foreground">
        <Wrench className="h-3 w-3 shrink-0" />
        <span className="font-mono">{call.content.tool}</span>
        {args && <span className="truncate font-mono opacity-70">{args}</span>}
      </summary>
      {result && (
        <pre className="max-h-48 overflow-auto whitespace-pre-wrap border-t px-2 py-1 font-mono text-[11px]">
          {JSON.stringify(result.content.result, null, 2)}
        </pre>
      )}
    </details>
  );
}

function watchKindLabel(t: Translator<"integrations">, kind: string): string {
  if (kind === "task") return t("asstWatchTask");
  if (kind === "sandbox") return t("asstWatchSandbox");
  return kind;
}

function watchUntilLabel(t: Translator<"integrations">, until: string): string {
  if (until === "finished") return t("asstUntilFinished");
  if (until === "needs_input") return t("asstUntilNeedsInput");
  if (until === "running") return t("asstUntilRunning");
  if (until === "any_change") return t("asstUntilAnyChange");
  return until.replace("_", " ");
}

function actionStatusLabel(
  t: Translator<"integrations">,
  tc: Translator<"common">,
  status: AssistantAction["status"],
): string {
  if (status === "pending") return t("asstActionPending");
  if (status === "running") return t("asstRunning");
  if (status === "done") return tc("done");
  if (status === "failed") return t("asstActionFailed");
  return t("asstActionCancelled");
}

function ActionCard({
  action,
  deciding,
  disabled,
  onDecide,
}: {
  action: AssistantAction;
  deciding: boolean;
  disabled: boolean;
  onDecide: (decision: "approve" | "cancel") => void;
}) {
  const t = useT("integrations");
  const tc = useT("common");
  const error =
    action.result && typeof action.result === "object" && "error" in (action.result as Record<string, unknown>)
      ? String((action.result as Record<string, unknown>).error)
      : null;
  return (
    <div
      className={`space-y-2 rounded-md border p-2.5 ${
        action.status === "pending" ? "border-amber-500/50 bg-amber-500/5" : "bg-muted/20"
      }`}
    >
      <div className="flex items-start gap-2">
        <Play className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-500" />
        <div className="min-w-0 flex-1">
          <p className="text-sm">{action.summary}</p>
          <p className="font-mono text-[11px] text-muted-foreground">{action.tool}</p>
        </div>
        <span
          className={`shrink-0 text-[11px] ${
            action.status === "failed" ? "text-destructive" : action.status === "done" ? "text-emerald-500" : "text-muted-foreground"
          }`}
        >
          {actionStatusLabel(t, tc, action.status)}
        </span>
      </div>
      {error && <p className="text-xs text-destructive">{error}</p>}
      {action.status === "pending" && (
        <div className="flex gap-2">
          <Button size="sm" className="h-7 gap-1 px-3 text-xs" disabled={disabled} onClick={() => onDecide("approve")}>
            {deciding ? <Loader2 className="h-3 w-3 animate-spin" /> : <Play className="h-3 w-3" />} {t("asstRun")}
          </Button>
          <Button size="sm" variant="ghost" className="h-7 px-3 text-xs" disabled={disabled} onClick={() => onDecide("cancel")}>
            {tc("cancel")}
          </Button>
        </div>
      )}
    </div>
  );
}
