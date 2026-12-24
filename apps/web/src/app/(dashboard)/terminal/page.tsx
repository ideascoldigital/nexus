"use client";

import { RealTerminal } from "@/components/terminal/real-terminal";
import { AppHeader } from "@/components/layout/app-header";
import { useT } from "@/i18n/provider";

export default function TerminalPage() {
  const t = useT("layout");
  return (
    <div className="flex flex-col flex-1 min-h-0">
      <AppHeader title={t("pageTerminal")} />

      <div className="flex-1 min-h-0 p-4">
        <div className="mx-auto h-full w-full max-w-page rounded-lg overflow-hidden border shadow-sm">
          <RealTerminal />
        </div>
      </div>
    </div>
  );
}
