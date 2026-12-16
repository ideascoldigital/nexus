import { prisma } from "@nexux/db";
import { NextRequest, NextResponse } from "next/server";
import { getConfig } from "@nexux/config";
import { AGENT_USER, execRemote, sandboxPrivateKeyPath, shq, type RemoteExecOpts } from "@nexux/sandbox";

import { matchFileNames, parseGrepHits } from "@/lib/project-files";
import { cleanSandboxPath, MAX_FILE_BYTES, parseListing, SANDBOX_ROOT } from "@/lib/sandbox-files";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ projectId: string; sandboxId: string }> };

/** Folders a search does not go into: dependencies, builds, VCS internals. */
const PRUNE = ["node_modules", ".git", ".next", "dist", "build", ".turbo", "coverage", "target", ".venv", "__pycache__"];

async function reach(projectId: string, sandboxId: string): Promise<RemoteExecOpts | NextResponse> {
  const sandbox = await prisma.sandbox.findFirst({ where: { id: sandboxId, projectId } });
  if (!sandbox) return NextResponse.json({ error: "Sandbox not found" }, { status: 404 });
  const isLocal = sandbox.provider === "local";
  if (sandbox.status !== "running" || (isLocal ? !sandbox.instanceId : !sandbox.publicIp)) {
    return NextResponse.json({ error: "The sandbox is not running" }, { status: 409 });
  }
  return isLocal
    ? { container: sandbox.instanceId!, dockerHost: sandbox.dockerHost, timeoutMs: 20_000 }
    : { host: sandbox.publicIp!, privateKeyPath: sandboxPrivateKeyPath(getConfig().dataDir), timeoutMs: 20_000 };
}

/**
 * The Files surface of a project chat (spec 39): `?path=` lists a folder in
 * the sandbox, `?file=` reads the head of a file (with its version, for a
 * save to check against), `?q=` (under `?path=`, default /opt/nexus) finds
 * files by name and lines by content.
 */
export async function GET(req: NextRequest, { params }: Params) {
  const { projectId, sandboxId } = await params;
  const sp = req.nextUrl.searchParams;
  const wantsFile = sp.has("file");
  const target = cleanSandboxPath(sp.get(wantsFile ? "file" : "path"));
  if (!target) return NextResponse.json({ error: "Not a valid path" }, { status: 400 });
  const opts = await reach(projectId, sandboxId);
  if (opts instanceof NextResponse) return opts;

  const search = sp.get("q")?.trim();
  if (search !== undefined && !wantsFile) {
    if (!search) return NextResponse.json({ names: [], matches: [] });
    if (search.length > 200 || search.includes("\0")) return NextResponse.json({ error: "That search is too long" }, { status: 400 });
    const prune = PRUNE.map((d) => `-name ${shq(d)}`).join(" -o ");
    const exclude = PRUNE.map((d) => `--exclude-dir=${shq(d)}`).join(" ");
    try {
      const [names, grep] = await Promise.all([
        execRemote(`cd ${shq(target)} && find . \\( ${prune} \\) -prune -o -type f -print 2>/dev/null | head -n 20000`, opts),
        execRemote(`cd ${shq(target)} && grep -rnIiF -Z -m 20 ${exclude} -e ${shq(search)} . 2>/dev/null | head -n 2000`, opts),
      ]);
      const files = names.stdout.split("\n").filter(Boolean).map((f) => f.replace(/^\.\//, ""));
      return NextResponse.json({ names: matchFileNames(files, search), matches: parseGrepHits(grep.stdout) });
    } catch (err) {
      return NextResponse.json({ error: err instanceof Error ? err.message : "Could not search the sandbox" }, { status: 502 });
    }
  }

  // The version line first, then the content: one round trip.
  const command = wantsFile
    ? `stat -c '%Y:%s' -- ${shq(target)} && head -c ${MAX_FILE_BYTES} -- ${shq(target)}`
    : `find ${shq(target)} -mindepth 1 -maxdepth 1 -printf '%y\\t%s\\t%f\\n' 2>/dev/null | head -n 1000`;
  try {
    const res = await execRemote(command, opts);
    if (wantsFile) {
      if (res.code !== 0) return NextResponse.json({ error: res.stderr.trim() || "Could not read the file" }, { status: 400 });
      const cut = res.stdout.indexOf("\n");
      const version = res.stdout.slice(0, cut);
      const body = res.stdout.slice(cut + 1);
      const binary = body.includes("\0");
      const size = Number(version.split(":")[1]) || 0;
      return NextResponse.json({
        path: target,
        content: binary ? null : body,
        binary,
        truncated: size > MAX_FILE_BYTES,
        version,
      });
    }
    return NextResponse.json({ path: target, entries: parseListing(res.stdout) });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Could not read the sandbox" }, { status: 502 });
  }
}

/**
 * Save a file edited in the Files surface: `{ file, content, version }`, under
 * /opt/nexus only, as the agent user (so its files stay its own). When
 * `version` no longer matches the file, nothing is written (409).
 */
export async function PUT(req: NextRequest, { params }: Params) {
  const { projectId, sandboxId } = await params;
  const body = (await req.json().catch(() => null)) as { file?: unknown; content?: unknown; version?: unknown } | null;
  if (!body || typeof body.file !== "string" || typeof body.content !== "string") {
    return NextResponse.json({ error: "file and content are required" }, { status: 400 });
  }
  const target = cleanSandboxPath(body.file);
  if (!target || !target.startsWith(`${SANDBOX_ROOT}/`)) {
    return NextResponse.json({ error: `Only files under ${SANDBOX_ROOT} can be saved from here` }, { status: 400 });
  }
  if (Buffer.byteLength(body.content) > 5 * 1024 * 1024) return NextResponse.json({ error: "That content is too big" }, { status: 400 });
  const opts = await reach(projectId, sandboxId);
  if (opts instanceof NextResponse) return opts;

  const f = shq(target);
  const expected = typeof body.version === "string" ? shq(body.version) : "''";
  const command = [
    `if [ -n ${expected} ] && [ -e ${f} ] && [ "$(stat -c '%Y:%s' -- ${f})" != ${expected} ]; then echo 'changed on disk since it was opened' >&2; exit 3; fi`,
    `mkdir -p -- "$(dirname -- ${f})"`,
    `cat > ${f}`,
    `stat -c '%Y:%s' -- ${f}`,
  ].join(" && ");
  try {
    const res = await execRemote(command, { ...opts, user: AGENT_USER, input: body.content });
    if (res.code === 3) return NextResponse.json({ error: `"${target}" changed on disk since it was opened` }, { status: 409 });
    if (res.code !== 0) return NextResponse.json({ error: res.stderr.trim().slice(-300) || "Could not save the file" }, { status: 400 });
    return NextResponse.json({ path: target, version: res.stdout.trim().split("\n").at(-1) ?? "" });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Could not save the file" }, { status: 502 });
  }
}
