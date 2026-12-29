// The phones on this Mac (spec 45): iOS simulators, found and booted with
// `xcrun simctl`, each shown through serve-sim (Expo's simulator streamer,
// Apache-2.0) — one serve-sim per device, locked to it (`--single-device`),
// started like any process of the project so it shows in Processes. The
// Devices surface puts its page in the integrated browser; the chat acts on the
// phone through the same serve-sim (its CLI for input, its endpoints for the
// accessibility tree and the app in front) and simctl for the rest.
//
// Phase 1 is iOS only. Android (AVDs, adb, scrcpy) is phase 3.

import { execFile, execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

import { getConfig } from "@nexux/config";

import { applySetting, DeviceTestError, loginShell, recordingNow, runFlow, startRecording, stopRecording } from "@/lib/device-testing";
import { fnpmPath, fnpmVersion, versionAtLeast } from "@/lib/fnpm";
import { isAlive, listLocalProcesses, startLocalProcess, stopLocalProcess, type LocalProcessView } from "@/lib/local-processes";

const execFileP = promisify(execFile);

/** The serve-sim this Nexus was tried with. A new version is a deliberate bump (and an fnpm review). */
export const SERVE_SIM = "@expo/serve-sim@0.16.0";

export class DeviceError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

export type DeviceState = "booted" | "booting" | "shutdown" | "other";

export type Device = {
  udid: string;
  name: string;
  /** "iOS 27.3" */
  os: string;
  state: DeviceState;
  /** iphone, ipad: what the panel draws as its icon. */
  kind: "iphone" | "ipad" | "other";
};

/** Every simulator id is a UUID; anything else is refused before it reaches a command. */
const UDID = /^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$/i;
export const isUdid = (v: unknown): v is string => typeof v === "string" && UDID.test(v);

/** "com.apple.CoreSimulator.SimRuntime.iOS-27-3" → "iOS 27.3". Pure. */
export function runtimeName(key: string): string {
  const m = /SimRuntime\.([A-Za-z]+)-(\d+(?:-\d+)*)$/.exec(key);
  return m ? `${m[1]} ${m[2]!.replace(/-/g, ".")}` : key;
}

function stateOf(raw: unknown): DeviceState {
  const s = String(raw ?? "").toLowerCase();
  if (s === "booted") return "booted";
  if (s === "booting") return "booting";
  if (s === "shutdown") return "shutdown";
  return "other";
}

/**
 * `simctl list devices available -j`, as the panel lists it: iOS only, newest
 * OS first, iPhones before iPads, booted ones first within each. Pure.
 */
export function parseSimctlDevices(json: string): Device[] {
  let data: { devices?: Record<string, unknown> };
  try {
    data = JSON.parse(json) as typeof data;
  } catch {
    return [];
  }
  const out: (Device & { order: number[] })[] = [];
  for (const [runtime, list] of Object.entries(data.devices ?? {})) {
    if (!/SimRuntime\.iOS-/.test(runtime) || !Array.isArray(list)) continue;
    const version = (/iOS-(\d+(?:-\d+)*)$/.exec(runtime)?.[1] ?? "0").split("-").map(Number);
    for (const d of list as Record<string, unknown>[]) {
      if (!isUdid(d.udid) || d.isAvailable === false || typeof d.name !== "string") continue;
      const kind = /iPad/i.test(d.name) ? "ipad" : /iPhone/i.test(d.name) ? "iphone" : "other";
      out.push({ udid: d.udid, name: d.name, os: runtimeName(runtime), state: stateOf(d.state), kind, order: version });
    }
  }
  const rank = (d: Device) => (d.kind === "iphone" ? 0 : d.kind === "ipad" ? 1 : 2);
  const on = (d: Device) => (d.state === "booted" || d.state === "booting" ? 0 : 1);
  out.sort((a, b) => {
    for (let i = 0; i < Math.max(a.order.length, b.order.length); i++) {
      const diff = (b.order[i] ?? 0) - (a.order[i] ?? 0);
      if (diff) return diff;
    }
    return rank(a) - rank(b) || on(a) - on(b) || a.name.localeCompare(b.name);
  });
  return out.map((d) => ({ udid: d.udid, name: d.name, os: d.os, state: d.state, kind: d.kind }));
}

/** Whether `simctl list runtimes -j` has an iOS runtime that can run. Pure. */
export function hasIosRuntime(json: string): boolean {
  try {
    const data = JSON.parse(json) as { runtimes?: { platform?: string; name?: string; isAvailable?: boolean }[] };
    return (data.runtimes ?? []).some((r) => (r.platform === "iOS" || /^iOS /.test(r.name ?? "")) && r.isAvailable !== false);
  } catch {
    return false;
  }
}

async function simctl(args: string[], timeoutMs = 30_000): Promise<string> {
  try {
    const { stdout } = await execFileP("xcrun", ["simctl", ...args], { timeout: timeoutMs, maxBuffer: 32 * 1024 * 1024 });
    return stdout;
  } catch (err) {
    const e = err as { stderr?: string; message: string };
    throw new DeviceError((e.stderr || e.message).trim().split("\n").slice(-3).join(" "));
  }
}

export type DevicesOverview = {
  /** False off macOS, or without Xcode's command line tools. */
  supported: boolean;
  /** Why not, in one line (for the chat). */
  reason?: string;
  /** Why not, for the Devices tab to say in the user's language. */
  missing?: "platform" | "xcode";
  /** No iOS runtime installed: the simulators are there but cannot run. */
  needsRuntime: boolean;
  /** serve-sim's helpers are arm64 only: an Intel Mac lists and boots, but shows nothing. */
  canStream: boolean;
  /** inUse: the chat acted on it in the last few seconds. recording: a clip is being recorded. */
  devices: (Device & { streamUrl: string | null; inUse: boolean; recording: boolean })[];
};

/** What the Devices surface lists: the simulators, which ones stream, and what is missing. */
export async function devicesOverview(): Promise<DevicesOverview> {
  const empty = { needsRuntime: false, canStream: false, devices: [] };
  if (process.platform !== "darwin") return { supported: false, missing: "platform", reason: "Phone simulators need a Mac (iOS); Android is not supported yet.", ...empty };
  let devicesJson: string;
  let runtimesJson: string;
  try {
    [devicesJson, runtimesJson] = await Promise.all([simctl(["list", "devices", "available", "-j"]), simctl(["list", "runtimes", "-j"])]);
  } catch {
    return {
      supported: false,
      missing: "xcode",
      reason:
        "Xcode is needed for the iPhone simulators (xcrun simctl failed): install it from the App Store and open it once; if it is installed, point the tools at it with `sudo xcode-select -s /Applications/Xcode.app`.",
      ...empty,
    };
  }
  const streams = deviceStreams();
  // A stream is offered to the tab only once it answers: shown while serve-sim
  // is still starting (about 5 s), the page's first load fails and the window
  // is left with nothing in it.
  const ready = new Map(await Promise.all([...streams].map(async ([udid, st]) => [udid, await streamReady(st.url, st.process.id)] as const)));
  return {
    supported: true,
    needsRuntime: !hasIosRuntime(runtimesJson),
    canStream: os.arch() === "arm64",
    devices: parseSimctlDevices(devicesJson).map((d) => ({
      ...d,
      // Turned off (here or in Apple's window), its stream shows nothing live.
      streamUrl: d.state === "booted" && ready.get(d.udid) ? pageOf(streams.get(d.udid)) : null,
      inUse: Date.now() - (usedAt.get(d.udid) ?? 0) < IN_USE_MS,
      recording: d.state === "booted" && recordingNow(d.udid) !== null,
    })),
  };
}

export async function bootDevice(udid: string): Promise<void> {
  if (!isUdid(udid)) throw new DeviceError("Not a simulator id");
  try {
    await simctl(["boot", udid], 120_000);
  } catch (err) {
    // Booted already is what was asked for.
    if (!/current state: Booted/i.test((err as Error).message)) throw err;
  }
  await simctl(["bootstatus", udid, "-b"], 180_000).catch(() => undefined);
}

export async function shutdownDevice(udid: string): Promise<void> {
  if (!isUdid(udid)) throw new DeviceError("Not a simulator id");
  for (const s of listLocalProcesses().filter((p) => p.repo === streamKey(udid) && p.running)) stopLocalProcess(s.id);
  try {
    await simctl(["shutdown", udid], 60_000);
  } catch (err) {
    if (!/current state: Shutdown/i.test((err as Error).message)) throw err;
  }
}

/** The device in Simulator.app, for whatever the stream cannot do. */
/**
 * Apple's own window for a simulator: Simulator.app up to Xcode 26; Xcode 27
 * dropped it and shows simulators in Devices (DeviceHub.app, com.apple.dt.Devices),
 * which cannot be told which one — it opens on its list.
 */
export async function openInSimulator(udid: string): Promise<void> {
  if (!isUdid(udid)) throw new DeviceError("Not a simulator id");
  try {
    await execFileP("open", ["-b", "com.apple.iphonesimulator", "--args", "-CurrentDeviceUDID", udid], { timeout: 15_000 });
    return;
  } catch {
    // No Simulator.app: Xcode 27's Devices.
  }
  try {
    await execFileP("open", ["-b", "com.apple.dt.Devices"], { timeout: 15_000 });
  } catch {
    throw new DeviceError("Neither Simulator nor Xcode's Devices app is installed on this Mac", 404);
  }
}

/** The iOS runtime's download (about 9 GB), as a process the user sees in Processes. */
export function downloadRuntime(projectId: string, cwd: string): { processId: string } {
  const running = listLocalProcesses().find((p) => p.repo === "device:runtime" && p.running);
  if (running) return { processId: running.id };
  const proc = startLocalProcess({ projectId, repo: "device:runtime", label: "iOS runtime", command: "xcodebuild -downloadPlatform iOS", cwd });
  return { processId: proc.id };
}

// ── Streams ────────────────────────────────────────────────────────────────

/** The Processes row of a device's serve-sim: one per device, whichever project started it. */
export const streamKey = (udid: string) => `device:${udid}`;

/** The port in a serve-sim command Nexus wrote ("… -p 3201"). Pure. */
export function streamPort(command: string): number | null {
  const m = /\s-p\s+(\d{2,5})\b/.exec(command);
  return m ? Number(m[1]) : null;
}

/** The first fnpm whose `dlx` audits a pinned scoped package (`@scope/pkg@x.y.z`). */
export const FNPM_PINS_DLX: [number, number, number] = [0, 5, 0];

/**
 * The serve-sim command for one device, on a port. Pure. Through fnpm it is
 * audited first and blocked unless reviewed (`fnpm allow`); its `--` is needed.
 * Pinned everywhere but an fnpm older than 0.5.0, whose dlx cannot audit
 * `@scope/pkg@version` ("could not find package.json") — there by name only.
 */
export function serveSimCommand(udid: string, port: number, withFnpm: boolean, fnpmPins = true): string {
  if (!isUdid(udid)) throw new DeviceError("Not a simulator id");
  const args = `--single-device ${udid} --disable-share -p ${port}`;
  if (!withFnpm) return `npx -y ${SERVE_SIM} ${args}`;
  return `fnpm dlx ${fnpmPins ? SERVE_SIM : SERVE_SIM.replace(/@[\d.]+$/, "")} -- ${args}`;
}

type Stream = { url: string; port: number; process: LocalProcessView };

/** The device streams running now, by udid. */
/**
 * The stream's page for the Devices tab, named after its process. The tab's
 * window outlives a stream (it hides with the phone shut down) and does not
 * load an address it already has: a stream started again on the same port
 * would leave the dead one's page in it. serve-sim ignores the query.
 */
export function pageOf(stream: { url: string; process: { id: string } } | undefined): string | null {
  return stream ? `${stream.url}?stream=${encodeURIComponent(stream.process.id)}` : null;
}

// A process found answering once is not asked again: it is checked again only when it is a new one.
const answered = new Set<string>();

/** Whether a stream's server answers yet (its /readyz), remembered per process. */
async function streamReady(url: string, processId: string): Promise<boolean> {
  if (answered.has(processId)) return true;
  const ok = (await getStatus(`${url}readyz`, 800)) === 200;
  if (ok) answered.add(processId);
  return ok;
}

function deviceStreams(): Map<string, Stream> {
  const out = new Map<string, Stream>();
  for (const p of listLocalProcesses()) {
    if (!p.running || !p.repo.startsWith("device:") || p.repo === "device:runtime") continue;
    const port = streamPort(p.command);
    if (port) out.set(p.repo.slice("device:".length), { url: `http://127.0.0.1:${port}/`, port, process: p });
  }
  return out;
}

function portFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once("error", () => resolve(false));
    srv.once("listening", () => srv.close(() => resolve(true)));
    srv.listen(port, "127.0.0.1");
  });
}

