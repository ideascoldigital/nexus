import { NextRequest, NextResponse } from "next/server";

import { loadTrayPrefs, saveTrayPrefs } from "@/lib/tray-prefs-store";
import type { TrayPrefs } from "@/lib/tray-prefs";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json(await loadTrayPrefs());
}

/** Partial update: only the keys sent change. */
export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => null)) as Partial<TrayPrefs> | null;
  if (!body || typeof body !== "object") return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  return NextResponse.json(await saveTrayPrefs(body));
}
