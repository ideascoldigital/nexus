import { spawn } from "child_process";
import path from "path";
import type { LogSink } from "./types";
import { dockerHostArgs } from "./docker-endpoint";

// Host keys are recorded next to the sandbox key, not in ~/.ssh: on a Nexus
// host the container's uid has no home directory, so the default known_hosts
// is unwritable and accept-new could never actually pin a host key.
function knownHostsFile(privateKeyPath: string): string {
  return path.join(path.dirname(privateKeyPath), "known_hosts");
}

/** How long an idle multiplexed connection is kept open for the next command. */
export const SSH_CONTROL_PERSIST_SECONDS = 120;

/**
 * Multiplexing options: the first command pays the handshake, the rest ride the
 * open channel.
 *
 * A dispatch is not one remote command, it is eight — checkout, context,
 * attachments, the run, tests, screenshots, push, PR. Each was opening its own
 * connection, and an SSH handshake is six-plus round trips: on a link with
 * 280 ms of latency that is ~3.3 s *per command*, ~26 s of a task spent
 * saying hello. Reused, every command after the first costs one round trip.
 *
 * `%C` hashes host/port/user into a fixed-length name — a socket path built
 * from the host itself can exceed the ~104-byte limit macOS puts on unix
 * sockets, and the failure mode is a connection that silently refuses to
 * multiplex.
 */
function controlArgs(privateKeyPath: string): string[] {
  const dir = path.dirname(privateKeyPath);
  return [
    "-o",
    "ControlMaster=auto",
    "-o",
    `ControlPath=${path.join(dir, "cm-%C")}`,
    "-o",
    `ControlPersist=${SSH_CONTROL_PERSIST_SECONDS}`,
  ];
}

export type RemoteResult = {
  code: number;
  stdout: string;
  stderr: string;
  /** True when OUR timeoutMs fired the SIGKILL — not a remote failure. */
  timedOut?: boolean;
};

export type RemoteExecOpts = {
  /** SSH target (cloud sandboxes). Required unless `container` is set. */
  host?: string;
  user?: string;
  privateKeyPath?: string;
  /** Docker container name — local sandboxes exec here instead of SSH. */
  container?: string;
  /**
   * The daemon `container` lives on (`ssh://…`, spec 26); null/absent is this
   * machine's. Ignored for SSH targets.
   */
  dockerHost?: string | null;
  /** Remote working directory. */
  cwd?: string;
  onLog?: LogSink;
  timeoutMs?: number;
  /**
   * Abort kills the LOCAL transport (ssh / docker exec) with SIGKILL. The
   * remote process usually dies with it (stdout closes → SIGPIPE), but
   * callers that must guarantee it should also pkill remotely.
   */
  signal?: AbortSignal;
  /** Written to the command's stdin, then closed (e.g. a file's new content). */
  input?: string;
};