async function freePort(taken: Set<number>): Promise<number> {
  for (let port = 3200; port < 3300; port++) {
    if (!taken.has(port) && (await portFree(port))) return port;
  }
  throw new DeviceError("No free port between 3200 and 3299 for the device's stream");
}

function getStatus(url: string, timeoutMs: number): Promise<number> {
  return new Promise((resolve) => {
    const req = http.get(url, { timeout: timeoutMs }, (res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    });
    req.on("timeout", () => req.destroy());
    req.on("error", () => resolve(0));
  });
}

function logTail(file: string, bytes = 4096): string {
  try {
    const fd = fs.openSync(file, "r");
    try {
      const size = fs.fstatSync(fd).size;
      const buf = Buffer.alloc(Math.min(bytes, size));
      fs.readSync(fd, buf, 0, buf.length, Math.max(0, size - buf.length));
      return buf.toString("utf8");
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return "";
  }
}

/** Why a serve-sim that ended did not come up, in one line. Pure. */
export function streamFailure(log: string): string {
  const plain = log.replace(/\x1b\[[0-9;]*m/g, "");
  const blocked = /Blocked:? (?:could not audit )?(@expo\/serve-sim@[\w.-]+)/.exec(plain);
  if (blocked && /could not audit/.test(plain)) return `fnpm could not audit ${blocked[1]}, so it did not run it.`;
  if (blocked) {
    return `fnpm blocked ${blocked[1]} (it spawns xcrun simctl, which fnpm flags). Review it and allow it with: fnpm allow ${blocked[1]} --reason "…"`;
  }
  if (/arm64|Bad CPU type/i.test(plain)) return "serve-sim needs an Apple silicon Mac.";
  const last = plain.trim().split("\n").filter(Boolean).slice(-2).join(" ");
  return last ? `The device's stream did not start: ${last}` : "The device's stream did not start.";
}

/**
 * The device's stream, started if it is not running: boots the simulator,
 * starts serve-sim locked to it, and waits until it says it is ready.
 */
export function ensureStream(input: { projectId: string; udid: string; name: string; cwd: string }): Promise<{ url: string; processId: string }> {
  // The panel and the chat may ask at once: one start per device.
  const pending = starting.get(input.udid);
  if (pending) return pending;
  const started = startStream(input).finally(() => starting.delete(input.udid));
  starting.set(input.udid, started);
  return started;
}

const starting: Map<string, Promise<{ url: string; processId: string }>> = ((globalThis as {
  __nexuxDevicesStarting?: Map<string, Promise<{ url: string; processId: string }>>;
}).__nexuxDevicesStarting ??= new Map());

async function startStream(input: { projectId: string; udid: string; name: string; cwd: string }): Promise<{ url: string; processId: string }> {
  const { udid } = input;
  if (!isUdid(udid)) throw new DeviceError("Not a simulator id");
  if (os.arch() !== "arm64") throw new DeviceError("serve-sim needs an Apple silicon Mac. Use Open in Simulator instead.");
  const streams = deviceStreams();
  const running = streams.get(udid);
  const booted = parseSimctlDevices(await simctl(["list", "devices", "available", "-j"])).find((d) => d.udid === udid)?.state === "booted";
  if (running && booted && (await getStatus(`${running.url}readyz`, 3000)) === 200) return { url: running.url, processId: running.process.id };
  // The phone was turned off outside Nexus: its old stream is not of the phone booted now.
  if (running && !booted) stopLocalProcess(running.process.id);

  await bootDevice(udid);
  // A stopped one may hold its port a moment longer: the new one takes another.
  const port = running && booted ? running.port : await freePort(new Set([...streams.values()].map((s) => s.port)));
  const proc = startLocalProcess({
    projectId: input.projectId,
    repo: streamKey(udid),
    label: `Device · ${input.name}`,
    command: serveSimCommand(udid, port, Boolean(fnpmPath()), versionAtLeast(fnpmVersion(), FNPM_PINS_DLX)),
    cwd: input.cwd,
  });
  const url = `http://127.0.0.1:${port}/`;
  // The first run downloads it (and fnpm audits it): give it time.
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 1000));
    if ((await getStatus(`${url}readyz`, 2000)) === 200) return { url, processId: proc.id };
    if (!isAlive(proc.pid)) throw new DeviceError(streamFailure(logTail(proc.logPath)));
  }
  throw new DeviceError("The device's stream is taking too long to start. Its output is in Processes.");
}

