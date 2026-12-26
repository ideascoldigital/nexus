/**
 * Quit and reopen the native app so an installed update takes effect (see
 * lib/relaunch.ts). Native only.
 *
 * Guarded by localRequestRejection (no auth here, D-34). Only when the Tauri
 * shell started this sidecar (NEXUX_SHELL=native): the relaunch script kills
 * this process's *parent*, which is a terminal shell if start.js was run by
 * hand.
 */

import { NextResponse } from "next/server";

import { canRelaunch } from "@/lib/auto-update";
import { localRequestRejection } from "@/lib/local-request";
import { activeWork, type ActiveWork } from "@/lib/active-work";
import { relaunch } from "@/lib/relaunch";
import { cancelRestartWhenIdle, restartScheduled, restartWhenIdle } from "@/lib/restart-when-idle";

export const dynamic = "force-dynamic";

export type RestartStatus = ActiveWork & { scheduled: boolean };

/** What a restart would cut off, and whether one is already waiting for it to end. */
export async function GET() {
  if (process.env.NEXUX_NATIVE !== "1") {
    return NextResponse.json({ error: "native app only" }, { status: 404 });
  }
  const body: RestartStatus = { ...(await activeWork()), scheduled: restartScheduled() };
  return NextResponse.json(body);
}

/** Stop waiting: the update stays installed and applies the next time Nexus opens. */
export async function DELETE(req: Request) {
  const refused = localRequestRejection(req);
  if (refused) return NextResponse.json({ error: refused }, { status: 403 });
  cancelRestartWhenIdle();
  return NextResponse.json({ ok: true });
}

export async function POST(req: Request) {
  if (process.env.NEXUX_NATIVE !== "1") {
    return NextResponse.json({ error: "native app only" }, { status: 404 });
  }
  const refused = localRequestRejection(req);
  if (refused) return NextResponse.json({ error: refused }, { status: 403 });
  if (process.env.NEXUX_SHELL !== "native") {
    return NextResponse.json(
      { error: "not started by the Nexus app — relaunch it by hand" },
      { status: 409 },
    );
  }
  if (!canRelaunch(process.platform)) {
    return NextResponse.json(
      { error: `restart is not supported on ${process.platform} — relaunch Nexus by hand` },
      { status: 409 },
    );
  }
  // {"whenIdle": true}: wait for the running work to end, then restart.
  const asked = (await req.json().catch(() => ({}))) as { whenIdle?: unknown };
  try {
    if (asked.whenIdle === true) {
      restartWhenIdle(relaunch);
      return NextResponse.json({ ok: true, scheduled: true });
    }
    relaunch();
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : String(e) },
      { status: 409 },
    );
  }
  return NextResponse.json({ ok: true });
}