// Single-quote a value for safe embedding in a remote bash -lc command.
export function shq(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

/** What `sandboxShellCommand` needs off a Sandbox row to address the machine. */
export type SandboxAddress = {
  provider: string;
  publicIp?: string | null;
  tailscaleIp?: string | null;
  /** Container name for local sandboxes. */
  instanceId?: string | null;
  /** The daemon a local sandbox's container lives on (spec 26). */
  dockerHost?: string | null;
};

/**
 * The command a human pastes into their own terminal to get a shell on a
 * sandbox, or null while there is nothing to connect to yet.
 *
 * Composed on the server because only the server knows where the install keeps
 * its keypair. Nexus authenticates with its own key (`<dataDir>/ssh/id_ed25519`,
 * authorized for both root and the agent user at bootstrap), so a bare
 * `ssh user@ip` — which is what the row used to display — cannot work from
 * outside the app: the user's own keys are not on the box, and the failure
 * reads as "Permission denied (publickey)" rather than "you left out -i".
 *
 * `IdentitiesOnly=yes` for the same reason `execRemote` passes it: an ssh-agent
 * holding several keys offers them all and exhausts the server's MaxAuthTries
 * before reaching this one.
 */
export function sandboxShellCommand(
  sandbox: SandboxAddress,
  opts: { privateKeyPath: string; user: string },
): string | null {
  if (sandbox.provider === "local") {
    // No sshd in a container — the same door `execRemote` uses.
    if (!sandbox.instanceId) return null;
    // -H goes in the pasted command too: without it the same line opens a
    // shell on the wrong machine, or reports no such container.
    const host = dockerHostArgs({ host: sandbox.dockerHost ?? null }).join(" ");
    return `docker ${host ? `${host} ` : ""}exec -it -u ${opts.user} ${sandbox.instanceId} bash -l`;
  }
  // The public address is the one that always answers. A tailnet address only
  // works from a machine on the tailnet that can also see this peer, so it is
  // the fallback rather than the default.
  const host = sandbox.publicIp || sandbox.tailscaleIp;
  if (!host) return null;
  // Double quotes around the key path: the only form that survives a paste
  // into bash, PowerShell and cmd alike, and Windows paths have spaces.
  return `ssh -i "${opts.privateKeyPath}" -o IdentitiesOnly=yes ${opts.user}@${host}`;
}

/**
 * Run a command on a sandbox — over SSH (cloud) or docker exec (local).
 *
 * The command runs through `bash -lc` so /etc/profile.d/nexus-env.sh is
 * sourced — the project's env vars (GITHUB_TOKEN, CLAUDE_CODE_OAUTH_TOKEN, …)
 * are therefore available to it. The command string is passed as a single
 * quoted argument; callers must not interpolate untrusted input into it
 * without quoting.
 */
export function execRemote(
  command: string,
  opts: RemoteExecOpts,
): Promise<RemoteResult> {
  const user = opts.user ?? "root";
  const remote = opts.cwd
    ? `cd ${shq(opts.cwd)} && ${command}`
    : command;

  let bin: string;
  let args: string[];
  if (opts.container) {
    bin = "docker";
    // argv goes straight to execve — the command needs no extra quoting here.
    args = [
      ...dockerHostArgs({ host: opts.dockerHost ?? null }),
      "exec",
      ...(opts.input !== undefined ? ["-i"] : []),
      "-u",
      user,
      opts.container,
      "bash",
      "-lc",
      remote,
    ];
  } else {
    if (!opts.host || !opts.privateKeyPath) {
      return Promise.reject(
        new Error("execRemote needs either container or host+privateKeyPath"),
      );
    }
    bin = "ssh";
    args = [
      "-i",
      opts.privateKeyPath,
      "-o",
      // Offer only the sandbox key — agent-loaded keys would exhaust the
      // server's MaxAuthTries before it ("Too many authentication failures").
      "IdentitiesOnly=yes",
      "-o",
      "StrictHostKeyChecking=accept-new",
      "-o",
      `UserKnownHostsFile=${knownHostsFile(opts.privateKeyPath)}`,
      "-o",
      "BatchMode=yes",
      "-o",
      "ConnectTimeout=15",
      ...controlArgs(opts.privateKeyPath),
      // No stdin unless there is some to send — otherwise remote CLIs wait on it.
      ...(opts.input !== undefined ? [] : ["-n"]),
      `${user}@${opts.host}`,
      `bash -lc ${shq(remote)}`,
    ];
  }

  return new Promise((resolve, reject) => {
    const child = spawn(bin, args);
    if (opts.input !== undefined) {
      child.stdin.on("error", () => {});
      child.stdin.end(opts.input);
    }
    let stdout = "";
    let stderr = "";
    let timer: NodeJS.Timeout | undefined;

    let timedOut = false;
    if (opts.timeoutMs) {
      timer = setTimeout(() => {
        timedOut = true;
        child.kill("SIGKILL");
      }, opts.timeoutMs);
    }

    const onAbort = () => child.kill("SIGKILL");
    if (opts.signal) {
      if (opts.signal.aborted) onAbort();
      else opts.signal.addEventListener("abort", onAbort, { once: true });
    }

    child.stdout.on("data", (chunk: Buffer) => {
      const text = chunk.toString();
      stdout += text;
      opts.onLog?.(text);
    });
    child.stderr.on("data", (chunk: Buffer) => {
      const text = chunk.toString();
      stderr += text;
      opts.onLog?.(text);
    });

    child.on("error", (err) => {
      if (timer) clearTimeout(timer);
      opts.signal?.removeEventListener("abort", onAbort);
      reject(err);
    });
    child.on("close", (code) => {
      if (timer) clearTimeout(timer);
      opts.signal?.removeEventListener("abort", onAbort);
      resolve({ code: code ?? -1, stdout, stderr, timedOut });
    });
  });
}

/**
 * Copy a directory off the instance (screenshots, artifacts…). Returns the
 * names of the files that landed locally. Missing remote dir → empty list.
 */
export function fetchRemoteDir(opts: {
  host?: string;
  user?: string;
  privateKeyPath?: string;
  container?: string;
  dockerHost?: string | null;
  remoteDir: string;
  localDir: string;
  timeoutMs?: number;
}): Promise<RemoteResult> {
  const user = opts.user ?? "root";
  let bin: string;
  let args: string[];
  if (opts.container) {
    bin = "docker";
    // `docker cp` streams a tar over -H, so the copy works against a remote
    // daemon without the files ever touching its disk outside the container.
    args = [
      ...dockerHostArgs({ host: opts.dockerHost ?? null }),
      "cp",
      `${opts.container}:${opts.remoteDir}/.`,
      opts.localDir,
    ];
  } else {
    if (!opts.host || !opts.privateKeyPath) {
      return Promise.reject(
        new Error("fetchRemoteDir needs either container or host+privateKeyPath"),
      );
    }
    bin = "scp";
    args = [
      "-i",
      opts.privateKeyPath,
      "-o",
      "IdentitiesOnly=yes",
      "-o",
      "StrictHostKeyChecking=accept-new",
      "-o",
      `UserKnownHostsFile=${knownHostsFile(opts.privateKeyPath)}`,
      "-o",
      "BatchMode=yes",
      "-o",
      "ConnectTimeout=15",
      // Rides the same multiplexed channel execRemote opened, so a transfer
      // between two commands costs no second handshake.
      ...controlArgs(opts.privateKeyPath),
      "-r",
      `${user}@${opts.host}:${opts.remoteDir}/.`,
      opts.localDir,
    ];
  }

  return new Promise((resolve, reject) => {
    const child = spawn(bin, args);
    let stderr = "";
    let timer: NodeJS.Timeout | undefined;
    if (opts.timeoutMs) {
      timer = setTimeout(() => child.kill("SIGKILL"), opts.timeoutMs);
    }
    child.stderr.on("data", (c: Buffer) => (stderr += c.toString()));
    child.on("error", (err) => {
      if (timer) clearTimeout(timer);
      reject(err);
    });
    child.on("close", (code) => {
      if (timer) clearTimeout(timer);
      resolve({ code: code ?? -1, stdout: "", stderr });
    });
  });
}

/**
 * Copy a local directory's contents onto the instance (attachments, seeds…).
 * Mirror of fetchRemoteDir. The remote dir must already exist (mkdir -p via
 * execRemote first) — scp/docker cp won't create parents.
 */
export function pushLocalDir(opts: {
  host?: string;
  user?: string;
  privateKeyPath?: string;
  container?: string;
  dockerHost?: string | null;
  localDir: string;
  remoteDir: string;
  timeoutMs?: number;
}): Promise<RemoteResult> {
  const user = opts.user ?? "root";
  let bin: string;
  let args: string[];
  if (opts.container) {
    bin = "docker";
    args = [
      ...dockerHostArgs({ host: opts.dockerHost ?? null }),
      "cp",
      `${opts.localDir}/.`,
      `${opts.container}:${opts.remoteDir}`,
    ];
  } else {
    if (!opts.host || !opts.privateKeyPath) {
      return Promise.reject(
        new Error("pushLocalDir needs either container or host+privateKeyPath"),
      );
    }
    bin = "scp";
    args = [
      "-i",
      opts.privateKeyPath,
      "-o",
      "IdentitiesOnly=yes",
      "-o",
      "StrictHostKeyChecking=accept-new",
      "-o",
      `UserKnownHostsFile=${knownHostsFile(opts.privateKeyPath)}`,
      "-o",
      "BatchMode=yes",
      "-o",
      "ConnectTimeout=15",
      // Rides the same multiplexed channel execRemote opened, so a transfer
      // between two commands costs no second handshake.
      ...controlArgs(opts.privateKeyPath),
      "-r",
      `${opts.localDir}/.`,
      `${user}@${opts.host}:${opts.remoteDir}`,
    ];
  }

  return new Promise((resolve, reject) => {
    const child = spawn(bin, args);
    let stderr = "";
    let timer: NodeJS.Timeout | undefined;
    if (opts.timeoutMs) {
      timer = setTimeout(() => child.kill("SIGKILL"), opts.timeoutMs);
    }
    child.stderr.on("data", (c: Buffer) => (stderr += c.toString()));
    child.on("error", (err) => {
      if (timer) clearTimeout(timer);
      reject(err);
    });
    child.on("close", (code) => {
      if (timer) clearTimeout(timer);
      resolve({ code: code ?? -1, stdout: "", stderr });
    });
  });
}

/** What a Claude Code run read and wrote, from its result event. */
export type TokenUsage = {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  /** The model that did most of the work (the one with the most output). */
  model: string | null;
};

/**
 * The tokens a run used, from Claude Code's `result` event: `usage` has the
 * totals, `modelUsage` says which model. Null when the event carries neither
 * (an older CLI, a failed start). Pure, for tests.
 */
export function tokenUsage(event: {
  usage?: Record<string, unknown> | null;
  modelUsage?: Record<string, Record<string, unknown>> | null;
} | null | undefined): TokenUsage | null {
  if (!event) return null;
  const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.round(v) : 0);
  const u = event.usage ?? null;
  const models = Object.entries(event.modelUsage ?? {});
  let input = u ? n(u.input_tokens) : 0;
  let output = u ? n(u.output_tokens) : 0;
  let cacheRead = u ? n(u.cache_read_input_tokens) : 0;
  let cacheWrite = u ? n(u.cache_creation_input_tokens) : 0;
  if (!u && models.length) {
    for (const [, m] of models) {
      input += n(m.inputTokens);
      output += n(m.outputTokens);
      cacheRead += n(m.cacheReadInputTokens);
      cacheWrite += n(m.cacheCreationInputTokens);
    }
  }
  if (!u && !models.length) return null;
  let model: string | null = null;
  let most = -1;
  for (const [name, m] of models) {
    const out = n(m.outputTokens);
    if (out > most) {
      most = out;
      model = name;
    }
  }
  return { input, output, cacheRead, cacheWrite, model };
}

