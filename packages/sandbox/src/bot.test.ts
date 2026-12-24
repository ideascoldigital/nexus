import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

import {
  BOT_CONTAINER_LABEL,
  BOT_CLAUDE_DIR,
  BOT_MCP_CONFIG,
  BOT_MCP_LOGIN_SCRIPT,
  BOT_MCP_REGISTER_SCRIPT,
  BOT_NOVNC_PORT,
  botImageTag,
  botRunArgs,
  botComputerFingerprint,
  BOT_CONFIG_LABEL,
  botVncUrl,
  buildBotClaudeCommand,
  dockerRun,
  ensureBotImage,
  parsePublishedPort,
  runBotPrompt,
  renderBotDockerfile,
  renderBotEntrypoint,
  renderBotNewTabPage,
  BOT_NEW_TAB_SHORTCUTS,
  renderBotThemePolicy,
  BOT_THEME_POLICY,
  renderBotChromePolicy,
  BOT_NEW_TAB_PAGE,
  BOT_CHROME_POLICY,
  renderBotMcpConfig,
  renderBotMcpLoginScript,
  renderBotMcpRegisterScript,
  renderBotPanelConfig,
  renderBotScreenPage,
  renderBotSystemPrompt,
  readMcpState,
  botContainerPrefix,
  strayBotComputers,
} from "./bot";

test("the image tag follows the recipe, so a changed Dockerfile rebuilds", () => {
  const a = botImageTag("FROM debian\n");
  assert.match(a, /^nexux-bot:[0-9a-f]{12}$/);
  assert.equal(botImageTag("FROM debian\n"), a);
  assert.notEqual(botImageTag("FROM debian:bookworm\n"), a);
  assert.equal(botImageTag(), botImageTag(renderBotDockerfile()));
});

test("the Dockerfile embeds its files and runs as the non-root bot user", () => {
  const df = renderBotDockerfile();
  // bypassPermissions is refused as root — the image must end on a user.
  assert.match(df, /\nUSER bot\n/);
  // Debian's chromium is a real .deb on arm64; Ubuntu's is a snap.
  assert.match(df, /^FROM debian:bookworm-slim/);
  assert.match(df, /\bchromium\b/);
  assert.match(df, /@anthropic-ai\/claude-code/);
  assert.match(df, /@playwright\/mcp/);
  // Built from stdin: no COPY, everything inline.
  assert.doesNotMatch(df, /^\s*COPY /m);
  const embedded = [...df.matchAll(/echo ([A-Za-z0-9+/=]+) \| base64 -d > (\S+)/g)];
  const byPath = Object.fromEntries(
    embedded.map((m) => [m[2], Buffer.from(m[1], "base64").toString("utf8")]),
  );
  assert.equal(byPath["/usr/local/bin/nexux-bot-entrypoint"], renderBotEntrypoint());
  assert.equal(byPath[BOT_MCP_CONFIG], renderBotMcpConfig());
  assert.equal(byPath[BOT_NEW_TAB_PAGE], renderBotNewTabPage());
  assert.equal(byPath[BOT_CHROME_POLICY], renderBotChromePolicy());
});

test("the browser wears the bot's colour, in a policy file of its own", () => {
  assert.deepEqual(JSON.parse(renderBotThemePolicy("#EC4899")!), { BrowserThemeColor: "#ec4899" });
  for (const bad of [null, undefined, "", "pink", "#fff", "#ec4899; rm -rf /", "oklch(0.7 0.1 300)"]) {
    assert.equal(renderBotThemePolicy(bad), null);
  }
  // Same folder as the image's policy, but not the same file: the image's stays put.
  assert.equal(BOT_THEME_POLICY.slice(0, BOT_THEME_POLICY.lastIndexOf("/")), BOT_CHROME_POLICY.slice(0, BOT_CHROME_POLICY.lastIndexOf("/")));
  assert.notEqual(BOT_THEME_POLICY, BOT_CHROME_POLICY);
});

