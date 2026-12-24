import { NextResponse } from "next/server";
import { terminalToken } from "@nexux/terminal/access";

// Runtime terminal-server discovery. The pty WebSocket server (node-pty) is
// co-started in instrumentation.ts on NEXUX_TERMINAL_PORT. That port differs per
// app instance (web dev 3002, desktop dev 3102, …) so the browser client cannot
// hardcode it — it fetches the live value here. Read at request time, NOT build
// time, so the same bundle works in every target (web, desktop dev, sidecar).
export const dynamic = "force-dynamic";

// It also hands out the token the server asks for on every shell upgrade
// (@nexux/terminal access.ts). Only a page of this origin can read it here.
export function GET() {
  const port = Number(process.env.NEXUX_TERMINAL_PORT ?? 3002);
  return NextResponse.json({ port, token: terminalToken() });
}
