"use client";

import { useEffect, useRef, type ReactNode } from "react";

/**
 * The bots view's frame, sized to what the user can actually see.
 *
 * A phone's keyboard does not shrink `100vh`/`svh`: on iOS it slides over the
 * page and scrolls the whole layout up to reach the field, so the chat's
 * header leaves the screen and the composer floats over half a conversation.
 * The visual viewport is the part left above the keyboard; pinning the frame
 * to its height and offset keeps the header at the top and the composer right
 * on the keyboard. Desktops never change it, so they never notice.
 */
export function ViewportFrame({ className, children }: { className: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const vv = window.visualViewport;
    const el = ref.current;
    if (!vv || !el) return;
    const fit = () => {
      el.style.height = `${vv.height}px`;
      el.style.transform = vv.offsetTop ? `translateY(${vv.offsetTop}px)` : "";
    };
    fit();
    vv.addEventListener("resize", fit);
    vv.addEventListener("scroll", fit);
    return () => {
      vv.removeEventListener("resize", fit);
      vv.removeEventListener("scroll", fit);
    };
  }, []);

  return (
    <div ref={ref} className={className}>
      {children}
    </div>
  );
}
