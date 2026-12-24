/** Which build a host runs and whether a newer release is out (lib/host-version.ts). */

import { NextRequest, NextResponse } from "next/server";

import { prisma } from "@nexux/db";

import { fetchHostVersion } from "@/lib/host-version";

type Params = { params: Promise<{ hostId: string }> };

export const dynamic = "force-dynamic";

export async function GET(_req: NextRequest, { params }: Params) {
  const { hostId } = await params;
  const host = await prisma.nexusHost.findUnique({
    where: { id: hostId },
    select: { status: true, tailscaleIp: true },
  });
  if (!host) return NextResponse.json({ error: "No such host" }, { status: 404 });
  if (host.status !== "running" || !host.tailscaleIp) return NextResponse.json({ reachable: false });
  return NextResponse.json(await fetchHostVersion(`http://${host.tailscaleIp}:3030`));
}
