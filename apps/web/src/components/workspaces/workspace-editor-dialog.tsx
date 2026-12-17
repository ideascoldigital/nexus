"use client";

// The one workspace editor: create and edit share WorkspaceFields — inline in
// Settings → Workspaces, and wrapped in a dialog for the sidebar switcher's
// "+ New workspace" shortcut.

import { useRef, useState } from "react";
import { ImagePlus, Loader2 } from "lucide-react";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useT } from "@/i18n/provider";

export type WorkspaceInfo = {
  id: string;
  name: string;
  icon: string | null;
  logo: string | null;
  projectCount: number;
};

/** logo > emoji > first letter. */
export function WorkspaceAvatar({
  ws,
  size,
}: {
  ws: { name: string; icon: string | null; logo: string | null } | undefined;
  size: "sm" | "md" | "lg";
}) {
  const cls =
    size === "lg" ? "h-9 w-9 text-sm" : size === "md" ? "h-5 w-5" : "h-4 w-4";
  if (ws?.logo) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={ws.logo}
        alt=""
        className={`${cls} shrink-0 rounded object-cover`}
      />
    );
  }
  return (
    <span
      className={`flex ${cls} shrink-0 items-center justify-center rounded bg-primary/20 font-mono text-[10px] font-bold text-primary`}
    >
      {ws?.icon ?? (ws?.name ?? "P").slice(0, 1).toUpperCase()}
    </span>
  );
}

/** Downscale any picked image to a 64px square PNG data URL — stays tiny. */
function fileToLogo(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = 64;
      canvas.height = 64;
      const ctx = canvas.getContext("2d")!;
      const side = Math.min(img.width, img.height);
      ctx.drawImage(
        img,
        (img.width - side) / 2,
        (img.height - side) / 2,
        side,
        side,
        0,
        0,
        64,
        64,
      );
      URL.revokeObjectURL(url);
      resolve(canvas.toDataURL("image/png"));
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Could not read the image"));
    };
    img.src = url;
  });
}

const ICON_PRESETS = ["🏠", "🚀", "💼", "🧪", "🛰️", "🎯", "🧩", "🐙", "⚡", "🌙", "🔥", "🌊"];

export function WorkspaceEditorDialog({
  open,
  onOpenChange,
  workspace,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Null = create a new workspace. */
  workspace: WorkspaceInfo | null;
  /** Receives the saved workspace's id (fresh from POST for creations). */
  onSaved: (id: string, created: boolean) => void | Promise<void>;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* Keyed remount: each open (and each subject) starts from the
          workspace's current values — no state-syncing effect needed. */}
      {open && (
        <EditorForm
          key={workspace?.id ?? "new"}
          workspace={workspace}
          onOpenChange={onOpenChange}
          onSaved={onSaved}
        />
      )}
    </Dialog>
  );
}

function EditorForm({
  workspace,
  onOpenChange,
  onSaved,
}: {
  workspace: WorkspaceInfo | null;
  onOpenChange: (open: boolean) => void;
  onSaved: (id: string, created: boolean) => void | Promise<void>;
}) {
  const t = useT("features");
  return (
    <DialogContent className="sm:max-w-sm">
      <DialogHeader>
        <DialogTitle>{workspace ? t("wsEditDialogTitle") : t("wsNew")}</DialogTitle>
        <DialogDescription>
          {workspace
            ? t("wsEditDialogDescription")
            : t("wsNewDialogDescription")}
        </DialogDescription>
      </DialogHeader>
      <WorkspaceFields
        workspace={workspace}
        onCancel={() => onOpenChange(false)}
        onSaved={async (id, created) => {
          onOpenChange(false);
          await onSaved(id, created);
        }}
        footer={(actions) => <DialogFooter>{actions}</DialogFooter>}
      />
    </DialogContent>
  );
}