// ── Acting on the phone ───────────────────────────────────────────────────

/** When the chat last acted on each device: the panel says "Nexus is using it" for a while. */
const IN_USE_MS = 15_000;
const usedAt: Map<string, number> = ((globalThis as { __nexuxDevicesUsed?: Map<string, number> }).__nexuxDevicesUsed ??= new Map());
const markUsed = (udid: string) => usedAt.set(udid, Date.now());

/** The serve-sim CLI that the device's stream runs from, so input goes through the same version. */
function serveSimScript(): string {
  let ps = "";
  try {
    ps = execFileSync("ps", ["-Ao", "command="], { encoding: "utf8", maxBuffer: 8 * 1024 * 1024 });
  } catch {
    // No ps: no script either.
  }
  const found = /(\/\S+\/@expo\/serve-sim\/dist\/serve-sim\.js)/.exec(ps)?.[1];
  if (!found || !fs.existsSync(found)) throw new DeviceError("The device's stream is not running. Show the device first (action show).");
  return found;
}

/**
 * Nexus's own runtime when it is a Node command line; null under Bun. A release
 * built with Bun (D-141) is one executable whose command line is Nexus's server,
 * not `node <script>`: serve-sim's CLI run on it would start a second Nexus. Pure.
 */
export function ownNode(versions: Record<string, string | undefined>, execPath: string): string | null {
  return versions.bun ? null : execPath;
}

