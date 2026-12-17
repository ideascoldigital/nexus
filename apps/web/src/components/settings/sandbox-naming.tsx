"use client";

import { Box } from "lucide-react";

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { SandboxPrefixField } from "@/components/settings/sandbox-prefix-field";
import { useT } from "@/i18n/provider";

/**
 * The word every generated sandbox name starts with. Names typed per sandbox
 * replace the whole hostname and never see this.
 */
export function SandboxNamingSection() {
  const t = useT("settings");
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Box className="h-5 w-5" />
          {t("sandboxNamingTitle")}
        </CardTitle>
        <CardDescription>
          {t.rich("sandboxNamingDescription", undefined, { code: (c) => <code>{c}</code> })}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <SandboxPrefixField
          note={
            <p className="text-xs text-muted-foreground">
              {t("sandboxNamingNote")}
            </p>
          }
        />
      </CardContent>
    </Card>
  );
}