test("new tabs open the quiet local page, and so does the first one", () => {
  assert.deepEqual(JSON.parse(renderBotChromePolicy()), {
    NewTabPageLocation: `file://${BOT_NEW_TAB_PAGE}`,
    HomepageLocation: `file://${BOT_NEW_TAB_PAGE}`,
    BrowserSignin: 0,
    PromotionalTabsEnabled: false,
  });
  assert.match(renderBotEntrypoint(), /--start-maximized chrome:\/\/newtab\/ /);
  const page = renderBotNewTabPage();
  // Nothing loads from the network but the shortcuts' icons; links are only links.
  for (const m of page.matchAll(/(?:src|action)="(https?:[^"]+)"/g)) {
    assert.match(m[1], /^https:\/\/(www\.google\.com\/s2\/favicons\?|ssl\.gstatic\.com\/images\/branding\/product\/|duckduckgo\.com\/$)/);
  }
  assert.match(page, /<form action="https:\/\/duckduckgo\.com\/" method="get"/);
  for (const s of BOT_NEW_TAB_SHORTCUTS) assert.ok(page.includes(`href="${s.url}"`), s.name);
  assert.equal(BOT_NEW_TAB_SHORTCUTS[0].name, "DuckDuckGo");
  assert.match(page, /prefers-color-scheme: dark/);
  // The Nexus mark: five agents around the core.
  assert.equal(page.match(/<circle /g)?.length, 6);
});

test("the entrypoint is valid bash", () => {
  execFileSync("bash", ["-n"], { input: renderBotEntrypoint() });
});

test("the MCP config attaches Playwright to the visible Chromium over CDP", () => {
  const cfg = JSON.parse(renderBotMcpConfig());
  assert.deepEqual(cfg.mcpServers.browser.args, [
    "--cdp-endpoint",
    "http://127.0.0.1:9222",
  ]);
});

test("docker run keeps the computer, labelled, loopback-only, and keeps secrets out of argv", () => {
  const args = botRunArgs({
    name: "nexux-bot-abc",
    image: "nexux-bot:123",
    envKeys: ["CLAUDE_CODE_OAUTH_TOKEN", "VNC_PASSWORD"],
    memoryMb: 4096,
  });
  // Stopped when idle, not deleted: it wakes as itself.
  assert.ok(!args.includes("--rm"));
  assert.ok(args.includes("--init"));
  assert.equal(args[args.indexOf("-p") + 1], `127.0.0.1::${BOT_NOVNC_PORT}`);
  assert.equal(args[args.indexOf("--label") + 1], BOT_CONTAINER_LABEL);
  assert.equal(args[args.indexOf("--memory") + 1], "4096m");
  // `-e KEY` with no value: docker reads it from the client env.
  assert.deepEqual(
    args.filter((_, i) => args[i - 1] === "-e"),
    ["CLAUDE_CODE_OAUTH_TOKEN", "VNC_PASSWORD"],
  );
  assert.ok(!args.some((a) => /^(CLAUDE_CODE_OAUTH_TOKEN|VNC_PASSWORD)=/.test(a)));
  assert.equal(args.at(-1), "nexux-bot:123");
  // No volume: nothing outlives the container.
  assert.ok(!args.includes("-v"));
});

test("no memory flag when Docker will not say how much it has", () => {
  const args = botRunArgs({ name: "n", image: "i", envKeys: [], memoryMb: null });
  assert.ok(!args.includes("--memory"));
});

test("parsePublishedPort reads docker port output", () => {
  assert.equal(parsePublishedPort("127.0.0.1:49153\n"), 49153);
  assert.equal(parsePublishedPort("0.0.0.0:1234\n[::]:1234\n"), 1234);
  assert.equal(parsePublishedPort(""), null);
});