let nodeFound: string | null = null;

/** The node serve-sim's CLI runs on: Nexus's own, or else the user's (the one their login shell finds, as the stream's). */
async function serveSimNode(): Promise<string> {
  const own = ownNode(process.versions, process.execPath);
  if (own) return own;
  if (nodeFound && fs.existsSync(nodeFound)) return nodeFound;
  let found = "";
  try {
    const { stdout } = await execFileP(loginShell(), ["-l", "-c", "command -v node"], { timeout: 15_000 });
    found = stdout.trim().split("\n").pop()?.trim() ?? "";
  } catch {
    // Not found: said below.
  }
  if (!found.startsWith("/") || !fs.existsSync(found)) throw new DeviceError("The phone's controls need Node.js on this Mac (serve-sim runs on it), and none is on the PATH.");
  nodeFound = found;
  return found;
}

async function serveSim(args: string[]): Promise<string> {
  try {
    const { stdout } = await execFileP(await serveSimNode(), [serveSimScript(), ...args], { timeout: 30_000, maxBuffer: 8 * 1024 * 1024 });
    return stdout;
  } catch (err) {
    if (err instanceof DeviceError) throw err;
    const e = err as { stderr?: string; message: string };
    throw new DeviceError((e.stderr || e.message).trim().split("\n").slice(-2).join(" "));
  }
}

