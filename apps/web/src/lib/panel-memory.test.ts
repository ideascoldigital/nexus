import assert from "node:assert/strict";
import { test } from "node:test";

import { newSessionId, readPanelMemory, writePanelMemory } from "./panel-memory";

function memStorage(): Storage {
  const m = new Map<string, string>();
  return {
    get length() {
      return m.size;
    },
    clear: () => m.clear(),
    getItem: (k) => m.get(k) ?? null,
    key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => void m.delete(k),
    setItem: (k, v) => void m.set(k, v),
  };
}

test("a project's panel comes back as it was left, tabs and terminal sessions included", () => {
  const s = memStorage();
  assert.equal(readPanelMemory("p1", s), null);
  writePanelMemory("p1", { open: true }, s);
  const tab = { id: "terminal-1", kind: "terminal", n: 1, local: true, cwd: "/repo", session: "abcdef0123456789" };
  writePanelMemory("p1", { tabs: [tab], active: "terminal-1" }, s);
  assert.deepEqual(readPanelMemory("p1", s), { open: true, expanded: false, tabs: [tab], active: "terminal-1" });
  // Each project keeps its own.
  assert.equal(readPanelMemory("p2", s), null);
});

test("a broken or stale store gives a clean panel, not a crash", () => {
  const s = memStorage();
  s.setItem("nexux:project-panels", "{not json");
  assert.equal(readPanelMemory("p1", s), null);
  s.setItem("nexux:project-panels", JSON.stringify({ p1: { open: true, tabs: [{ id: 1 }, { id: "t", kind: "files", n: 1 }], active: "gone" } }));
  assert.deepEqual(readPanelMemory("p1", s), { open: true, expanded: false, tabs: [{ id: "t", kind: "files", n: 1 }], active: "t" });
  assert.equal(readPanelMemory("p1", null), null);
});

test("only the most recent projects are kept", () => {
  const s = memStorage();
  for (let i = 0; i < 35; i++) writePanelMemory(`p${i}`, { open: true }, s, 1000 + i);
  assert.equal(readPanelMemory("p0", s), null);
  assert.ok(readPanelMemory("p34", s));
});

test("session ids are the shape the terminal server accepts", () => {
  const id = newSessionId();
  assert.match(id, /^[A-Za-z0-9_-]{8,64}$/);
  assert.notEqual(id, newSessionId());
});

test("a split terminal comes back with its panes, and a broken tree as one terminal", () => {
  const s = memStorage();
  const panes = {
    kind: "split" as const,
    id: "split-1",
    dir: "horizontal" as const,
    children: [
      { kind: "leaf" as const, id: "terminal-1", session: "aaaa0000aaaa0000", cwd: "/repo", local: true },
      { kind: "leaf" as const, id: "pane-2", session: "bbbb0000bbbb0000", cwd: "/repo", local: true },
    ],
  };
  const tab = { id: "terminal-1", kind: "terminal", n: 1, local: true, cwd: "/repo", session: "aaaa0000aaaa0000", panes, activePane: "pane-2" };
  writePanelMemory("p1", { tabs: [tab], active: "terminal-1" }, s);
  assert.deepEqual(readPanelMemory("p1", s)?.tabs, [tab]);
  writePanelMemory("p1", { tabs: [{ ...tab, panes: { kind: "split", id: "x", dir: "sideways", children: [] } as never }] }, s);
  const back = readPanelMemory("p1", s)?.tabs[0];
  assert.equal(back?.panes, undefined);
  assert.equal(back?.session, "aaaa0000aaaa0000");
});
