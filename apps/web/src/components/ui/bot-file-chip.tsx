"use client";

import { useState } from "react";
import { Download, ExternalLink, FileText, Loader2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { MarkdownReport } from "@/components/ui/markdown-report";
import { useToast } from "@/hooks/use-toast";
import { useT } from "@/i18n/provider";

/** Shown in the chat; past this the file is opened, not read here. */
const MAX_PREVIEW_CHARS = 400_000;

type Kind = "markdown" | "text" | "image" | "none";

// Mirrors previewKind / openableBotFile in lib/bot-files, which is server-only; the server decides.
function kindOf(name: string): Kind {
  const ext = name.toLowerCase().match(/\.[a-z0-9]+$/)?.[0] ?? "";
  if (ext === ".md" || ext === ".markdown") return "markdown";
  if (/^\.(png|jpe?g|gif|webp|svg)$/.test(ext)) return "image";
  if ([".txt", ".csv", ".tsv", ".json", ".html", ".xml", ".yaml", ".yml", ".log"].includes(ext)) return "text";
  return "none";
}

/** Kinds the system's app may open; anything else (a script, an app) is only saved. */
const OPENABLE = /\.(pdf|png|jpe?g|gif|webp|heic|txt|md|markdown|csv|tsv|json|log|docx?|xlsx?|pptx?|odt|ods|odp|rtf|pages|numbers|key|mp3|wav|m4a|mp4|mov|webm|zip)$/i;

/** The file name in a bot file URL (/api/bots/:id/files/:run/:name). */
function nameOf(href: string): string {
  const last = href.split("?")[0]!.split("/").pop() ?? "file";
  try {
    return decodeURIComponent(last);
  } catch {
    return last;
  }
}

/** Ask Nexus to put a bot's file in Downloads, then open it or show it in its folder. */
function useBotFileAction(href: string, name: string) {
  const { toast } = useToast();
  const t = useT("layout");
  const [busy, setBusy] = useState<"open" | "save" | null>(null);
  const act = async (action: "open" | "save") => {
    setBusy(action);
    try {
      const res = await fetch(href, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const body = (await res.json().catch(() => ({}))) as { saved?: string; error?: string };
      if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
      toast({ title: action === "open" ? t("fileOpened", { name }) : t("fileSavedToDownloads"), description: body.saved });
    } catch (err) {
      toast({
        title: action === "open" ? t("fileOpenFailed") : t("fileSaveFailed"),
        description: err instanceof Error ? err.message : String(err),
        variant: "destructive",
      });
    } finally {
      setBusy(null);
    }
  };
  return { busy, act };
}

/** "Save to Downloads" for a bot's image in the full-size view. */
export function BotFileSaveButton({ href }: { href: string }) {
  const { busy, act } = useBotFileAction(href, nameOf(href));
  const t = useT("layout");
  return (
    <button
      type="button"
      disabled={busy !== null}
      onClick={() => act("save")}
      className="inline-flex w-fit items-center gap-1.5 text-[12px] text-muted-foreground hover:text-foreground disabled:opacity-60"
    >
      {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
      {t("fileSaveToDownloads")}
    </button>
  );
}

/**
 * A file a bot handed over. A download link does nothing in the desktop app's
 * webview, so a click opens it here: Markdown rendered, text and images as
 * they are; and Nexus can put it in Downloads and open it with the system's
 * app, or show it in its folder.
 */
export function BotFileChip({ href, children }: { href: string; children: React.ReactNode }) {
  const name = nameOf(href);
  const kind = kindOf(name);
  const [open, setOpen] = useState(false);
  const [text, setText] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const { busy, act } = useBotFileAction(href, name);
  const t = useT("layout");
  const tc = useT("common");

  const load = async () => {
    if (kind !== "markdown" && kind !== "text") return;
    if (text !== null) return;
    try {
      const res = await fetch(href);
      if (!res.ok) throw new Error(res.status === 404 ? t("fileGone") : `HTTP ${res.status}`);
      const body = await res.text();
      setText(body.length > MAX_PREVIEW_CHARS ? `${body.slice(0, MAX_PREVIEW_CHARS)}\n\n…` : body);
    } catch (err) {
      setFailed(err instanceof Error ? err.message : String(err));
    }
  };

  const canOpen = OPENABLE.test(name);

  return (
    <>
      <a
        href={href}
        title={t("fileView", { name })}
        onClick={(e) => {
          e.preventDefault();
          setOpen(true);
          void load();
        }}
        className="my-0.5 inline-flex max-w-full items-center gap-1.5 rounded-md border border-border/60 bg-muted/40 px-2 py-1 text-foreground no-underline hover:bg-muted"
      >
        <FileText className="h-3.5 w-3.5 shrink-0" />
        <span className="truncate">{children}</span>
      </a>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="flex max-h-[calc(100vh-4rem)] w-[min(56rem,calc(100vw-2rem))] max-w-none flex-col gap-3 sm:max-w-none">
          <DialogTitle className="truncate pr-8 text-sm font-medium">{name}</DialogTitle>
          <div className="min-h-0 flex-1 overflow-auto rounded-md border border-border/60 bg-background/60 p-4">
            {kind === "image" ? (
              // eslint-disable-next-line @next/next/no-img-element -- a bot's file, served by Nexus
              <img src={href} alt={name} className="mx-auto max-h-[70vh] object-contain" />
            ) : kind === "none" ? (
              <p className="text-sm text-muted-foreground">
                {t("fileCantShow")}
              </p>
            ) : failed ? (
              <p className="text-sm text-destructive">{failed}</p>
            ) : text === null ? (
              <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
            ) : kind === "markdown" ? (
              <MarkdownReport variant="chat">{text}</MarkdownReport>
            ) : (
              <pre className="font-mono text-xs break-words whitespace-pre-wrap">{text}</pre>
            )}
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2">
            {canOpen && (
              <Button size="sm" variant="secondary" disabled={busy !== null} onClick={() => act("open")}>
                {busy === "open" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ExternalLink className="h-3.5 w-3.5" />}
                {tc("open")}
              </Button>
            )}
            <Button size="sm" variant="secondary" disabled={busy !== null} onClick={() => act("save")}>
              {busy === "save" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
              {t("fileSaveToDownloads")}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
