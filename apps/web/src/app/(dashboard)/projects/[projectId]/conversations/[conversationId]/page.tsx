"use client";

import { useParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { getConversation } from "@/services/conversations";
import { RealTerminal } from "@/components/terminal/real-terminal";
import { AppHeader } from "@/components/layout/app-header";
import { Skeleton } from "@/components/ui/skeleton";
import { useT } from "@/i18n/provider";

export default function ConversationPage() {
  const params = useParams<{ projectId: string; conversationId: string }>();
  const t = useT("layout");

  const { data: conversation, isLoading } = useQuery({
    queryKey: ["conversation", params.projectId, params.conversationId],
    queryFn: () => getConversation(params.projectId, params.conversationId),
  });

  if (isLoading) {
    return (
      <>
        <AppHeader title={t("pageLoading")} />
        <div className="flex-1 flex items-center justify-center">
          <Skeleton className="h-8 w-48" />
        </div>
      </>
    );
  }

  if (!conversation) {
    return (
      <>
        <AppHeader title={t("pageNotFound")} />
        <div className="flex-1 flex items-center justify-center text-sm text-muted-foreground">
          {t("conversationNotFound")}
        </div>
      </>
    );
  }

  return (
    <>
      <AppHeader
        title={
          conversation.name ||
          t("conversationTitle", { id: conversation.sessionId.slice(0, 8) })
        }
      />
      <div className="flex-1 min-h-0">
        <RealTerminal workingDirectory={conversation.project.repositories[0]?.localPath || undefined} />
      </div>
    </>
  );
}
