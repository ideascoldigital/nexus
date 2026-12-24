/**
 * A terminal tab of a project chat's panel, split into panes (right or down,
 * like any terminal app). Each pane is its own shell — its own session id, so
 * it outlives the panel like a tab does — and opens where the pane it was split
 * from is: this Mac or the sandbox. A tab that was never split has no tree of
 * its own; it is one pane made from the tab (`tabPanes`), so tabs saved before
 * panes existed come back as they were.
 *
 * Pure and client-safe; kept in the panel's memory (panel-memory.ts).
 */

export type PaneLeaf = {
  kind: "leaf";
  id: string;
  /** Its shell on the terminal server, reattached when the panel comes back. */
  session?: string;
  cwd?: string;
  /** On this Mac, not in the sandbox. */
  local?: boolean;
  /** Typed into it once it is up (a Run from the chat). Only the tab's first pane has one. */
  command?: string;
};

export type PaneSplit = {
  kind: "split";
  id: string;
  /** "horizontal": side by side. "vertical": one over the other. */
  dir: "horizontal" | "vertical";
  children: PaneNode[];
};

export type PaneNode = PaneLeaf | PaneSplit;

/** The tab's panes: its own tree once split, else one pane that is the tab itself. */
export function tabPanes(tab: {
  id: string;
  panes?: PaneNode;
  session?: string;
  cwd?: string;
  local?: boolean;
  command?: string;
}): PaneNode {
  return tab.panes ?? { kind: "leaf", id: tab.id, session: tab.session, cwd: tab.cwd, local: tab.local, command: tab.command };
}

export function paneLeaves(node: PaneNode): PaneLeaf[] {
  return node.kind === "leaf" ? [node] : node.children.flatMap(paneLeaves);
}

/**
 * `added` next to the pane `leafId`, in `dir`. Splitting a pane the same way
 * its parent already goes adds a sibling rather than nesting another level, so
 * three panes side by side share the width evenly. Null when there is no such pane.
 */
export function splitPane(node: PaneNode, leafId: string, dir: PaneSplit["dir"], added: PaneLeaf, splitId: string): PaneNode | null {
  if (node.kind === "leaf") {
    return node.id === leafId ? { kind: "split", id: splitId, dir, children: [node, added] } : null;
  }
  for (const [i, child] of node.children.entries()) {
    if (child.kind === "leaf" && child.id === leafId && node.dir === dir) {
      return { ...node, children: [...node.children.slice(0, i + 1), added, ...node.children.slice(i + 1)] };
    }
    const next = splitPane(child, leafId, dir, added, splitId);
    if (next) return { ...node, children: node.children.map((c, j) => (j === i ? next : c)) };
  }
  return null;
}

/** The tree without that pane; a split left with one child becomes that child. Null when nothing is left. */
export function removePane(node: PaneNode, leafId: string): PaneNode | null {
  if (node.kind === "leaf") return node.id === leafId ? null : node;
  const children = node.children.map((c) => removePane(c, leafId)).filter((c): c is PaneNode => c !== null);
  if (children.length === 0) return null;
  if (children.length === 1) return children[0]!;
  return { ...node, children };
}

/** A tree from the browser's storage, checked rather than trusted: anything malformed is dropped. */
export function isPaneNode(v: unknown, depth = 0): v is PaneNode {
  if (!v || typeof v !== "object" || depth > 8) return false;
  const n = v as Record<string, unknown>;
  if (typeof n.id !== "string") return false;
  if (n.kind === "leaf") return n.session === undefined || typeof n.session === "string";
  return (
    n.kind === "split" &&
    (n.dir === "horizontal" || n.dir === "vertical") &&
    Array.isArray(n.children) &&
    n.children.length >= 2 &&
    n.children.every((c) => isPaneNode(c, depth + 1))
  );
}
