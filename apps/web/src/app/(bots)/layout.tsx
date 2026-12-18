import type { ReactNode } from "react";

import { ViewportFrame } from "@/components/bots/viewport-frame";

// The simple view: bots and nothing else. Deliberately outside the dashboard's
// AppShell — no workspace sidebar, header, status bar or command palette.
export default function BotsLayout({ children }: { children: ReactNode }) {
  return (
    // Fixed to the visible part of the screen, so a phone's keyboard pushes the
    // composer up instead of scrolling the chat's header away.
    <ViewportFrame className="bots-ui fixed inset-x-0 top-0 flex h-dvh w-full flex-col overflow-hidden bg-background text-foreground">
      {children}
    </ViewportFrame>
  );
}