test("the Claude command resumes, picks the model, and wires the browser MCP", () => {
  const cmd = buildBotClaudeCommand("busca 'vuelos'", {
    systemPrompt: "You are X",
    resumeSessionId: "s-1",
    model: "sonnet",
  });
  assert.match(cmd, /^claude --resume 's-1' --model 'sonnet' -p /);
  assert.ok(cmd.includes(`'busca '\\''vuelos'\\'''`));
  assert.ok(cmd.includes(`--mcp-config ${BOT_MCP_CONFIG}`));
  assert.ok(cmd.includes("--append-system-prompt 'You are X'"));
  assert.ok(cmd.endsWith("--permission-mode bypassPermissions --output-format stream-json --verbose --include-partial-messages"));
  // A sign-in registers servers in the computer's own Claude config (spec 37);
  // a run must load exactly the two files it was given, never those.
  assert.ok(cmd.includes("--strict-mcp-config"));

  const fresh = buildBotClaudeCommand("hi", { systemPrompt: "s" });
  assert.match(fresh, /^claude -p 'hi'/);
  assert.match(fresh, /--mcp-config \/etc\/nexux-bot\/mcp\.json --strict-mcp-config --permission-mode/);
  // The bot's own servers ride in a second config file.
  const withOwn = buildBotClaudeCommand("hi", { systemPrompt: "s", userMcp: true });
  // Room for a cold `npx -y` download, but only when the bot has servers of its own.
  assert.match(withOwn, /^MCP_TIMEOUT=180000 claude -p/);
  assert.doesNotMatch(fresh, /MCP_TIMEOUT/);
  assert.match(withOwn, /--mcp-config \/etc\/nexux-bot\/mcp\.json \/home\/bot\/\.nexux-mcp\.json --strict-mcp-config --permission-mode/);
});

