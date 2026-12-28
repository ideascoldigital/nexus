"use client";

// Where one chat's Telegram goes (lib/telegram-places): the main chat (in a topic
// of its own when it has topics) or a group of its own, made from here with one
// tap — Telegram asks which group, or makes a new one, and the bot joins as an
// admin. Also: mute its notices, and a chat id by hand for the rare case.

import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";

import type { TelegramPlaceView } from "@/app/api/telegram/place/route";
import { Button } from "@/components/ui/button";
import { BrandIcon } from "@/components/ui/brand-icon";
import { useToast } from "@/hooks/use-toast";
import { useT } from "@/i18n/provider";
import { cn } from "@/lib/utils";
import { openExternal } from "@/services/updates";

export type TelegramPlaceTarget = { k: "proj" | "bot"; id: string };

async function json<T>(res: Response): Promise<T> {
  const body = (await res.json().catch(() => ({}))) as T & { error?: unknown };
  if (!res.ok) throw new Error(typeof body.error === "string" ? body.error : `Error ${res.status}`);
  return body;
}

export function TelegramPlace({ place, className }: { place: TelegramPlaceTarget; className?: string }) {
  const t = useT("botPanel");
  const tc = useT("common");
  const qc = useQueryClient();
  const { toast } = useToast();
  const key = ["telegram-place", place.k, place.id];
  // The group shown when the link was opened: a different one means it worked.
  const [pending, setPending] = useState<{ base: string | null } | null>(null);
  const [byHand, setByHand] = useState<string | null>(null);

  const view = useQuery({
    queryKey: key,
    queryFn: async () => json<TelegramPlaceView>(await fetch(`/api/telegram/place?k=${place.k}&id=${encodeURIComponent(place.id)}`)),
    refetchInterval: (q) => (pending && (q.state.data?.group?.id ?? null) === pending.base ? 3000 : false),
  });
  const groupId = view.data?.group?.id ?? null;
  const done = pending !== null && groupId !== pending.base;
  const waiting = pending !== null && !done;

  useEffect(() => {
    if (done) toast({ title: t("tgLinked") });
  }, [done, toast, t]);
  useEffect(() => {
    if (!waiting) return;
    const stop = setTimeout(() => setPending(null), 10 * 60 * 1000);
    return () => clearTimeout(stop);
  }, [waiting]);

  const patch = useMutation({
    mutationFn: async (body: { muted?: boolean; group?: string | null }) =>
      json(
        await fetch("/api/telegram/place", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...place, ...body }),
        }),
      ),
    onSuccess: () => qc.invalidateQueries({ queryKey: key }),
    onError: (err) => toast({ title: err instanceof Error ? err.message : String(err), variant: "destructive" }),
  });
  const link = useMutation({
    mutationFn: async () =>
      json<{ url: string }>(
        await fetch("/api/telegram/place/link", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(place) }),
      ),
    onSuccess: async ({ url }) => {
      setPending({ base: groupId });
      await openExternal(url);
    },
    onError: (err) => toast({ title: t("tgLinkFailed"), description: err instanceof Error ? err.message : undefined, variant: "destructive" }),
  });

  const d = view.data;
  const where = !d
    ? null
    : d.group
      ? d.group.title
        ? t("tgWhereGroup", { title: d.group.title })
        : t("tgWhereGroupUnknown")
      : !d.mainLinked
        ? t("tgWhereMainNotLinked")
        : d.mainTopics
          ? t("tgWhereMainTopic")
          : t("tgWhereMain");

  return (
    <div className={cn("px-3 py-2.5", className)}>
      <div className="flex items-center gap-2.5 text-[13px]">
        <BrandIcon brand="telegram" className="h-4 w-4" />
        Telegram
        <span className={cn("ml-auto text-[11px]", d?.configured ? "text-emerald-400/90" : "text-muted-foreground")}>
          {d?.configured ? (d.username ? `@${d.username}` : t("detailsConnected")) : t("detailsNotConnected")}
        </span>
      </div>
      {d && !d.configured && <p className="pt-1 pl-[26px] text-[11.5px] text-muted-foreground">{t("detailsConnectFirst")}</p>}
      {d?.configured && (
        <div className="space-y-2 pt-1.5 pl-[26px] text-[12px]">
          <p>{where}</p>
          {d.group?.title && (
            <p className="text-[11.5px] text-muted-foreground">
              {d.group.admin === false ? (
                <span className="text-amber-300/90">{t("tgGroupNotAdmin")}</span>
              ) : d.group.forum ? (
                t("tgGroupForum")
              ) : (
                t("tgGroupNoForum")
              )}
            </p>
          )}
          {waiting ? (
            <p className="flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
              <Loader2 className="h-3 w-3 animate-spin" />
              {t("tgWaiting")}
            </p>
          ) : (
            !d.group && <p className="text-[11.5px] text-muted-foreground">{t("tgCreateHint")}</p>
          )}
          <div className="flex flex-wrap gap-1.5">
            <Button size="sm" variant={d.group ? "outline" : "secondary"} className="h-7 rounded-lg text-[12px]" disabled={link.isPending} onClick={() => link.mutate()}>
              {link.isPending && <Loader2 className="h-3 w-3 animate-spin" />}
              {d.group ? t("tgAnotherGroup") : t("tgCreateGroup")}
            </Button>
            {d.group && (
              <Button size="sm" variant="ghost" className="h-7 rounded-lg text-[12px]" disabled={patch.isPending} onClick={() => patch.mutate({ group: null })}>
                {t("tgUnlink")}
              </Button>
            )}
          </div>
          <label className="flex items-start gap-2 pt-1">
            <input type="checkbox" className="mt-0.5" checked={!d.muted} disabled={patch.isPending} onChange={(e) => patch.mutate({ muted: !e.target.checked })} />
            <span>
              {t("tgNotify")}
              <span className="block text-[11px] text-muted-foreground">{t("tgNotifyHint")}</span>
            </span>
          </label>
          <details className="text-[11.5px] text-muted-foreground">
            <summary className="cursor-pointer select-none">{t("tgByHand")}</summary>
            <form
              className="flex gap-1.5 pt-1.5"
              onSubmit={(e) => {
                e.preventDefault();
                const v = (byHand ?? "").trim();
                patch.mutate({ group: v || null });
                setByHand(null);
              }}
            >
              <input
                value={byHand ?? d.group?.id ?? ""}
                onChange={(e) => setByHand(e.target.value)}
                placeholder={t("detailsTelegramPlaceholder")}
                className="h-8 min-w-0 flex-1 rounded-lg border border-input bg-transparent px-2.5 font-mono text-[11.5px] outline-none focus:border-ring"
              />
              <Button type="submit" size="sm" variant="secondary" className="h-8 rounded-lg" disabled={patch.isPending || byHand === null}>
                {tc("save")}
              </Button>
            </form>
          </details>
        </div>
      )}
    </div>
  );
}
