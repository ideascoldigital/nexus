import assert from "node:assert/strict";
import { test } from "node:test";

import { isPaneNode, paneLeaves, removePane, splitPane, tabPanes, type PaneLeaf } from "./panel-panes";

const leaf = (id: string): PaneLeaf => ({ kind: "leaf", id, session: `s-${id}`, cwd: "/repo", local: true });

test("a tab never split is one pane, made of the tab itself", () => {
  const tab = { id: "t1", session: "abc", cwd: "/repo", local: true, command: "pnpm dev" };
  assert.deepEqual(tabPanes(tab), { kind: "leaf", id: "t1", session: "abc", cwd: "/repo", local: true, command: "pnpm dev" });
});

test("splitting keeps the first pane, and the same direction adds a sibling instead of nesting", () => {
  const one = splitPane(leaf("a"), "a", "horizontal", leaf("b"), "s1")!;
  assert.deepEqual(one, { kind: "split", id: "s1", dir: "horizontal", children: [leaf("a"), leaf("b")] });
  const three = splitPane(one, "a", "horizontal", leaf("c"), "s2")!;
  assert.deepEqual(paneLeaves(three).map((l) => l.id), ["a", "c", "b"]);
  assert.equal(three.kind === "split" && three.children.length, 3);
  // The other way nests a split where the pane was.
  const down = splitPane(three, "b", "vertical", leaf("d"), "s3")!;
  assert.equal(down.kind === "split" && down.children[2]!.kind, "split");
  assert.deepEqual(paneLeaves(down).map((l) => l.id), ["a", "c", "b", "d"]);
  assert.equal(splitPane(down, "nope", "vertical", leaf("e"), "s4"), null);
});

test("closing a pane collapses what is left, and the last one leaves nothing", () => {
  const tree = splitPane(splitPane(leaf("a"), "a", "horizontal", leaf("b"), "s1")!, "b", "vertical", leaf("c"), "s2")!;
  const noC = removePane(tree, "c")!;
  assert.deepEqual(noC, { kind: "split", id: "s1", dir: "horizontal", children: [leaf("a"), leaf("b")] });
  assert.deepEqual(removePane(noC, "a"), leaf("b"));
  assert.equal(removePane(leaf("b"), "b"), null);
});

test("a stored tree is checked, not trusted", () => {
  const tree = splitPane(leaf("a"), "a", "vertical", leaf("b"), "s1");
  assert.equal(isPaneNode(tree), true);
  assert.equal(isPaneNode({ kind: "split", id: "s", dir: "diagonal", children: [leaf("a"), leaf("b")] }), false);
  assert.equal(isPaneNode({ kind: "split", id: "s", dir: "vertical", children: [leaf("a")] }), false);
  assert.equal(isPaneNode({ kind: "leaf", id: 3 }), false);
  assert.equal(isPaneNode("leaf"), false);
});