test("the system prompt carries the job, the computer rules and the input marker", () => {
  const p = renderBotSystemPrompt({
    name: "QA Bot",
    role: "test the signup flow",
    instructions: "Always use staging.",
    needsInputMarker: "NEEDS_INPUT:",
  });
  assert.match(p, /"QA Bot", an AI teammate whose job is: test the signup flow/);
  assert.match(p, /`browser` MCP tools/);
  assert.match(p, /reset whenever it goes to sleep/);
  assert.match(p, /"NEEDS_INPUT:"/);
  assert.match(p, /# Standing instructions\n\nAlways use staging\./);
  // Emails are drafted as blocks the user sends from a card — never sent unasked.
  assert.match(p, /Never send an email on your own/);
  const example = p.match(/```mail\n(.*)\n```/)![1]!;
  assert.equal(JSON.parse(example).body.split("\n").length, 6); // real line breaks once parsed

  const bare = renderBotSystemPrompt({ name: "B", needsInputMarker: "Q:" });
  assert.doesNotMatch(bare, /Standing instructions/);
  assert.doesNotMatch(bare, /# Your tools/);
  const tooled = renderBotSystemPrompt({ name: "B", needsInputMarker: "Q:", mcpServers: ["context7", "crm"] });
  assert.match(tooled, /# Your tools\n\nBesides the browser, the user connected these MCP servers for you: `context7`, `crm`/);
  assert.doesNotMatch(bare, /whose job is/);
});

test("apps it can ask for are listed with the connect block, never the connection string", () => {
  const p = renderBotSystemPrompt({
    name: "B",
    needsInputMarker: "Q:",
    connectable: [{ id: "mongodb", name: "MongoDB", tagline: "Query your database" }],
  });
  assert.match(p, /# Connecting apps/);
  assert.match(p, /- `mongodb` — MongoDB: Query your database/);
  const example = p.match(/```connect-app\n(.*)\n```/)![1]!;
  assert.equal(JSON.parse(example).app, "mongodb");
  assert.match(p, /don't ask for the connection string, token or password in the chat/);
  assert.doesNotMatch(renderBotSystemPrompt({ name: "B", needsInputMarker: "Q:" }), /# Connecting apps/);
});

test("Drive in the prompt: its tools, read everything, create new, never edit what exists", () => {
  const p = renderBotSystemPrompt({ name: "B", needsInputMarker: "Q:", drive: ["me@x.com"] });
  assert.match(p, /# Google Drive\n\nThe user connected Google Drive for you: `me@x.com`/);
  assert.match(p, /`drive_read`/);
  assert.match(p, /cannot edit, move or delete files that already exist/);
  assert.doesNotMatch(renderBotSystemPrompt({ name: "B", needsInputMarker: "Q:" }), /# Google Drive/);
});

test("the screen URL is loopback and starts view-only", () => {
  const url = new URL(botVncUrl(49153, "p&w"));
  assert.equal(url.host, "127.0.0.1:49153");
  assert.equal(url.pathname, "/nexux-screen.html");
  assert.equal(url.searchParams.get("password"), "p&w");
  assert.equal(url.searchParams.get("view_only"), "1");
  assert.equal(new URL(botVncUrl(1, "x", { viewOnly: false })).searchParams.get("view_only"), "0");
});

test("the full noVNC URL autoconnects, scales and is interactive", () => {
  const url = new URL(botVncUrl(49153, "p&w", { full: true }));
  assert.equal(url.pathname, "/vnc.html");
  assert.equal(url.searchParams.get("autoconnect"), "1");
  assert.equal(url.searchParams.get("resize"), "scale");
  assert.equal(url.searchParams.get("view_only"), "0");
});

test("the image ships the screen page, a real desktop and the Playwright MCP bin", () => {
  const dockerfile = renderBotDockerfile();
  assert.match(dockerfile, /\/usr\/share\/novnc\/nexux-screen\.html/);
  assert.match(dockerfile, /xfwm4 xfce4-panel xfce4-terminal thunar/);
  assert.match(dockerfile, /\/usr\/local\/lib\/nexux-bot\/cookies\.js/);
  const entry = renderBotEntrypoint();
  assert.match(entry, /xfce4-panel >/);
  assert.match(entry, /nexux-chrome\.desktop[\s\S]*nexux-terminal\.desktop[\s\S]*nexux-files\.desktop/);
  assert.match(entry, /--test-type --password-store=basic/);
  // The panel XML is well formed enough to carry its plugins in order.
  const panel = renderBotPanelConfig();
  assert.match(panel, /plugin-2" type="string" value="launcher"[\s\S]*plugin-5" type="string" value="tasklist"[\s\S]*plugin-7" type="string" value="clock"/);
  assert.equal(JSON.parse(renderBotMcpConfig()).mcpServers.browser.command, "playwright-mcp");
});

test("the screen page bridges the clipboard and maps ⌘ to Ctrl", () => {
  const page = renderBotScreenPage();
  assert.match(page, /clipboardPasteFrom/); // ⌘V / dashboard paste → remote clipboard
  assert.match(page, /ClipboardItem/); // remote copy → this machine's clipboard
  assert.match(page, /type: "nexux-clipboard"/); // reported to the dashboard
  assert.match(page, /e\.data\.type === "nexux-paste"/);
  assert.match(page, /e\.key === "Meta"/); // ⌘ never reaches Linux as Super
  assert.doesNotMatch(page, /\$\{/); // no unrendered template holes
});

test("the bot's computer can reach the user's machine as host.docker.internal", () => {
  const argv = botRunArgs({ name: "n", image: "i", envKeys: [] });
  assert.ok(argv.includes("--add-host=host.docker.internal:host-gateway"));
  const sys = renderBotSystemPrompt({ name: "B", needsInputMarker: "Q:", hostAppUrl: "http://host.docker.internal:3100" });
  assert.match(sys, /Nexus, the app you belong to, runs there at http:\/\/host\.docker\.internal:3100/);
  assert.match(sys, /anywhere earlier in the conversation/);
  assert.match(sys, /cannot see files on their disk/);
});

test("the bot is told how to show images: outbox references, not reading them itself", () => {
  const sys = renderBotSystemPrompt({ name: "B", needsInputMarker: "Q:" });
  assert.match(sys, /# Showing the user images and files/);
  assert.match(sys, /does NOT show it to them/);
  assert.match(sys, /!\[short caption\]\(outbox:\/\/name\.png\)/);
});

test("the computer mounts the shared workspace and a persistent profile", () => {
  const argv = botRunArgs({
    name: "n",
    image: "i",
    envKeys: [],
    mounts: [
      { host: "/Users/x/.nexux/workspace", container: "/workspace" },
      { host: "/Users/x/.nexux/bot-profiles/b1", container: "/home/bot/.chrome" },
    ],
  });
  const vs = argv.flatMap((a, i) => (a === "-v" ? [argv[i + 1]] : []));
  assert.deepEqual(vs, ["/Users/x/.nexux/workspace:/workspace", "/Users/x/.nexux/bot-profiles/b1:/home/bot/.chrome"]);
  assert.match(renderBotEntrypoint(), /rm -f "\$HOME\/\.chrome\/SingletonLock"/);
  assert.match(renderBotDockerfile(), /chown bot:bot \/workspace \/home\/bot\/\.chrome/);
  const sys = renderBotSystemPrompt({ name: "B", needsInputMarker: "Q:", workspaceFolder: "gastos" });
  assert.match(sys, /\/workspace\/gastos\/, where you start/);
  assert.match(sys, /shared with your teammates' computers/);
});

test("a prompt makes its working directory before cd'ing into it", async () => {
  // The bot's folder under /workspace is created host-side before the mount on
  // this machine, but a named volume on another daemon has no host side — and
  // `execRemote` starts with `cd`, so the run died on "No such file or
  // directory" before Claude saw the prompt.
  const dir = mkdtempSync(path.join(tmpdir(), "nexux-fake-docker-"));
  const log = path.join(dir, "calls.log");
  writeFileSync(path.join(dir, "docker"), `#!/bin/sh\nprintf '%s\\n' "$*" >> ${JSON.stringify(log)}\nexit 0\n`, {
    mode: 0o755,
  });
  const realPath = process.env.PATH;
  process.env.PATH = `${dir}:${realPath}`;
  try {
    // The fake docker streams nothing back, so the run itself cannot succeed;
    // the calls it made are the point.
    await runBotPrompt("hi", {
      container: "nexux-bot-x",
      systemPrompt: "s",
      cwd: "/workspace/gmail-ayudante",
    }).catch(() => undefined);
  } finally {
    process.env.PATH = realPath;
  }
  const calls = readFileSync(log, "utf8").trim().split("\n");
  assert.equal(calls[0], "exec -u bot nexux-bot-x mkdir -p /workspace/gmail-ayudante");
  assert.ok(
    calls.slice(1).some((c) => c.includes("cd '/workspace/gmail-ayudante'")),
    `no run cd'd into the folder: ${calls.join(" | ")}`,
  );
});

test("with Gmail connected, the bot is told to use the gmail tools and when it may send", () => {
  const base = { name: "Isa", needsInputMarker: "NEEDS_INPUT:" };
  const without = renderBotSystemPrompt(base);
  assert.doesNotMatch(without, /# Gmail/);
  assert.match(without, /Never send an email on your own/);
  const withGmail = renderBotSystemPrompt({ ...base, gmail: ["me@example.com"] });
  assert.match(withGmail, /# Gmail/);
  assert.match(withGmail, /`me@example\.com`/);
  assert.match(withGmail, /gmail_send` sends at once/);
  assert.match(withGmail, /Nexus sends it from their Gmail itself/);
  assert.doesNotMatch(withGmail, /send it from Gmail in your browser/);
});

test("with Calendar connected, the bot is told to use the calendar tools, check the slot, and never invite on its own", () => {
  const base = { name: "Isa", needsInputMarker: "NEEDS_INPUT:", timezone: "America/Bogota" };
  assert.doesNotMatch(renderBotSystemPrompt(base), /# Google Calendar/);
  const withCal = renderBotSystemPrompt({ ...base, calendar: ["me@example.com"] });
  assert.match(withCal, /# Google Calendar/);
  assert.match(withCal, /`me@example\.com`/);
  assert.match(withCal, /America\/Bogota/);
  assert.match(withCal, /calendar_freebusy/);
  assert.match(withCal, /`notify: true`.*only when the user asked for invitations/);
  assert.match(withCal, /Never add guests the user did not name/);
});

/** A `docker` on PATH that records its argv and answers from a script. */
function fakeDocker(behaviour: string): { dir: string; calls: () => string[] } {
  const dir = mkdtempSync(path.join(tmpdir(), "nexux-fake-docker-"));
  const log = path.join(dir, "calls.log");
  writeFileSync(
    path.join(dir, "docker"),
    `#!/bin/sh\nprintf '%s\\n' "$*" >> ${JSON.stringify(log)}\n${behaviour}\n`,
    { mode: 0o755 },
  );
  return {
    dir,
    calls: () => {
      try {
        return readFileSync(log, "utf8").trim().split("\n").filter(Boolean);
      } catch {
        return [];
      }
    },
  };
}

async function withFakeDocker<T>(behaviour: string, fn: (calls: () => string[]) => Promise<T>): Promise<T> {
  const fake = fakeDocker(behaviour);
  const realPath = process.env.PATH;
  process.env.PATH = `${fake.dir}:${realPath}`;
  try {
    return await fn(fake.calls);
  } finally {
    process.env.PATH = realPath;
  }
}

test("docker exiting before it reads stdin is an exit code, not a crash", async () => {
  // ensureBotImage pipes the Dockerfile in on stdin, so a docker that fails
  // fast — or our own SIGKILL on timeout — leaves nobody reading it. A payload
  // past the pipe buffer makes the EPIPE certain instead of a race, which is
  // how it reached CI: an uncaughtException in these very tests, not a
  // rejected promise.
  const r = await withFakeDocker("exit 125", () =>
    dockerRun(null, ["build", "-f", "-", "."], { stdin: "x".repeat(1_000_000) }),
  );
  assert.equal(r.code, 125);
});

test("the image is built with --load, and a build that never lands is caught", async () => {
  // A docker-container buildx builder keeps the result in the build cache and
  // still exits 0. Without --load the bot would then start, find no image and
  // have docker fall back to Docker Hub — a 401 on a name never published.
  const calls = await withFakeDocker(
    'case "$*" in *"image inspect"*) exit 1 ;; *build*) exit 0 ;; esac\nexit 0',
    async (getCalls) => {
      await assert.rejects(
        () => ensureBotImage(),
        /not in this daemon's image store/,
        "a build whose image is missing afterwards must not be reported as success",
      );
      return getCalls();
    },
  );
  const build = calls.find((c) => c.startsWith("build "));
  assert.ok(build, `no build was attempted: ${calls.join(" | ")}`);
  assert.match(build, /(^| )--load( |$)/);
  // It asks twice: once before building, once to confirm the image landed.
  assert.equal(calls.filter((c) => c.includes("image inspect")).length, 2);
});

test("an older docker that does not know --load still builds", async () => {
  const calls = await withFakeDocker(
    'case "$*" in\n  *"image inspect"*) if [ -f "$0.built" ]; then exit 0; else exit 1; fi ;;\n'
      + '  *--load*) echo "unknown flag: --load" >&2; exit 125 ;;\n'
      + '  *build*) touch "$0.built"; exit 0 ;;\nesac\nexit 0',
    async (getCalls) => {
      // The retry drops the flag rather than refusing to build.
      await ensureBotImage();
      return getCalls();
    },
  );
  const builds = calls.filter((c) => c.startsWith("build "));
  assert.equal(builds.length, 2, `expected a retry, got: ${builds.join(" | ")}`);
  assert.match(builds[0], /--load/);
  assert.doesNotMatch(builds[1], /--load/);
});

test("readMcpState reads the Status line of `claude mcp get`", () => {
  assert.deepEqual(readMcpState("my-api:\n  Scope: User config\n  Status: \u2714 Connected\n"), {
    state: "connected",
    detail: "Connected",
  });
  assert.equal(readMcpState("x:\n  Status: ! Needs authentication\n").state, "needs-auth");
  assert.equal(readMcpState("x:\n  Status: \u2717 Failed to connect\n").state, "failed");
  // No status at all (the server is not registered, the CLI errored): not a verdict.
  assert.deepEqual(readMcpState('No MCP server named "x".'), { state: "unknown", detail: null });
});

test("the sign-in scripts take the server on stdin and run on the bot's desktop", () => {
  const register = renderBotMcpRegisterScript();
  // The definition may carry an API key in its headers: stdin, never argv.
  assert.ok(register.includes('readFileSync(0, "utf8")'));
  assert.ok(register.includes(".claude.json"));
  // A null definition drops the registration again.
  assert.ok(register.includes("delete config.mcpServers[name]"));
  assert.ok(register.includes("mode: 0o600"));

  const login = renderBotMcpLoginScript();
  assert.ok(login.includes('claude mcp login "$name"'));
  // It must not close the moment it finishes: the user reads the outcome.
  assert.ok(login.includes("read -r"));
});

test("the image keeps Claude's folder, so an MCP sign-in outlives the computer", () => {
  const df = renderBotDockerfile();
  assert.ok(df.includes(BOT_CLAUDE_DIR));
  // Owned by the bot user, like its browser profile: both are mounted from the host.
  assert.match(df, new RegExp(`chown bot:bot .*${BOT_CLAUDE_DIR.replace(/\//g, "\\/")}`));
  assert.ok(df.includes(BOT_MCP_REGISTER_SCRIPT));
  assert.ok(df.includes(BOT_MCP_LOGIN_SCRIPT));
  // `claude mcp login` opens the consent page with xdg-open.
  assert.ok(df.includes("xdg-utils"));
});

test("the system prompt teaches the restart block and where MCP sign-ins come from", () => {
  const p = renderBotSystemPrompt({
    name: "Ops",
    needsInputMarker: "NEEDS_INPUT:",
    mcpServers: ["my-api"],
  });
  assert.ok(p.includes("```restart"));
  // Restarting is not the way to pick up a tool the user just added.
  assert.match(p, /loaded fresh on every message/);
  assert.match(p, /Sign in/);
  assert.ok(p.includes(BOT_CLAUDE_DIR));
});

test("a computer carries its fingerprint, and the fingerprint follows image, token and mounts", () => {
  const mounts = [{ host: "/h/ws", container: "/workspace" }];
  const fp = botComputerFingerprint({ image: "nexux-bot:1", token: "t", mounts });
  const args = botRunArgs({ name: "n", image: "i", envKeys: [], config: fp });
  assert.ok(args.includes(`${BOT_CONFIG_LABEL}=${fp}`));
  assert.match(fp, /^[0-9a-f]{16}$/);
  assert.equal(fp, botComputerFingerprint({ image: "nexux-bot:1", token: "t", mounts }));
  assert.notEqual(fp, botComputerFingerprint({ image: "nexux-bot:2", token: "t", mounts }));
  assert.notEqual(fp, botComputerFingerprint({ image: "nexux-bot:1", token: "u", mounts }));
  assert.notEqual(fp, botComputerFingerprint({ image: "nexux-bot:1", token: "t", mounts: [] }));
  assert.equal(fp, botComputerFingerprint({ image: "nexux-bot:1", token: "t", mounts, timezone: "UTC" }));
  assert.notEqual(fp, botComputerFingerprint({ image: "nexux-bot:1", token: "t", mounts, timezone: "America/Bogota" }));
});

test("a woken computer starts clean: old markers and X lock go, and a closed browser stays closed", () => {
  const entry = renderBotEntrypoint();
  assert.match(
    entry,
    /rm -f \/tmp\/nexux-bot-ready \/tmp\/nexux-bot-failed \/tmp\/nexux-bot-stopping \/tmp\/nexux-profile-taken \/tmp\/\.X99-lock/,
  );
  assert.match(entry, /while \[ ! -f \/tmp\/nexux-bot-stopping \]; do/);
});

test("a bot's reasoning effort rides along as --effort, only a known level", () => {
  assert.match(buildBotClaudeCommand("hi", { systemPrompt: "s", effort: "high" }), / --effort high -p /);
  assert.doesNotMatch(buildBotClaudeCommand("hi", { systemPrompt: "s", effort: "x; rm" }), /--effort/);
  assert.doesNotMatch(buildBotClaudeCommand("hi", { systemPrompt: "s" }), /--effort/);
});

test("Google Sheets: a section when connected; without it, Drive points to connecting it", () => {
  const base = { name: "Isa", instructions: "", drive: ["me@x.com"] } as Parameters<typeof renderBotSystemPrompt>[0];
  const without = renderBotSystemPrompt(base);
  assert.match(without, /connect `google-sheets`/);
  assert.doesNotMatch(without, /# Google Sheets/);
  const withSheets = renderBotSystemPrompt({ ...base, sheets: ["me@x.com"] });
  assert.match(withSheets, /# Google Sheets/);
  assert.match(withSheets, /sheets_append/);
  assert.doesNotMatch(withSheets, /connect `google-sheets`/);
});

test("a bot with a channel is told to put each message in a card, and never to send one itself", () => {
  const sys = renderBotSystemPrompt({
    name: "Mateo",
    needsInputMarker: "NEEDS_INPUT:",
    channel: {
      id: "whatsapp-web",
      label: "WhatsApp Web",
      brief: "Your channel is WhatsApp Web (id whatsapp-web). It goes out as the user.",
      cadence: "Un toque por prospecto al día, máximo 4.",
    },
  });
  assert.match(sys, /# Messages on your channel/);
  assert.match(sys, /Never send one yourself/);
  assert.match(sys, /```touch/);
  assert.match(sys, /"channel": "whatsapp-web"/);
  assert.match(sys, /Un toque por prospecto al día/);
  assert.match(sys, /Never repeat what they have already seen/);
});

test("a bot with no channel is told nothing about one", () => {
  const sys = renderBotSystemPrompt({ name: "Solo", needsInputMarker: "NEEDS_INPUT:" });
  assert.doesNotMatch(sys, /# Messages on your channel/);
  assert.doesNotMatch(sys, /```touch/);
});

test("the browser profile is never opened over another computer's lock", () => {
  const entry = renderBotEntrypoint();
  // Cleared once at boot, where a foreign lock is one a previous computer left…
  assert.match(entry, /\nclear_profile_locks\n\(/);
  // …and in the relaunch loop only after checking whose it is: another
  // computer's lock stops the loop instead of being removed.
  assert.match(
    entry,
    /owner=\$\(profile_owner\)\n    if \[ -n "\$owner" \] && \[ "\$owner" != "\$SELF" \]; then\n.*\n      break\n    fi\n.*\n    clear_profile_locks\n    chromium /,
  );
  // A Chromium stuck on someone else's profile is named, not waited out.
  assert.match(entry, /\$i" -gt 20 \] && \[ -n "\$owner" \] && \[ "\$owner" != "\$SELF" \]/);
  assert.match(entry, /Browser profile in use by another computer \(\$owner\)/);
  assert.match(entry, /\|\| \[ -f \/tmp\/nexux-bot-failed \] \|\| echo "Chromium did not expose DevTools"/);

  // profile_owner reads Chromium's "<hostname>-<pid>" lock as the hostname.
  const fn = entry.slice(entry.indexOf("profile_owner() {"), entry.indexOf("clear_profile_locks() {"));
  const home = mkdtempSync(path.join(tmpdir(), "nexux-profile-"));
  mkdirSync(path.join(home, ".chrome"));
  const owner = () =>
    execFileSync("bash", ["-c", `${fn}\nprofile_owner`], { env: { HOME: home, PATH: process.env.PATH ?? "" } })
      .toString()
      .trim();
  assert.equal(owner(), "");
  symlinkSync("nexux-bot-mbcqgkns-bb43de-61", path.join(home, ".chrome", "SingletonLock"));
  assert.equal(owner(), "nexux-bot-mbcqgkns-bb43de");
});

test("a bot's other running computers are found by name, whatever the database says", () => {
  assert.equal(botContainerPrefix("cmxpcy9m1000movs4mbcqgkns"), "nexux-bot-mbcqgkns-");
  const running = ["nexux-bot-mbcqgkns-bb43de", "nexux-bot-mbcqgkns-3b9e40", "nexux-bot-4tqp046or-aa0000", "postgres"];
  assert.deepEqual(strayBotComputers(running, "cmxpcy9m1000movs4mbcqgkns", "nexux-bot-mbcqgkns-bb43de"), [
    "nexux-bot-mbcqgkns-3b9e40",
  ]);
  assert.deepEqual(strayBotComputers(running, "cmxpcy9m1000movs4mbcqgkns"), ["nexux-bot-mbcqgkns-bb43de", "nexux-bot-mbcqgkns-3b9e40"]);
});