export type ClaudeRunResult = {
  ok: boolean;
  result?: string;
  costUsd?: number;
  tokens?: TokenUsage | null;
  durationMs?: number;
  /** Claude Code session — pass it back as resumeSessionId for a follow-up. */
  sessionId?: string;
  error?: string;
};

export type StreamEvent = {
  type?: string;
  subtype?: string;
  is_error?: boolean;
  result?: string;
  total_cost_usd?: number;
  usage?: Record<string, unknown>;
  modelUsage?: Record<string, Record<string, unknown>>;
  duration_ms?: number;
  session_id?: string;
  /** Set on a subagent's own events: the id of the Agent tool call that started it. */
  parent_tool_use_id?: string | null;
  /** task_started / task_progress / task_notification: the Agent call the task belongs to. */
  tool_use_id?: string;
  description?: string;
  subagent_type?: string;
  is_backgrounded?: boolean;
  status?: string;
  summary?: string;
  message?: {
    content?: Array<{
      type?: string;
      text?: string;
      name?: string;
      id?: string;
      input?: Record<string, unknown>;
      /** tool_result blocks (in "user" events). */
      tool_use_id?: string;
      is_error?: boolean;
      content?: unknown;
    }>;
  };
  /** --include-partial-messages: the raw API stream event (text deltas). */
  event?: {
    type?: string;
    delta?: { type?: string; text?: string };
  };
};

