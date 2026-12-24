"use client";

// A panel's draggable edge. It lives *inside* the panel it resizes — an
// overflowing handle would be clipped by a scrolling body beside it — and the
// panel must establish a containing block (`relative`), or the handle lands on
// whichever ancestor is positioned.

import { useRef, useState, type PointerEvent as ReactPointerEvent } from "react";

import { useT } from "@/i18n/provider";
import { cn } from "@/lib/utils";

export function ResizeHandle({
  side,
  label,
  onResize,
  onReset,
  className,
}: {
  /** Which edge of the panel this sits on. */
  side: "left" | "right";
  label: string;
  /** The pointer's x, in CSS pixels from the left of the window. */
  onResize: (clientX: number) => void;
  /** Double-click: back to the default width. */
  onReset: () => void;
  className?: string;
}) {
  const t = useT("layout");
  const dragging = useRef(false);
  // How far the pointer was from the handle's middle when it grabbed it: the
  // edge follows the pointer by that much, so a grab off-centre does not make
  // the panel jump (and, from there, creep away under the pointer).
  const grab = useRef(0);
  const [active, setActive] = useState(false);
  // A drag that lost its pointer-up (released outside the window, a context
  // menu, a focus change) must not leave the panel following the mouse around.
  const stop = () => {
    if (!dragging.current) return;
    dragging.current = false;
    setActive(false);
  };
  const end = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragging.current) return;
    stop();
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
  };
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      title={t("resizeHint")}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        const box = e.currentTarget.getBoundingClientRect();
        grab.current = e.clientX - (box.left + box.width / 2);
        dragging.current = true;
        setActive(true);
        e.currentTarget.setPointerCapture(e.pointerId);
        e.preventDefault();
      }}
      onPointerMove={(e) => {
        if (!dragging.current) return;
        // Moving with no button down means the release was missed.
        if (e.buttons === 0) return end(e);
        onResize(e.clientX - grab.current);
      }}
      onPointerUp={end}
      onPointerCancel={end}
      onLostPointerCapture={stop}
      onDoubleClick={onReset}
      className={cn(
        "group absolute inset-y-0 z-30 flex w-2.5 cursor-col-resize touch-none items-center justify-center",
        side === "left" ? "left-0" : "right-0",
        className,
      )}
    >
      <span
        className={cn(
          "h-10 w-1 rounded-full transition-colors",
          active ? "bg-foreground/60" : "bg-foreground/25 group-hover:bg-foreground/60",
        )}
      />
    </div>
  );
}