type SseEvent = { event: string; data: unknown; at: number };

/** Server-sent events split into their name and JSON data. Pure. */
export function parseSse(text: string): { events: Omit<SseEvent, "at">[]; rest: string } {
  const blocks = text.split("\n\n");
  const rest = blocks.pop() ?? "";
  const events: Omit<SseEvent, "at">[] = [];
  for (const block of blocks) {
    let event = "message";
    const data: string[] = [];
    for (const line of block.split("\n")) {
      if (line.startsWith("event:")) event = line.slice(6).trim();
      else if (line.startsWith("data:")) data.push(line.slice(5).trim());
    }
    if (!data.length) continue;
    try {
      events.push({ event, data: JSON.parse(data.join("\n")) as unknown });
    } catch {
      events.push({ event, data: null });
    }
  }
  return { events, rest };
}

/**
 * Listen to one of serve-sim's event streams until `decide` has an answer, or
 * for `maxMs` (then `decide` is asked once more, with `done`).
 */
function listen<T>(url: string, decide: (events: SseEvent[], done: boolean) => T | undefined, maxMs: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const events: SseEvent[] = [];
    let buf = "";
    let settled = false;
    const finish = (value: T | undefined, err?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      req.destroy();
      if (err) reject(err);
      else if (value === undefined) reject(new DeviceError("The device did not answer in time. Is it still booting?"));
      else resolve(value);
    };
    const start = Date.now();
    const timer = setTimeout(() => finish(decide(events, true)), maxMs);
    const req = http.get(url, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        return finish(undefined, new DeviceError(`The device's stream answered ${res.statusCode}`));
      }
      res.setEncoding("utf8");
      res.on("data", (chunk: string) => {
        const parsed = parseSse(buf + chunk);
        buf = parsed.rest;
        events.push(...parsed.events.map((e) => ({ ...e, at: Date.now() - start })));
        const answer = decide(events, false);
        if (answer !== undefined) finish(answer);
      });
    });
    req.on("error", (e) => finish(undefined, e instanceof DeviceError ? e : new DeviceError(`Could not reach the device's stream: ${e.message}`)));
  });
}

/**
 * The accessibility tree as it is now. serve-sim answers at once with the last
 * one it read, which can be from before the last tap; the next one is fresh.
 * Pure.
 */
export function freshAx(events: { data: unknown; at: number }[], done: boolean): unknown {
  const trees = events.filter((e) => e.data && typeof e.data === "object");
  const fresh = trees.find((e, i) => i > 0 || e.at >= 400);
  if (fresh) return fresh.data;
  return done ? trees.at(-1)?.data : undefined;
}

/** The app in front: serve-sim first clears it, then names it. Null on the home screen. Pure. */
export function frontApp(events: { event: string; data: unknown }[], done: boolean): { bundleId?: string; label?: string; pid?: number } | null | undefined {
  const named = events.find((e) => e.event === "message" && e.data && typeof e.data === "object");
  if (named) return named.data as { bundleId?: string; label?: string; pid?: number };
  return done ? null : undefined;
}

export type ScreenElement = {
  ref: number;
  role: string;
  label: string;
  value: string;
  enabled: boolean;
  /** In points, as the screen is. */
  frame: { x: number; y: number; width: number; height: number };
  id?: string;
};

export type Screen = { width: number; height: number; elements: ScreenElement[] };

/** serve-sim's accessibility event, numbered the way the chat refers to it. Pure. */
export function toScreen(raw: unknown): Screen {
  const r = (raw ?? {}) as { screen?: { width?: number; height?: number }; elements?: Record<string, unknown>[] };
  const elements: ScreenElement[] = [];
  for (const e of r.elements ?? []) {
    const f = (e.frame ?? {}) as Record<string, unknown>;
    const frame = { x: Number(f.x) || 0, y: Number(f.y) || 0, width: Number(f.width) || 0, height: Number(f.height) || 0 };
    if (frame.width <= 0 || frame.height <= 0) continue;
    elements.push({
      ref: elements.length + 1,
      role: String(e.role ?? e.type ?? ""),
      label: String(e.label ?? ""),
      value: String(e.value ?? ""),
      enabled: e.enabled !== false,
      frame,
      ...(typeof e.id === "string" && e.id && !/^\d+(\.\d+)*$/.test(e.id) ? { id: e.id } : {}),
    });
  }
  return { width: Number(r.screen?.width) || 0, height: Number(r.screen?.height) || 0, elements };
}