/**
 * The reply as it is being written, from stream-json events: the text of the
 * assistant message in progress. Text deltas (--include-partial-messages)
 * grow it; a new message starts it over; a whole assistant message (without
 * partials) replaces it. Returns the new draft, or null when the event does
 * not change it. Pure.
 */
export function nextDraft(draft: string, event: StreamEvent): string | null {
  // A subagent's writing is its own, not the reply.
  if (event.parent_tool_use_id) return null;
  if (event.type === "stream_event") {
    const ev = event.event;
    if (ev?.type === "message_start") return draft ? "" : null;
    if (ev?.type === "content_block_delta" && ev.delta?.type === "text_delta" && ev.delta.text) return draft + ev.delta.text;
    return null;
  }
  if (event.type === "assistant") {
    const text = (event.message?.content ?? [])
      .filter((b) => b.type === "text" && b.text)
      .map((b) => b.text!)
      .join("");
    return text && text !== draft ? text : null;
  }
  return null;
}

/** The tool that starts a subagent ("Task" in older Claude Code). */
export const isAgentTool = (name: string | undefined) => name === "Agent" || name === "Task";

/** The log's name for a subagent: the start of its Agent call's id. */
const agentTag = (toolUseId: string) => `[agent ${toolUseId.replace(/^toolu_/, "").slice(0, 10)}]`;