/** Save a workspace: PATCH an existing one, POST a new one. Returns its id, or null. */
async function saveWorkspace(
  workspace: WorkspaceInfo | null,
  fields: { name: string; icon: string; logo: string | null },
  fallbackError: string,
): Promise<{ id: string; created: boolean } | { error: string }> {
  const res = workspace
    ? await fetch(`/api/workspaces/${workspace.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: fields.name, icon: fields.icon.trim() || null, logo: fields.logo }),
      })
    : await fetch("/api/workspaces", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: fields.name, icon: fields.icon.trim() || undefined, logo: fields.logo ?? undefined }),
      });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    return { error: typeof body.error === "string" ? body.error : fallbackError };
  }
  if (workspace) return { id: workspace.id, created: false };
  const ws = (await res.json()) as { id: string };
  return { id: ws.id, created: true };
}

/**
 * The workspace's fields — name, icon, logo — and Cancel / Save. Inline in
 * Settings → Workspaces; the dialog above wraps the same thing.
 */
export function WorkspaceFields({
  workspace,
  onCancel,
  onSaved,
  footer = (actions) => <div className="flex justify-end gap-2">{actions}</div>,
}: {
  workspace: WorkspaceInfo | null;
  onCancel: () => void;
  onSaved: (id: string, created: boolean) => void | Promise<void>;
  footer?: (actions: React.ReactNode) => React.ReactNode;
}) {
  const t = useT("features");
  const tc = useT("common");
  const [name, setName] = useState(workspace?.name ?? "");
  const [icon, setIcon] = useState(workspace?.icon ?? "");
  const [logo, setLogo] = useState<string | null>(workspace?.logo ?? null);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const pickLogo = async (file: File | undefined | null) => {
    if (!file || !file.type.startsWith("image/")) return;
    try {
      setLogo(await fileToLogo(file));
    } catch {
      // unreadable image — keep whatever was there
    }
  };

  const submit = async () => {
    const trimmed = name.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    setError(null);
    try {
      const saved = await saveWorkspace(workspace, { name: trimmed, icon, logo }, t("wsSaveFailed"));
      if ("error" in saved) setError(saved.error);
      else await onSaved(saved.id, saved.created);
    } finally {
      setBusy(false);
    }
  };

  const label = "block px-0.5 pb-1.5 text-[12px] text-muted-foreground";
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <div>
        <label className={label} htmlFor="ws-name">
          {tc("name")}
        </label>
        <div className="flex items-center gap-2">
          <Input
            value={icon}
            onChange={(e) => setIcon(e.target.value)}
            placeholder="🙂"
            maxLength={4}
            className="w-14 text-center text-lg"
            aria-label={t("wsIconAria")}
          />
          <Input
            id="ws-name"
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t("wsNamePlaceholder")}
            className="flex-1 text-sm"
          />
        </div>
      </div>

      <div>
        <span className={label}>{t("wsIcon")}</span>
        <div className="flex flex-wrap gap-1">
          {ICON_PRESETS.map((emoji) => (
            <button
              key={emoji}
              type="button"
              onClick={() => setIcon(emoji)}
              className={`flex h-8 w-8 items-center justify-center rounded-lg text-base transition-colors hover:bg-accent ${
                icon === emoji ? "bg-accent ring-1 ring-primary/50" : ""
              }`}
            >
              {emoji}
            </button>
          ))}
        </div>
      </div>

      <div>
        <span className={label}>{t("wsLogo")}</span>
        {/* Click to browse or drag an image in; it wins over the icon. */}
        <div
          role="button"
          tabIndex={0}
          onClick={() => fileRef.current?.click()}
          onKeyDown={(e) => {
            if (e.key === "Enter") fileRef.current?.click();
          }}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            void pickLogo(e.dataTransfer.files?.[0]);
          }}
          className={`flex cursor-pointer items-center gap-3 rounded-xl border border-dashed px-3 py-3 transition-colors ${
            dragging ? "border-primary bg-primary/10" : "border-border/70 hover:border-border"
          }`}
        >
          {logo ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={logo} alt={t("wsLogoAlt")} className="h-10 w-10 shrink-0 rounded-md object-cover" />
          ) : (
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-muted/40">
              <ImagePlus className="h-4 w-4 text-muted-foreground" />
            </span>
          )}
          <span className="min-w-0 flex-1 text-[12px] text-muted-foreground">
            {logo ? t("wsLogoReplace") : t("wsLogoDrop")}
          </span>
          {logo && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setLogo(null);
              }}
              className="shrink-0 text-[11px] text-muted-foreground underline-offset-2 hover:text-destructive hover:underline"
            >
              {tc("remove")}
            </button>
          )}
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              void pickLogo(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
        </div>
      </div>

      {error && <p className="text-[12px] text-destructive">{error}</p>}

      {footer(
        <>
          <Button type="button" variant="outline" onClick={onCancel} disabled={busy}>
            {tc("cancel")}
          </Button>
          <Button type="submit" disabled={!name.trim() || busy} className="gap-1.5">
            {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {workspace ? tc("save") : t("wsCreate")}
          </Button>
        </>,
      )}
    </form>
  );
}