/** The screen as lines the chat reads: one element each, with its ref. Pure. */
export function screenText(screen: Screen, app: { bundleId?: string; label?: string } | null): string {
  const head = `Screen ${Math.round(screen.width)}×${Math.round(screen.height)} pt${app?.bundleId ? ` · app in front: ${app.label ?? ""} (${app.bundleId})` : " · home screen"}`;
  const rows = screen.elements.map((e) => {
    const f = e.frame;
    const value = e.value && e.value !== e.label ? ` = ${JSON.stringify(e.value)}` : "";
    const id = e.id ? ` #${e.id}` : "";
    return `[${e.ref}] ${e.role} ${JSON.stringify(e.label)}${value}${id}${e.enabled ? "" : " (disabled)"} @ ${Math.round(f.x)},${Math.round(f.y)} ${Math.round(f.width)}×${Math.round(f.height)}`;
  });
  return [head, ...rows].join("\n");
}

/** The element a tap names: its ref, or the one whose label (or id) matches the text best. Pure. */
export function findElement(screen: Screen, by: { ref?: number; text?: string }): ScreenElement | null {
  if (by.ref !== undefined) return screen.elements.find((e) => e.ref === by.ref) ?? null;
  const text = by.text?.trim().toLowerCase();
  if (!text) return null;
  const pick = (test: (e: ScreenElement) => boolean) => screen.elements.filter((e) => e.enabled).find(test) ?? screen.elements.find(test);
  return (
    pick((e) => e.label.toLowerCase() === text || e.id?.toLowerCase() === text) ??
    pick((e) => e.label.toLowerCase().startsWith(text)) ??
    pick((e) => e.label.toLowerCase().includes(text)) ??
    null
  );
}

/** A point in points as serve-sim's 0..1, kept on the screen. Pure. */
export function normalize(screen: Screen, x: number, y: number): { x: number; y: number } {
  const clamp = (v: number) => Math.min(1, Math.max(0, v));
  return { x: clamp(x / (screen.width || 1)), y: clamp(y / (screen.height || 1)) };
}

/** A swipe as serve-sim's gesture: begin, moves, end — a direction or two points. Pure. */
export function swipeEvents(
  screen: Screen,
  from: { x: number; y: number },
  to: { x: number; y: number },
  durationMs = 300,
): { type: "begin" | "move" | "end"; x: number; y: number; delayMs?: number }[] {
  const steps = 10;
  const per = Math.max(0, Math.min(1000, Math.round(durationMs / steps)));
  const events: { type: "begin" | "move" | "end"; x: number; y: number; delayMs?: number }[] = [];
  for (let i = 0; i <= steps; i++) {
    const p = normalize(screen, from.x + ((to.x - from.x) * i) / steps, from.y + ((to.y - from.y) * i) / steps);
    events.push({ type: i === 0 ? "begin" : i === steps ? "end" : "move", ...p, ...(i ? { delayMs: per } : {}) });
  }
  return events;
}

/** From and to of a swipe in a direction: the finger moves that way, across most of the screen. Pure. */
export function swipeFor(screen: Screen, direction: "up" | "down" | "left" | "right") {
  const w = screen.width;
  const h = screen.height;
  switch (direction) {
    case "up":
      return { from: { x: w / 2, y: h * 0.75 }, to: { x: w / 2, y: h * 0.25 } };
    case "down":
      return { from: { x: w / 2, y: h * 0.25 }, to: { x: w / 2, y: h * 0.75 } };
    case "left":
      return { from: { x: w * 0.85, y: h / 2 }, to: { x: w * 0.15, y: h / 2 } };
    case "right":
      return { from: { x: w * 0.15, y: h / 2 }, to: { x: w * 0.85, y: h / 2 } };
  }
}

/**
 * An app to install must come from the project's folders or from where Xcode
 * and Expo build (DerivedData): the chat cannot sideload anything from
 * anywhere on disk. Pure.
 */
export function installAllowed(file: string, roots: string[], home: string): boolean {
  const resolved = path.resolve(file);
  const allowed = [...roots, path.join(home, "Library", "Developer", "Xcode", "DerivedData")].map((r) => path.resolve(r));
  return /\.(app|ipa)\/?$/i.test(resolved) && allowed.some((root) => resolved === root || resolved.startsWith(root + path.sep));
}

const BUNDLE_ID = /^[A-Za-z0-9.-]{1,255}$/;

async function streamFor(udid: string): Promise<Stream> {
  const s = deviceStreams().get(udid);
  if (!s) throw new DeviceError("The device is not shown. Use action show first (it boots it and starts its stream).");
  return s;
}

async function currentScreen(udid: string): Promise<{ screen: Screen; app: { bundleId?: string; label?: string; pid?: number } | null }> {
  const s = await streamFor(udid);
  const [ax, app] = await Promise.all([listen(`${s.url}ax`, freshAx, 2500), listen(`${s.url}appstate`, frontApp, 1500).catch(() => null)]);
  return { screen: toScreen(ax), app };
}

const shotsDir = () => path.join(getConfig().dataDir, "run", "device-shots");

export type DeviceCall = {
  projectId: string;
  action: string;
  device?: string;
  ref?: number;
  text?: string;
  x?: number;
  y?: number;
  toX?: number;
  toY?: number;
  direction?: "up" | "down" | "left" | "right";
  key?: string;
  path?: string;
  bundleId?: string;
  url?: string;
  lines?: number;
  seconds?: number;
  /** For set: which setting. */
  setting?: string;
  /** For set: its value. For record: start or stop. */
  value?: string;
};

