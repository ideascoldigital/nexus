"use client";

// A terminal tab of the project panel, as panes: split right or down from the
// bar that shows on hover, like any terminal app. The shells themselves are
// RealTerminals mounted once by the panel and moved into each pane's slot, so
// splitting or closing a neighbour never restarts one.

import { Group, Panel, Separator } from "react-resizable-panels";
import { Columns2, Plus, Rows2, Trash2 } from "lucide-react";

import { useT } from "@/i18n/provider";
import type { PaneLeaf, PaneNode } from "@/lib/panel-panes";
import { cn } from "@/lib/utils";

type Props = {
  node: PaneNode;
  /** The pane typing goes to; only marked when there is more than one. */
  activePane: string;
  split: boolean;
  onActivate: (paneId: string) => void;
  onSplit: (pane: PaneLeaf, dir: "horizontal" | "vertical") => void;
  onNewTerminal: (pane: PaneLeaf) => void;
  onClose: (pane: PaneLeaf) => void;
  /** Where the pane's shell goes, or what to show instead when it cannot open yet. */
  slot: (pane: PaneLeaf) => React.ReactNode;
};

export function TerminalPanes(props: Props) {
  const { node } = props;
  if (node.kind === "leaf") return <Pane {...props} pane={node} />;
  return (
    <Group orientation={node.dir} className={cn("flex h-full w-full", node.dir === "horizontal" ? "flex-row" : "flex-col")}>
      {node.children.map((child, i) => (
        <PaneSlot key={child.id} first={i === 0} dir={node.dir}>
          <TerminalPanes {...props} node={child} />
        </PaneSlot>
      ))}
    </Group>
  );
}

function PaneSlot({ first, dir, children }: { first: boolean; dir: "horizontal" | "vertical"; children: React.ReactNode }) {
  return (
    <>
      {!first && (
        <Separator
          className={cn(
            "shrink-0 bg-border transition-colors hover:bg-primary/50",
            dir === "horizontal" ? "w-px" : "h-px",
          )}
        />
      )}
      <Panel minSize="10%" className="min-h-0 min-w-0">
        {children}
      </Panel>
    </>
  );
}

const ACTIONS = [
  { key: "right", label: "paneSplitRight", icon: Columns2 },
  { key: "down", label: "paneSplitDown", icon: Rows2 },
  { key: "new", label: "paneNewTerminal", icon: Plus },
  { key: "close", label: "paneCloseTerminal", icon: Trash2 },
] as const;

function Pane({ pane, activePane, split, onActivate, onSplit, onNewTerminal, onClose, slot }: Props & { pane: PaneLeaf }) {
  const t = useT("botPanel");
  const act = (key: (typeof ACTIONS)[number]["key"]) => {
    if (key === "right") onSplit(pane, "horizontal");
    else if (key === "down") onSplit(pane, "vertical");
    else if (key === "new") onNewTerminal(pane);
    else onClose(pane);
  };
  return (
    <div
      onMouseDown={() => onActivate(pane.id)}
      className={cn(
        "group/pane relative h-full w-full overflow-hidden bg-[#040609]",
        split && "ring-1 ring-inset",
        split && (pane.id === activePane ? "ring-primary/40" : "ring-transparent"),
      )}
    >
      {slot(pane)}
      <div className="absolute top-1.5 right-2 z-10 flex items-center rounded-lg border border-border/70 bg-background/85 p-0.5 opacity-0 shadow-sm backdrop-blur transition-opacity group-hover/pane:opacity-100 focus-within:opacity-100">
        {ACTIONS.map((a, i) => (
          <span key={a.key} className="flex items-center">
            {i > 0 && <span className="mx-0.5 h-3.5 w-px bg-border" />}
            <button
              type="button"
              onMouseDown={(e) => e.stopPropagation()}
              onClick={() => act(a.key)}
              title={t(a.label)}
              aria-label={t(a.label)}
              className={cn(
                "flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground",
                a.key === "close" && "hover:bg-destructive/15 hover:text-destructive",
              )}
            >
              <a.icon className="h-3.5 w-3.5" />
            </button>
          </span>
        ))}
      </div>
    </div>
  );
}
