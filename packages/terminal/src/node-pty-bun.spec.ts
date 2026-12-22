// Runs under Bun only (Bun.Terminal), launched by node-pty-bun.test.ts.
import { strict as assert } from "node:assert";
import { test } from "node:test";

import { spawn, type ExitEvent, type SpawnOptions } from "./node-pty-bun";

const ENV = { PATH: "/usr/bin:/bin", HOME: "/tmp" };

// Listeners go on at spawn, as terminal-server does: an exit is not replayed
// to a listener added after it.
function start(file: string, args: string[], opts: SpawnOptions = {}) {
  const term = spawn(file, args, { env: ENV, ...opts });
  let out = "";
  term.onData((d) => (out += d));
  const exit = new Promise<ExitEvent>((resolve) => term.onExit(resolve));
  const until = async (wanted: string, ms = 3000) => {
    const end = Date.now() + ms;
    while (!out.includes(wanted)) {
      if (Date.now() > end) throw new Error(`timed out waiting for ${wanted}; got ${JSON.stringify(out)}`);
      await new Promise((r) => setTimeout(r, 20));
    }
  };
  return { term, exit, until, text: () => out };
}

test("an interactive shell answers what is written to it", async () => {
  const { term, exit, until } = start("/bin/sh", [], { cwd: "/tmp" });
  term.write("echo PTY_$((40+2))\r");
  await until("PTY_42");
  term.write("exit 3\r");
  assert.deepEqual(await exit, { exitCode: 3, signal: 0 });
});

test("the size is the one given, and resize changes it", async () => {
  const { term, exit, until } = start("/bin/sh", [], { cols: 90, rows: 20 });
  term.write("stty size\r");
  await until("20 90");
  term.resize(100, 30);
  term.write("stty size; exit\r");
  await until("30 100");
  await exit;
});

test("name sets TERM, over env.TERM", async () => {
  const { exit, text } = start("/bin/sh", ["-c", "echo T=$TERM"], {
    name: "xterm-256color",
    env: { ...ENV, TERM: "dumb" },
  });
  await exit;
  assert.match(text(), /T=xterm-256color/);
});

test("pause holds the output and resume delivers it", async () => {
  const { term, exit, until, text } = start("/bin/sh", []);
  term.write("echo READY\r");
  await until("READY");
  term.pause();
  const before = text();
  term.write("echo HELD_$((1+1))\r");
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(text(), before);
  term.resume();
  await until("HELD_2");
  term.kill();
  await exit;
});

test("kill sends SIGHUP by default and reports it as node-pty does", async () => {
  const { term, exit } = start("/bin/sleep", ["30"]);
  term.kill();
  assert.deepEqual(await exit, { exitCode: 0, signal: 1 });
});

test("a disposed listener stops receiving", async () => {
  const { term, exit, text } = start("/bin/sh", ["-c", "echo one; sleep 0.3; echo two"]);
  let seen = "";
  const sub = term.onData((d) => {
    seen += d;
    if (seen.includes("one")) sub.dispose();
  });
  await exit;
  assert.match(text(), /two/);
  assert.doesNotMatch(seen, /two/);
});