/** What the Devices surface should show for a project: the chat's `show`, picked up by the panel. */
const shown: Map<string, string> = ((globalThis as { __nexuxDevicesShown?: Map<string, string> }).__nexuxDevicesShown ??= new Map());
export const shownDevice = (projectId: string) => shown.get(projectId) ?? null;
export const setShownDevice = (projectId: string, udid: string) => shown.set(projectId, udid);

/**
 * One action of `nexux_device`. `roots` are the project's folders (for
 * install); `cwd` is where a stream starts (the main repository's folder).
 */
export async function runDeviceAction(call: DeviceCall, ctx: { roots: string[]; cwd: string }): Promise<unknown> {
  try {
    return await deviceActionIn(call, ctx);
  } catch (err) {
    // The testing helpers' refusals are answers to the chat, like any other.
    if (err instanceof DeviceTestError) throw new DeviceError(err.message);
    throw err;
  }
}

async function deviceActionIn(call: DeviceCall, ctx: { roots: string[]; cwd: string }): Promise<unknown> {
  if (call.action === "list") {
    const o = await devicesOverview();
    if (!o.supported) return { supported: false, reason: o.reason };
    return {
      needsRuntime: o.needsRuntime,
      ...(o.needsRuntime ? { note: "No iOS runtime is installed: run `xcodebuild -downloadPlatform iOS` (about 9 GB) with nexux_run_local." } : {}),
      devices: o.devices.map((d) => ({ device: d.udid, name: d.name, os: d.os, state: d.state, shown: Boolean(d.streamUrl) })),
    };
  }

  const all = (await devicesOverview()).devices;
  const wanted = call.device?.trim();
  const target =
    (wanted && (all.find((d) => d.udid === wanted) ?? all.find((d) => d.name.toLowerCase() === wanted.toLowerCase()))) ||
    (!wanted ? (all.find((d) => d.udid === shownDevice(call.projectId)) ?? all.find((d) => d.streamUrl) ?? all.find((d) => d.state === "booted")) : undefined);
  if (!target) throw new DeviceError(wanted ? `No simulator "${wanted}" on this Mac. Use action list.` : "Name a device (action list shows them).");
  const udid = target.udid;
  markUsed(udid);

  switch (call.action) {
    case "boot":
      await bootDevice(udid);
      return { device: udid, name: target.name, state: "booted" };
    case "shutdown":
      await shutdownDevice(udid);
      return { device: udid, name: target.name, state: "shutdown" };
    case "show": {
      const s = await ensureStream({ projectId: call.projectId, udid, name: target.name, cwd: ctx.cwd });
      setShownDevice(call.projectId, udid);
      return { device: udid, name: target.name, stream: s.url, note: "It shows in the panel's Devices tab (D) when the panel is open." };
    }
    case "screen": {
      const { screen, app } = await currentScreen(udid);
      return screenText(screen, app);
    }
    case "screenshot": {
      fs.mkdirSync(shotsDir(), { recursive: true });
      const file = path.join(shotsDir(), `${udid.slice(0, 8)}-${Date.now()}.png`);
      await simctl(["io", udid, "screenshot", file], 30_000);
      return { path: file, note: "Read it to see the screen; put it in your reply as ![…](path) to show it." };
    }
    case "tap": {
      const { screen } = await currentScreen(udid);
      let point: { x: number; y: number };
      let what: string;
      if (call.ref !== undefined || call.text) {
        const el = findElement(screen, { ref: call.ref, text: call.text });
        if (!el) throw new DeviceError(`Nothing on screen matches ${call.ref !== undefined ? `ref ${call.ref}` : JSON.stringify(call.text)}. Use action screen.`);
        point = { x: el.frame.x + el.frame.width / 2, y: el.frame.y + el.frame.height / 2 };
        what = `${el.role} ${JSON.stringify(el.label)}`;
      } else if (call.x !== undefined && call.y !== undefined) {
        point = { x: call.x, y: call.y };
        what = `${Math.round(call.x)},${Math.round(call.y)}`;
      } else throw new DeviceError("tap needs ref, text, or x and y (points)");
      const n = normalize(screen, point.x, point.y);
      await serveSim(["tap", n.x.toFixed(4), n.y.toFixed(4), "-d", udid]);
      return { tapped: what, note: "Use action screen to see the result." };
    }
    case "swipe": {
      const { screen } = await currentScreen(udid);
      const way =
        call.direction !== undefined
          ? swipeFor(screen, call.direction)
          : call.x !== undefined && call.y !== undefined && call.toX !== undefined && call.toY !== undefined
            ? { from: { x: call.x, y: call.y }, to: { x: call.toX, y: call.toY } }
            : null;
      if (!way) throw new DeviceError("swipe needs direction (up, down, left, right), or x, y, toX and toY in points");
      await serveSim(["gesture", JSON.stringify(swipeEvents(screen, way.from, way.to)), "-d", udid]);
      return { swiped: call.direction ?? "points" };
    }
    case "type": {
      if (!call.text) throw new DeviceError("type needs text");
      await serveSim(["type", "-d", udid, "--", call.text]);
      return { typed: call.text.length };
    }
    case "key": {
      const key = (call.key ?? "").toLowerCase();
      if (key === "enter" || key === "return") await serveSim(["type", "-d", udid, "--", "\n"]);
      else if (key === "home" || key === "lock") await serveSim(["button", key, "-d", udid]);
      else throw new DeviceError("key is home, lock or enter");
      return { pressed: key };
    }
    case "install": {
      if (!call.path) throw new DeviceError("install needs path (a .app built for the simulator)");
      if (!installAllowed(call.path, ctx.roots, os.homedir())) {
        throw new DeviceError("Only a .app from the project's folders or Xcode's DerivedData can be installed.");
      }
      await bootDevice(udid);
      await simctl(["install", udid, path.resolve(call.path)], 180_000);
      return { installed: path.basename(call.path) };
    }
    case "launch":
    case "terminate":
    case "uninstall": {
      if (!call.bundleId || !BUNDLE_ID.test(call.bundleId)) throw new DeviceError(`${call.action} needs bundleId (e.g. com.acme.app)`);
      const out = await simctl([call.action, udid, call.bundleId], 60_000);
      return { [call.action === "launch" ? "launched" : call.action === "terminate" ? "terminated" : "uninstalled"]: call.bundleId, ...(out.trim() ? { output: out.trim() } : {}) };
    }
    case "openurl": {
      if (!call.url || !/^[a-z][a-z0-9+.-]*:/i.test(call.url)) throw new DeviceError("openurl needs url (https://… or a deep link such as myapp://…)");
      await simctl(["openurl", udid, call.url], 30_000);
      return { opened: call.url };
    }
    case "logs":
      return deviceLogs(udid, call);
    case "record": {
      const v = (call.value ?? "").trim();
      if (v === "start") return startRecording(udid);
      if (v === "stop") return { ...(await stopRecording(udid)), note: "Attach the clip where it helps (a PR, a reply); it is a file on this Mac." };
      throw new DeviceError("record needs value: start or stop");
    }
    case "set":
      if (!call.setting) throw new DeviceError("set needs setting: appearance, textSize, location, permission or push");
      return applySetting(udid, call.setting, call.value, call.bundleId);
    case "flow": {
      if (!call.path) throw new DeviceError("flow needs path: a Maestro flow (.yaml) or a folder of them, in the project");
      const r = await runFlow(udid, path.resolve(ctx.cwd, call.path), ctx.roots);
      return {
        passed: r.passed,
        flows: r.flows,
        report: r.report,
        artifacts: r.outputDir,
        ...(r.passed ? {} : { log: r.log, note: "Screenshots of each step are in artifacts. Read the failure, look at the screen (action screen), fix and run it again." }),
      };
    }
    default:
      throw new DeviceError(`Unknown action ${call.action}`);
  }
}