const oneLine = (s: string, max: number) => s.replace(/\s+/g, " ").trim().slice(0, max);

function toolDetail(input: Record<string, unknown>): string {
  // The most identifying input (file path, command, pattern).
  const detail =
    (input.file_path as string) ??
    (input.command as string) ??
    (input.pattern as string) ??
    (input.path as string) ??
    (input.url as string) ?? // WebFetch, browser_navigate
    (input.query as string) ?? // WebSearch
    (input.element as string) ?? // browser_click / browser_type: the human description
    "";
  return detail ? ` ${oneLine(String(detail), 120)}` : "";
}

/**
 * Subagents in the log (pure, given the run's memory of them): each Agent call
 * is `[agent <id>] start <type> <description>`, the tools its subagent calls
 * `[agent <id>] <tool> <detail>`, and its end `[agent <id>] done|failed|stopped`.
 * A backgrounded one ends with its task_notification, not with the tool result
 * that only says it was launched.
 */
export type AgentMemory = Map<string, { background: boolean; ended: boolean }>;

export function describeAgentEvent(event: StreamEvent, agents: AgentMemory): string[] {
  const lines: string[] = [];
  const start = (id: string, type: string | undefined, description: string | undefined) => {
    if (agents.has(id)) return;
    agents.set(id, { background: false, ended: false });
    lines.push(`${agentTag(id)} start ${oneLine(type || "general-purpose", 40).replace(/ /g, "-")} ${oneLine(description || "Subagent", 120)}`);
  };
  const end = (id: string, status: string, summary?: string) => {
    const a = agents.get(id);
    if (!a || a.ended) return;
    a.ended = true;
    lines.push(`${agentTag(id)} ${status}${summary ? ` ${oneLine(summary, 160)}` : ""}`);
  };

  if (event.type === "assistant") {
    for (const block of event.message?.content ?? []) {
      if (block.type !== "tool_use") continue;
      if (event.parent_tool_use_id) {
        lines.push(`${agentTag(event.parent_tool_use_id)} ${block.name}${toolDetail(block.input ?? {})}`);
      } else if (isAgentTool(block.name) && block.id) {
        const input = block.input ?? {};
        start(block.id, input.subagent_type as string | undefined, input.description as string | undefined);
      }
    }
  } else if (event.type === "user" && !event.parent_tool_use_id) {
    for (const block of event.message?.content ?? []) {
      if (block.type !== "tool_result" || !block.tool_use_id) continue;
      const a = agents.get(block.tool_use_id);
      if (!a || a.background) continue;
      const text = typeof block.content === "string" ? block.content : JSON.stringify(block.content ?? "");
      if (/launched|running in the background/i.test(text) && !block.is_error) {
        a.background = true;
        continue;
      }
      end(block.tool_use_id, block.is_error ? "failed" : "done");
    }
  } else if (event.type === "system" && event.tool_use_id) {
    const id = event.tool_use_id;
    if (event.subtype === "task_started") {
      start(id, event.subagent_type, event.description);
      if (event.is_backgrounded) agents.get(id)!.background = true;
    } else if (event.subtype === "task_notification") {
      end(id, event.status === "completed" ? "done" : event.status === "stopped" ? "stopped" : "failed", event.summary);
    }
  }
  return lines;
}

