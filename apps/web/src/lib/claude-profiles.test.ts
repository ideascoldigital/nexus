import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import { carrySession, listClaudeProfiles, pickClaudeProfile } from "./claude-profiles";

test("the Claude Code configurations in a home are listed, ~/.claude first", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "nexux-home-"));
  fs.mkdirSync(path.join(home, ".claude", "agents"), { recursive: true });
  fs.mkdirSync(path.join(home, ".claude-personal", "skills"), { recursive: true });
  fs.writeFileSync(path.join(home, ".claude-personal", "settings.json"), "{}");
  fs.mkdirSync(path.join(home, ".claude-empty"));
  fs.writeFileSync(path.join(home, ".claude.json"), "{}");
  const list = listClaudeProfiles(home);
  assert.deepEqual(list.map((p) => p.label), ["~/.claude", "~/.claude-personal"]);
  assert.deepEqual(list[1]!.has, ["settings.json", "skills"]);

  assert.equal(pickClaudeProfile(path.join(home, ".claude-personal"), list, home), path.join(home, ".claude-personal"));
  // A choice that no longer exists falls back to ~/.claude.
  assert.equal(pickClaudeProfile("/gone/.claude-x", list, home), path.join(home, ".claude"));
  assert.equal(pickClaudeProfile(null, list, home), path.join(home, ".claude"));
  fs.rmSync(home, { recursive: true, force: true });
});

test("a chat session follows the user to another config folder", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "nexux-home-"));
  const work = path.join(home, ".claude"), personal = path.join(home, ".claude-personal");
  fs.mkdirSync(path.join(work, "projects", "-tmp-chat"), { recursive: true });
  fs.writeFileSync(path.join(work, "settings.json"), "{}");
  fs.writeFileSync(path.join(work, "projects", "-tmp-chat", "abc-123.jsonl"), "{}\n");
  fs.mkdirSync(path.join(personal, "skills"), { recursive: true });

  // Already there: resumed as is.
  assert.equal(carrySession("abc-123", work, home), "abc-123");
  // Only in the other folder: copied over, then resumed.
  assert.equal(carrySession("abc-123", personal, home), "abc-123");
  assert.ok(fs.existsSync(path.join(personal, "projects", "-tmp-chat", "abc-123.jsonl")));
  // Nowhere, none, or not an id: a new session.
  assert.equal(carrySession("gone-1", personal, home), null);
  assert.equal(carrySession(null, personal, home), null);
  assert.equal(carrySession("../x", personal, home), null);
  fs.rmSync(home, { recursive: true, force: true });
});
