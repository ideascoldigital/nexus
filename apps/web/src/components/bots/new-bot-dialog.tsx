"use client";

// "Create New Bot": first what it is — an assistant (a teammate with its own
// computer) or a project (spec 39: a chat that creates and runs a project in
// Nexus, with no computer) — then a big preview of the face, a name, a shape
// and a color. An assistant's job and instructions are edited from its panel.

import { useEffect, useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Dices, Loader2 } from "lucide-react";

import { BotAvatar } from "@/components/bots/bot-avatar";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { useT } from "@/i18n/provider";
import { BOT_COLORS, BOT_SHAPES, randomBotLook, type BotShape } from "@/lib/bot-shapes";
import { cn } from "@/lib/utils";
import { createBot } from "@/services/bots";
import { getDockerEndpoints, getHostEndpointKey } from "@/services/docker-endpoints";

export function NewBotDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (id: string) => void;
}) {
  const t = useT("bots");
  const tc = useT("common");
  const { toast } = useToast();
  const qc = useQueryClient();
  const [kind, setKind] = useState<"bot" | "nexus">("bot");
  const [name, setName] = useState("");
  // Each new bot starts with a random face; the dice rolls another.
  const [look, setLook] = useState(() => randomBotLook());
  const { shape, color } = look;
  const setShape = (s: BotShape) => setLook((l) => ({ ...l, shape: s }));
  const setColor = (c: string) => setLook((l) => ({ ...l, color: c }));
  const [rolls, setRolls] = useState(0);
  const roll = () => {
    setLook((l) => randomBotLook(l));
    setRolls((n) => n + 1);
  };
  // null = this machine's docker context, which is where a bot ran before
  // endpoints reached them (D-86).
  const [dockerEndpointId, setDockerEndpointId] = useState<string | null>(null);

  const create = useMutation({
    mutationFn: (intent?: "team") =>
      intent === "team"
        ? // No name: the route names it, and an empty one is refused by the schema.
          createBot({ kind: "nexus", intent, shape: "hexagon", color: "#6366f1" })
        : kind === "nexus"
          ? createBot({ kind, name: name.trim() || "New project", shape, color })
          : createBot({ name: name.trim(), shape, color, dockerEndpointId }),
    onSuccess: (bot) => {
      qc.invalidateQueries({ queryKey: ["bots"] });
      onCreated(bot.id);
      onOpenChange(false);
      setName("");
      setLook(randomBotLook()); // the next one gets a new face too
      setKind("bot");
      setDockerEndpointId(null);
    },
    onError: (err) =>
      toast({
        title: t("newBotCreateFailed"),
        description: err instanceof Error ? err.message : undefined,
        variant: "destructive",
      }),
  });

  const canCreate = kind === "nexus" || Boolean(name.trim());
  const pickKind = (next: "bot" | "nexus") => {
    setKind(next);
    // A project chat starts with Nexus's own face; you can still change it.
    if (next === "nexus") {
      setShape("hexagon");
      setColor("#6366f1");
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-0 overflow-hidden p-0 sm:max-w-[440px]">
        <DialogHeader className="border-b border-border px-4 py-3.5">
          <DialogTitle className="text-[14px] font-semibold">{t("newBotTitle")}</DialogTitle>
        </DialogHeader>
        <form
          className="flex flex-col items-center gap-5 px-4 pt-5 pb-6"
          onSubmit={(e) => {
            e.preventDefault();
            if (canCreate && !create.isPending) create.mutate(undefined);
          }}
        >
          <div className="grid w-full grid-cols-2 gap-2">
            {(
              [
                ["bot", t("newBotAssistant"), t("newBotAssistantHint")],
                ["nexus", t("newBotProject"), t("newBotProjectHint")],
              ] as const
            ).map(([id, label, hint]) => (
              <button
                key={id}
                type="button"
                aria-pressed={kind === id}
                onClick={() => pickKind(id)}
                className={cn(
                  "rounded-xl border px-3 py-2 text-left transition-colors",
                  kind === id ? "border-primary/60 bg-primary/10" : "border-border hover:bg-accent/60",
                )}
              >
                <span className="block text-[13px] font-medium">{label}</span>
                <span className="block text-[11px] leading-snug text-muted-foreground">{hint}</span>
              </button>
            ))}
          </div>
          {/* A team is built by talking (spec 43), so it needs no fields of its
              own here: one quiet line, and Nexus asks the rest. */}
          <button
            type="button"
            disabled={create.isPending}
            onClick={() => create.mutate("team")}
            className="-mt-2.5 text-[11.5px] text-muted-foreground transition-colors hover:text-foreground disabled:opacity-50"
          >
            {t.rich("newBotTeam", undefined, { u: (c) => <span className="underline underline-offset-2">{c}</span> })}
          </button>

          <div className="relative">
            {/* Re-keyed per roll so the new face pops in. */}
            <div key={rolls} className="animate-in duration-300 zoom-in-75 fade-in">
              <BotAvatar shape={shape} color={color} size={108} looking />
            </div>
            <button
              type="button"
              onClick={roll}
              aria-label={t("newBotRandomLabel")}
              title={t("newBotRandomTitle")}
              className="absolute -right-3 -bottom-1 flex h-8 w-8 items-center justify-center rounded-full border border-border bg-popover text-muted-foreground shadow-sm transition-all hover:rotate-12 hover:text-foreground active:scale-90"
            >
              <Dices className="h-4 w-4" />
            </button>
          </div>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={kind === "nexus" ? t("newBotProjectNamePlaceholder") : t("newBotNamePlaceholder")}
            maxLength={60}
            autoFocus
            className="h-9 w-full rounded-lg border border-input bg-transparent px-3 text-center text-[13px] outline-none placeholder:text-muted-foreground focus:border-ring"
          />
          <div className="flex max-w-[300px] flex-wrap justify-center gap-x-3 gap-y-2.5">
            {BOT_SHAPES.map((s) => (
              <button
                key={s}
                type="button"
                aria-label={t("newBotShape", { shape: s })}
                aria-pressed={shape === s}
                onClick={() => setShape(s)}
                className={cn(
                  "group rounded-xl p-1 transition-colors",
                  shape === s ? "bg-accent ring-1 ring-foreground/25" : "hover:bg-accent/60",
                )}
              >
                <BotAvatar shape={s} color={color} size={40} looking={shape === s} />
              </button>
            ))}
          </div>
          <div className="flex max-w-[260px] flex-wrap justify-center gap-2.5">
            {BOT_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                aria-label={t("newBotColor", { color: c })}
                aria-pressed={color === c}
                onClick={() => setColor(c)}
                className={cn(
                  "h-6 w-6 rounded-full ring-offset-2 ring-offset-popover transition-shadow",
                  color === c && "ring-2 ring-foreground/60",
                )}
                style={{ background: c }}
              />
            ))}
          </div>
          {kind === "bot" && <RunsOnSwitch value={dockerEndpointId} onChange={setDockerEndpointId} />}
          <button type="submit" hidden />
        </form>
        <DialogFooter className="m-0 rounded-none border-t border-border bg-transparent px-4 py-3">
          <Button variant="secondary" className="rounded-full px-4" onClick={() => onOpenChange(false)}>
            {tc("cancel")}
          </Button>
          <Button
            className="rounded-full px-4"
            disabled={!canCreate || create.isPending}
            onClick={() => create.mutate(undefined)}
          >
            {create.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {tc("create")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Which daemon the new bot's computer will start on (D-86).
 *
 * Renders nothing at all until an endpoint exists: someone with one machine
 * has no choice to make, and a dialog this small should not show a control
 * whose only option is the default.
 */
function RunsOnSwitch({
  value,
  onChange,
}: {
  value: string | null;
  onChange: (id: string | null) => void;
}) {
  const t = useT("bots");
  const endpoints = useQuery({ queryKey: ["docker-endpoints"], queryFn: getDockerEndpoints });
  // A Nexus host has no Docker of its own (spec 27 phase 6): its bots can only
  // run on an endpoint, so "This machine" is not offered and the first is picked.
  const host = useQuery({ queryKey: ["host-endpoint-key"], queryFn: getHostEndpointKey });
  const isHost = host.data?.isHost ?? false;
  const list = endpoints.data ?? [];
  const firstId = list[0]?.id ?? null;
  useEffect(() => {
    if (isHost && value === null && firstId) onChange(firstId);
  }, [isHost, value, firstId, onChange]);

  if (list.length === 0) {
    return isHost ? (
      <p className="max-w-xs rounded-md border border-amber-500/40 bg-amber-500/5 p-2.5 text-center text-[11px] text-muted-foreground">
        {t.rich("newBotHostNoDocker", undefined, {
          link: (c) => (
            <Link href="/settings?tab=cloud" className="underline underline-offset-2">
              {c}
            </Link>
          ),
        })}
      </p>
    ) : null;
  }

  const options = [
    ...(isHost ? [] : [{ id: null as string | null, label: t("newBotThisMachine"), hint: t("newBotThisMachineHint") }]),
    ...list.map((e) => ({
      id: e.id as string | null,
      label: e.name,
      hint:
        e.kind === "remote"
          ? t("newBotRemoteHint", { host: e.host.replace(/^ssh:\/\//i, "") })
          : t("newBotLocalDaemonHint"),
    })),
  ];
  const chosen = options.find((o) => o.id === value) ?? options[0];

  return (
    <div className="flex flex-col items-center gap-1.5 pt-1">
      <span className="text-[11px] text-muted-foreground">{t("newBotRunsOn")}</span>
      <div className="flex flex-wrap justify-center gap-1">
        {options.map((o) => (
          <button
            key={o.id ?? "this-machine"}
            type="button"
            aria-pressed={value === o.id}
            title={o.hint}
            onClick={() => onChange(o.id)}
            className={cn(
              "rounded-full border px-3 py-1 text-[12px] transition-colors",
              value === o.id
                ? "border-primary/60 bg-primary/10 text-foreground"
                : "border-border/60 text-muted-foreground hover:text-foreground",
            )}
          >
            {o.label}
          </button>
        ))}
      </div>
      <span className="text-[11px] text-muted-foreground">{chosen.hint}</span>
    </div>
  );
}