/**
 * The page the agent's browser tool left it looking at: Playwright MCP ends
 * its results with "- Page URL: …". The last one in an event, or null. A
 * subagent's tools don't count. Pure.
 */
export function pageSeen(event: StreamEvent): string | null {
  if (event.type !== "user" || event.parent_tool_use_id) return null;
  let seen: string | null = null;
  for (const block of event.message?.content ?? []) {
    if (block.type !== "tool_result" || block.is_error) continue;
    const parts = typeof block.content === "string" ? [block.content] : Array.isArray(block.content) ? block.content : [];
    for (const part of parts) {
      const text = typeof part === "string" ? part : (part as { text?: unknown })?.text;
      if (typeof text !== "string") continue;
      for (const m of text.matchAll(/^- Page URL: (\S+)/gm)) seen = m[1];
    }
  }
  return seen;
}

/** Turns one stream-json event into a readable progress line (or nothing). */
export function describeEvent(event: StreamEvent): string | null {
  if (event.type === "system" && event.subtype === "init" && !event.parent_tool_use_id) {
    return "[claude] session started";
  }
  // A subagent's own events are told by describeAgentEvent.
  if (event.parent_tool_use_id) return null;
  if (event.type === "assistant") {
    const lines: string[] = [];
    for (const block of event.message?.content ?? []) {
      if (block.type === "text" && block.text?.trim()) {
        lines.push(block.text.trim().split("\n").slice(0, 4).join("\n"));
      } else if (block.type === "tool_use" && !isAgentTool(block.name)) {
        lines.push(`[claude] ${block.name}${toolDetail(block.input ?? {})}`);
      }
    }
    return lines.length ? lines.join("\n") : null;
  }
  if (event.type === "result") {
    return `[claude] finished (${event.subtype ?? "done"})`;
  }
  return null;
}

/**
 * Build the headless Claude Code invocation.
 *
 * bypassPermissions is what makes headless work: acceptEdits only
 * auto-approves file edits, so every Bash call (install, test, git commit)
 * gets denied and the run ends with nothing committed. It requires a
 * non-root user (Claude Code refuses to bypass as root) — hence AGENT_USER.
 * --resume continues a previous session, so a follow-up keeps the full
 * context of what the agent already did instead of starting cold.
 */
export function buildClaudeCommand(
  prompt: string,
  opts: {
    resumeSessionId?: string;
    model?: string;
    /**
     * "plan" runs Claude read-only: no edits, no mutating Bash. That is what
     * lets a planning run share a sandbox with a working run — it cannot
     * touch the working tree, so it does not need the sandbox lock.
     */
    permissionMode?: "plan";
  } = {},
): string {
  const resume = opts.resumeSessionId
    ? `--resume ${shq(opts.resumeSessionId)} `
    : "";
  const model = opts.model?.trim() ? `--model ${shq(opts.model.trim())} ` : "";
  const mode = opts.permissionMode ?? "bypassPermissions";
  return `claude ${resume}${model}-p ${shq(prompt)} --permission-mode ${mode} --output-format stream-json --verbose`;
}

