import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import { terminalRegistry } from "@nexux/terminal/sessions";

import { projectTerminals, readLogTail, terminalInProject } from "./project-activity";

test("a terminal belongs to the project when it opened in one of its folders or sandboxes", () => {
  const folders = ["/Users/me/code/chatassist"];
  assert.ok(terminalInProject("/Users/me/code/chatassist", folders, []));
  assert.ok(terminalInProject("/Users/me/code/chatassist/src-tauri", folders, []));
  assert.ok(!terminalInProject("/Users/me/code/chatassist-old", folders, []));
  assert.ok(!terminalInProject("/Users/me", folders, []));
  assert.ok(terminalInProject("docker://abc123/opt/nexus", folders, ["abc123"]));
  assert.ok(!terminalInProject("ssh://nexus@1.2.3.4/opt/nexus", folders, ["5.6.7.8"]));
});

test("a process's output is the end of its log, as plain text", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nexux-log-"));
  const file = path.join(dir, "p.log");
  fs.writeFileSync(file, "\x1b[2mstarting\x1b[0m\nline 2\nerror: cargo: command not found\n");
  assert.equal(readLogTail(file, 2), "line 2\nerror: cargo: command not found");
  assert.equal(readLogTail(path.join(dir, "missing.log"), 5), "");
  fs.rmSync(dir, { recursive: true, force: true });
});

test("the chat sees the project's open terminals and what they printed, not others'", () => {
  const reg = terminalRegistry();
  reg.set("t-in", { id: "t-in", cwd: "/w/app", startedAt: "2026-12-02T00:00:00Z", attached: true, output: () => "$ npm run tauri dev\r\n\x1b[31merror\x1b[0m: failed\r\n" });
  reg.set("t-out", { id: "t-out", cwd: "/elsewhere", startedAt: "2026-12-02T00:00:00Z", attached: false, output: () => "secret stuff" });
  const list = projectTerminals(["/w/app"], [], { tailLines: 200 }) as { id: string; output: string }[];
  assert.deepEqual(list.map((t) => t.id), ["t-in"]);
  assert.equal(list[0]!.output, "$ npm run tauri dev\nerror: failed");
  assert.deepEqual(projectTerminals(["/w/app"], [], { terminalId: "t-out", tailLines: 10 }), { found: false, terminalId: "t-out" });
  reg.delete("t-in");
  reg.delete("t-out");
});