/** The predicate for one app's log: its process, by pid or by its executable's name. Pure. */
export function logPredicate(app: { pid?: number; executable?: string }): string | null {
  if (app.executable && /^[\w .+-]{1,100}$/.test(app.executable)) return `process == "${app.executable}"`;
  if (app.pid && Number.isInteger(app.pid)) return `processID == ${app.pid}`;
  return null;
}

async function deviceLogs(udid: string, call: DeviceCall): Promise<unknown> {
  const seconds = Math.min(Math.max(Math.round(call.seconds ?? 120), 5), 3600);
  const lines = Math.min(Math.max(Math.round(call.lines ?? 200), 10), 2000);
  let app: { pid?: number; executable?: string; bundleId?: string } = {};
  if (call.bundleId) {
    if (!BUNDLE_ID.test(call.bundleId)) throw new DeviceError("Not a bundle id");
    const info = await simctl(["appinfo", udid, call.bundleId]).catch(() => "");
    const executable = /CFBundleExecutable\s*=\s*"?([^";\n]+)"?;/.exec(info)?.[1]?.trim();
    if (!executable) throw new DeviceError(`${call.bundleId} is not installed on this device`);
    app = { executable, bundleId: call.bundleId };
  } else {
    const s = await streamFor(udid);
    const front = await listen(`${s.url}appstate`, frontApp, 1500).catch(() => null);
    if (!front?.pid) throw new DeviceError("No app is in front. Name one with bundleId.");
    app = { pid: front.pid, bundleId: front.bundleId };
  }
  const predicate = logPredicate(app);
  if (!predicate) throw new DeviceError("Could not tell which process to read");
  const out = await simctl(["spawn", udid, "log", "show", "--last", `${seconds}s`, "--style", "compact", "--predicate", predicate], 60_000);
  const all = out.split("\n").filter((l) => l.trim() && !/^Timestamp\s/.test(l));
  return { app: app.bundleId, lines: all.length, log: all.slice(-lines).join("\n") };
}
