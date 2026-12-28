import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { DeviceError, devicesOverview, downloadRuntime, isUdid, openInSimulator, shownDevice } from "@/lib/devices";
import { localRequestRejection } from "@/lib/local-request";
import { deviceAction, projectDeviceContext } from "@/services/devices";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ projectId: string }> };

/** The Devices tab (spec 45): the simulators on this Mac, which stream, and the one the chat last showed. */
export async function GET(_req: NextRequest, { params }: Params) {
  const { projectId } = await params;
  return NextResponse.json({ ...(await devicesOverview()), shown: shownDevice(projectId) });
}

const actionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.enum(["show", "boot", "shutdown"]), device: z.string().trim().min(1).max(100) }),
  z.object({ action: z.literal("simulator"), device: z.string().refine(isUdid) }),
  z.object({ action: z.literal("runtime") }),
]);

/**
 * What the Devices tab does with a phone: show it (boot it, start its stream),
 * boot or shut it down, open it in Simulator.app; or download the iOS
 * runtime. JSON only, from this machine: it starts processes.
 */
export async function POST(req: NextRequest, { params }: Params) {
  const rejected = localRequestRejection(req);
  if (rejected) return NextResponse.json({ error: rejected }, { status: 403 });
  const { projectId } = await params;
  const parsed = actionSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Bad request" }, { status: 400 });
  try {
    const body = parsed.data;
    if (body.action === "simulator") {
      await openInSimulator(body.device);
      return NextResponse.json({ ok: true });
    }
    if (body.action === "runtime") return NextResponse.json(downloadRuntime(projectId, (await projectDeviceContext(projectId)).cwd));
    return NextResponse.json(await deviceAction({ projectId, ...body }));
  } catch (err) {
    if (err instanceof DeviceError) return NextResponse.json({ error: err.message }, { status: err.status });
    throw err;
  }
}
