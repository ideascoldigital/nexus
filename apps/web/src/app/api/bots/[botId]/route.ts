import { Prisma, prisma } from "@nexux/db";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { applyBotBrowserColor, stopBotSession } from "@/lib/bot-manager";
import { botDataFor, botInputSchema } from "@/lib/bot-view";
import { missingEndpoint } from "@/lib/docker-endpoints";
import { tearDownBot } from "@/lib/project-teardown";
import { renamedInTeam } from "@/services/teams";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ botId: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  const { botId } = await params;
  const bot = await prisma.bot.findUnique({ where: { id: botId } });
  if (!bot) return NextResponse.json({ error: "Bot not found" }, { status: 404 });
  return NextResponse.json(bot);
}

export async function PATCH(req: NextRequest, { params }: Params) {
  const { botId } = await params;
  const parsed = botInputSchema
    .partial()
    // Deactivated: kept, out of the inbox's way, its routines paused.
    .extend({ disabled: z.boolean().optional() })
    .safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }
  const { disabled, ...input } = parsed.data;
  const exists = await prisma.bot.findUnique({
    where: { id: botId },
    select: { name: true, teamId: true, disabledAt: true },
  });
  if (!exists) return NextResponse.json({ error: "Bot not found" }, { status: 404 });
  if (await missingEndpoint(parsed.data.dockerEndpointId)) {
    return NextResponse.json({ error: "That Docker endpoint no longer exists." }, { status: 400 });
  }
  const turnedOff = disabled === true && !exists.disabledAt;
  const bot = await prisma.bot.update({
    where: { id: botId },
    data: {
      ...(botDataFor(input, Prisma.DbNull) as Prisma.BotUpdateInput),
      // Already off stays off since when it was; on again clears it.
      ...(turnedOff ? { disabledAt: new Date() } : disabled === false ? { disabledAt: null } : {}),
    },
  });
  // A bot that is off does not keep a computer up: it sleeps, and wakes as itself.
  if (turnedOff) await stopBotSession(botId).catch((err) => console.warn("[bots] could not put the computer to sleep:", err));
  if (exists.teamId && bot.name !== exists.name) await renamedInTeam(exists.teamId, exists.name, bot.name);
  if (parsed.data.color !== undefined) void applyBotBrowserColor(botId);
  return NextResponse.json(bot);
}

/**
 * Deletes the bot, its computer (if one is up) and its chat history. A project
 * chat takes its project along: sandboxes destroyed, then the project — unless
 * another bot still belongs to it. Folders on disk stay.
 */
export async function DELETE(_req: NextRequest, { params }: Params) {
  const { botId } = await params;
  const bot = await prisma.bot.findUnique({ where: { id: botId }, select: { id: true } });
  if (!bot) return NextResponse.json({ error: "Bot not found" }, { status: 404 });
  const { removingProject } = await tearDownBot(botId);
  return NextResponse.json({ ok: true, removingProject });
}
