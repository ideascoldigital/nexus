// Testing an app on a phone (spec 45, phase 2): what `nexux_device` adds to
// trying it by hand — a clip of what happened (`simctl io recordVideo`), the
// device set the way a test needs it (appearance, text size, location,
// permissions, a push), and Maestro flows the project keeps in its repo,
// run on the device with a pass or fail per flow.

import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

import { getConfig } from "@nexux/config";

const execFileP = promisify(execFile);

export class DeviceTestError extends Error {}

const runDir = () => path.join(getConfig().dataDir, "run");
export const recordingsDir = () => path.join(runDir(), "device-recordings");

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

async function simctl(args: string[], timeoutMs = 30_000): Promise<string> {
  try {
    const { stdout } = await execFileP("xcrun", ["simctl", ...args], { timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024 });
    return stdout;
  } catch (err) {
    const e = err as { stderr?: string; message: string };
    throw new DeviceTestError((e.stderr || e.message).trim().split("\n").slice(-3).join(" "));
  }
}

// ── Recording ──────────────────────────────────────────────────────────────

type Recording = { udid: string; pid: number; file: string; startedAt: string };

const registryPath = () => path.join(runDir(), "device-recordings.json");

function readRecordings(): Recording[] {
  try {
    const list = JSON.parse(fs.readFileSync(registryPath(), "utf8")) as Recording[];
    return Array.isArray(list) ? list.filter((r) => alive(r.pid)) : [];
  } catch {
    return [];
  }
}

function writeRecordings(list: Recording[]) {
  fs.mkdirSync(runDir(), { recursive: true });
  fs.writeFileSync(registryPath(), JSON.stringify(list, null, 2));
}

/** The devices recording now. Kept on disk: a recording outlives a restart of Nexus. */
export function recordingNow(udid: string): Recording | null {
  return readRecordings().find((r) => r.udid === udid) ?? null;
}