/**
 * Incremental parser for the CLI's stream-json stdout. Chunks may split JSON
 * lines anywhere; non-JSON noise is passed through to the log verbatim.
 * Call `flush()` after the stream ends to process a trailing partial line;
 * `getFinal()` returns the last `result` event seen (the run outcome).
 */
export function createStreamParser(
  onLog?: LogSink,
  onDraft?: (draft: string) => void,
  /** Each page a browser tool left the agent on (see pageSeen). */
  onPage?: (url: string) => void,
): {
  handleChunk: (chunk: string) => void;
  flush: () => void;
  getFinal: () => StreamEvent | null;
} {
  let final: StreamEvent | null = null;
  let buffer = "";
  let draft = "";
  const agents: AgentMemory = new Map();

  const handleLine = (line: string) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    if (!trimmed.startsWith("{")) {
      onLog?.(trimmed + "\n"); // non-JSON noise (warnings, etc.)
      return;
    }
    let event: StreamEvent;
    try {
      event = JSON.parse(trimmed) as StreamEvent;
    } catch {
      return; // partial/garbled line — the stream is best-effort for display
    }
    if (event.type === "result") final = event;
    if (onDraft) {
      const next = nextDraft(draft, event);
      if (next !== null) onDraft((draft = next));
    }
    if (onPage) {
      const url = pageSeen(event);
      if (url) onPage(url);
    }
    const text = [describeEvent(event), ...describeAgentEvent(event, agents)].filter(Boolean).join("\n");
    if (text) onLog?.(text + "\n");
  };

  return {
    handleChunk: (chunk: string) => {
      buffer += chunk;
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) handleLine(line);
    },
    flush: () => {
      if (buffer) handleLine(buffer);
      buffer = "";
    },
    getFinal: () => final,
  };
}

/** Shape the process outcome + final result event into a ClaudeRunResult. */
export function finalizeClaudeRun(
  final: StreamEvent | null,
  res: Pick<RemoteResult, "code" | "stderr" | "timedOut">,
  opts: { timeoutMs?: number } = {},
): ClaudeRunResult {
  if (!final) {
    // Our own watchdog is the likeliest killer of a long run — name it,
    // or the user debugs a cryptic "code -1" instead of raising the cap.
    if (res.timedOut) {
      const min = opts.timeoutMs ? Math.round(opts.timeoutMs / 60_000) : null;
      return {
        ok: false,
        error: `Run killed by the ${min ? `${min}-minute ` : ""}timeout before it could finish. If the task legitimately needs longer, raise the task timeout in the project's sandbox settings and retry.`,
      };
    }
    return {
      ok: false,
      error:
        res.stderr.trim().split("\n").slice(-3).join("\n") ||
        `claude exited with code ${res.code} without a result event`,
    };
  }
  const ok = res.code === 0 && !final.is_error;
  return {
    ok,
    result: final.result,
    costUsd: final.total_cost_usd,
    tokens: tokenUsage(final),
    durationMs: final.duration_ms,
    sessionId: final.session_id,
    error: ok ? undefined : (final.result ?? "Claude reported an error"),
  };
}

/**
 * Run Claude Code headlessly in a repo checkout on the instance.
 *
 * Uses --output-format stream-json so progress is visible while it works;
 * plain `json` buffers everything until the end, which makes a long run look
 * frozen. Each event is turned into a readable log line, and the final
 * `result` event carries the outcome, cost and duration.
 *
 * Needs CLAUDE_CODE_OAUTH_TOKEN (or ANTHROPIC_API_KEY) in the instance
 * environment — provided via the project's env vars.
 */
export async function runClaudeTask(
  prompt: string,
  opts: RemoteExecOpts & {
    resumeSessionId?: string;
    model?: string;
    permissionMode?: "plan";
  },
): Promise<ClaudeRunResult> {
  const command = buildClaudeCommand(prompt, opts);
  const parser = createStreamParser(opts.onLog);

  const res = await execRemote(command, {
    ...opts,
    onLog: parser.handleChunk,
  });
  parser.flush();

  return finalizeClaudeRun(parser.getFinal(), res, {
    timeoutMs: opts.timeoutMs,
  });
}