export function startRecording(udid: string): { recording: string; startedAt: string } {
  const running = recordingNow(udid);
  if (running) return { recording: running.file, startedAt: running.startedAt };
  fs.mkdirSync(recordingsDir(), { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const file = path.join(recordingsDir(), `${udid.slice(0, 8)}-${stamp}.mp4`);
  // Its own process group, so stopping it reaches simctl, however xcrun runs it.
  const child = spawn("xcrun", ["simctl", "io", udid, "recordVideo", "--codec=h264", "--force", file], { detached: true, stdio: "ignore" });
  child.unref();
  if (!child.pid) throw new DeviceTestError("Could not start recording");
  const rec: Recording = { udid, pid: child.pid, file, startedAt: new Date().toISOString() };
  writeRecordings([...readRecordings(), rec]);
  return { recording: file, startedAt: rec.startedAt };
}

/** Stop it the way simctl expects (SIGINT, which writes the file out), and wait for the file. */
export async function stopRecording(udid: string): Promise<{ file: string; seconds: number; bytes: number }> {
  const rec = recordingNow(udid);
  if (!rec) throw new DeviceTestError("This device is not recording.");
  try {
    process.kill(-rec.pid, "SIGINT");
  } catch {
    try {
      process.kill(rec.pid, "SIGINT");
    } catch {
      // Already gone.
    }
  }
  const deadline = Date.now() + 20_000;
  while (alive(rec.pid) && Date.now() < deadline) await new Promise((r) => setTimeout(r, 200));
  writeRecordings(readRecordings().filter((r) => r.pid !== rec.pid));
  const bytes = fs.existsSync(rec.file) ? fs.statSync(rec.file).size : 0;
  if (!bytes) throw new DeviceTestError("The recording came out empty.");
  return { file: rec.file, seconds: Math.round((Date.now() - new Date(rec.startedAt).getTime()) / 1000), bytes };
}

// ── Settings ───────────────────────────────────────────────────────────────

export const SETTINGS = ["appearance", "textSize", "location", "permission", "push"] as const;
export type Setting = (typeof SETTINGS)[number];

export const TEXT_SIZES = [
  "extra-small",
  "small",
  "medium",
  "large",
  "extra-large",
  "extra-extra-large",
  "extra-extra-extra-large",
  "accessibility-medium",
  "accessibility-large",
  "accessibility-extra-large",
  "accessibility-extra-extra-large",
  "accessibility-extra-extra-extra-large",
] as const;

export const PRIVACY_SERVICES = [
  "all",
  "calendar",
  "contacts-limited",
  "contacts",
  "location",
  "location-always",
  "photos-add",
  "photos",
  "media-library",
  "microphone",
  "motion",
  "reminders",
  "siri",
] as const;

const BUNDLE_ID = /^[A-Za-z0-9.-]{1,255}$/;

/**
 * The simctl arguments for one setting, checked: nothing the chat writes
 * reaches simctl unless it is one of the values simctl knows. A push's payload
 * is written to a file first; its path comes back as `payload`. Pure.
 */
export function settingArgs(
  udid: string,
  setting: string,
  value: string | undefined,
  bundleId: string | undefined,
): { args: string[]; payload?: string } {
  const v = (value ?? "").trim();
  switch (setting) {
    case "appearance":
      if (v !== "light" && v !== "dark") throw new DeviceTestError("appearance is light or dark");
      return { args: ["ui", udid, "appearance", v] };
    case "textSize":
      if (!(TEXT_SIZES as readonly string[]).includes(v)) throw new DeviceTestError(`textSize is one of: ${TEXT_SIZES.join(", ")}`);
      return { args: ["ui", udid, "content_size", v] };
    case "location": {
      if (v === "clear") return { args: ["location", udid, "clear"] };
      const m = /^(-?\d{1,2}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)$/.exec(v);
      if (!m || Math.abs(Number(m[1])) > 90 || Math.abs(Number(m[2])) > 180) throw new DeviceTestError('location is "latitude,longitude" (e.g. 4.711,-74.072) or clear');
      return { args: ["location", udid, "set", `${Number(m[1])},${Number(m[2])}`] };
    }
    case "permission": {
      const [verb, service] = v.split(/\s+/);
      if (!["grant", "revoke", "reset"].includes(verb ?? "")) throw new DeviceTestError('permission is "grant|revoke|reset <service>", e.g. "grant photos"');
      if (!(PRIVACY_SERVICES as readonly string[]).includes(service ?? "")) throw new DeviceTestError(`The service is one of: ${PRIVACY_SERVICES.join(", ")}`);
      if (!bundleId || !BUNDLE_ID.test(bundleId)) throw new DeviceTestError("permission needs bundleId");
      return { args: ["privacy", udid, verb!, service!, bundleId] };
    }
    case "push": {
      if (!bundleId || !BUNDLE_ID.test(bundleId)) throw new DeviceTestError("push needs bundleId");
      let payload: unknown;
      try {
        payload = JSON.parse(v);
      } catch {
        throw new DeviceTestError('push needs value: the notification as JSON, e.g. {"aps":{"alert":"Hola"}}');
      }
      if (!payload || typeof payload !== "object" || !("aps" in payload)) throw new DeviceTestError('A push payload has an "aps" key');
      return { args: ["push", udid, bundleId], payload: JSON.stringify(payload) };
    }
    default:
      throw new DeviceTestError(`setting is one of: ${SETTINGS.join(", ")}`);
  }
}

export async function applySetting(udid: string, setting: string, value: string | undefined, bundleId: string | undefined): Promise<{ set: string; value: string }> {
  const { args, payload } = settingArgs(udid, setting, value, bundleId);
  if (payload !== undefined) {
    const file = path.join(os.tmpdir(), `nexux-push-${process.pid}-${Date.now()}.json`);
    fs.writeFileSync(file, payload);
    try {
      await simctl([...args, file]);
    } finally {
      fs.rmSync(file, { force: true });
    }
  } else {
    await simctl(args);
  }
  return { set: setting, value: (value ?? "").trim() };
}

// ── Maestro flows ──────────────────────────────────────────────────────────

export type FlowCase = { name: string; passed: boolean; seconds: number | null; failure?: string };

const unescapeXml = (s: string) =>
  s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#10;/g, "\n").replace(/&amp;/g, "&");

/** Maestro's JUnit report as one row per flow. Pure. */
export function parseJunit(xml: string): FlowCase[] {
  const out: FlowCase[] = [];
  const re = /<testcase\b([^>]*?)(?:\/>|>([\s\S]*?)<\/testcase>)/g;
  for (const m of xml.matchAll(re)) {
    const attrs = m[1] ?? "";
    const body = m[2] ?? "";
    const attr = (k: string) => new RegExp(`\\b${k}="([^"]*)"`).exec(attrs)?.[1];
    const failed = /<(failure|error)\b/.exec(body);
    const message = failed ? (/<(?:failure|error)\b[^>]*\bmessage="([^"]*)"/.exec(body)?.[1] ?? /<(?:failure|error)\b[^>]*>([\s\S]*?)<\//.exec(body)?.[1] ?? "") : "";
    const time = attr("time");
    out.push({
      name: unescapeXml(attr("name") ?? attr("id") ?? "flow"),
      passed: !failed,
      seconds: time !== undefined && Number.isFinite(Number(time)) ? Number(time) : null,
      ...(failed ? { failure: unescapeXml(message).trim().slice(0, 600) } : {}),
    });
  }
  return out;
}

/** A flow (or a folder of them) must be one of the project's own files. Pure. */
export function flowAllowed(file: string, roots: string[]): boolean {
  const resolved = path.resolve(file);
  return roots.map((r) => path.resolve(r)).some((root) => resolved === root || resolved.startsWith(root + path.sep));
}

/** The user's login shell, so maestro (in ~/.maestro/bin), Java and node are on PATH as in their terminal. */
export function loginShell(): string {
  const shell = process.env.SHELL;
  return shell && fs.existsSync(shell) ? shell : "/bin/zsh";
}

const MAESTRO_INSTALL = 'curl -fsSL "https://get.maestro.mobile.dev" | bash';

export async function maestroInstalled(): Promise<boolean> {
  try {
    await execFileP(loginShell(), ["-l", "-c", "command -v maestro"], { timeout: 15_000 });
    return true;
  } catch {
    return fs.existsSync(path.join(os.homedir(), ".maestro", "bin", "maestro"));
  }
}

export async function runFlow(
  udid: string,
  flow: string,
  roots: string[],
): Promise<{ passed: boolean; flows: FlowCase[]; outputDir: string; report: string; log: string }> {
  if (!flowAllowed(flow, roots)) throw new DeviceTestError("A flow must be a file or folder inside the project (e.g. .maestro/login.yaml).");
  if (!fs.existsSync(flow)) throw new DeviceTestError(`No flow at ${flow}`);
  if (!(await maestroInstalled())) throw new DeviceTestError(`Maestro is not installed. It installs with: ${MAESTRO_INSTALL} (needs Java 17+). Ask the user before installing it.`);
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const outputDir = path.join(runDir(), "device-flows", `${udid.slice(0, 8)}-${stamp}`);
  fs.mkdirSync(outputDir, { recursive: true });
  const report = path.join(outputDir, "report.xml");
  // Arguments go in as $1…$4, never spliced into the script.
  const script = 'PATH="$HOME/.maestro/bin:$PATH" exec maestro --device "$1" test "$2" --format junit --output "$3" --test-output-dir "$4"';
  let log = "";
  try {
    const r = await execFileP(loginShell(), ["-l", "-c", script, "maestro", udid, path.resolve(flow), report, outputDir], {
      cwd: fs.statSync(flow).isDirectory() ? flow : path.dirname(flow),
      timeout: 15 * 60_000,
      maxBuffer: 32 * 1024 * 1024,
    });
    log = `${r.stdout}\n${r.stderr}`;
  } catch (err) {
    // A failing flow exits non-zero: the report says which.
    const e = err as { stdout?: string; stderr?: string; message: string; killed?: boolean };
    log = `${e.stdout ?? ""}\n${e.stderr ?? e.message}`;
    if (e.killed) log += "\nStopped after 15 minutes.";
  }
  const flows = fs.existsSync(report) ? parseJunit(fs.readFileSync(report, "utf8")) : [];
  const tail = log.replace(/\x1b\[[0-9;]*m/g, "").trim().split("\n").slice(-40).join("\n");
  if (!flows.length) throw new DeviceTestError(`Maestro did not produce a report. Its output:\n${tail}`);
  return { passed: flows.every((f) => f.passed), flows, outputDir, report, log: tail };
}
