-- Spec 44: a project's chat holds several conversations, each with its own
-- Claude memory and queue. Every run of a project chat belongs to one.
CREATE TABLE "BotConversation" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "botId" TEXT NOT NULL,
    "title" TEXT,
    "groupName" TEXT,
    "branch" TEXT,
    "worktreePath" TEXT,
    "port" INTEGER,
    "claudeSessionId" TEXT,
    "settledAt" DATETIME,
    "lastReadAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastActivityAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "BotConversation_botId_fkey" FOREIGN KEY ("botId") REFERENCES "Bot" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "BotConversation_botId_idx" ON "BotConversation"("botId");

ALTER TABLE "BotRun" ADD COLUMN "conversationId" TEXT REFERENCES "BotConversation" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE INDEX "BotRun_conversationId_idx" ON "BotRun"("conversationId");

-- Every existing project chat becomes one conversation: the checkout, the
-- memory it had, everything it said, and nothing left unread.
INSERT INTO "BotConversation" ("id", "botId", "title", "claudeSessionId", "createdAt", "lastActivityAt", "lastReadAt")
SELECT
    'c' || lower(hex(randomblob(12))),
    b."id",
    NULL,
    (SELECT s."claudeSessionId" FROM "BotSession" s
      WHERE s."botId" = b."id" AND s."containerName" = 'nexus-host'
      ORDER BY s."createdAt" DESC LIMIT 1),
    b."createdAt",
    COALESCE((SELECT MAX(r."createdAt") FROM "BotRun" r WHERE r."botId" = b."id"), b."createdAt"),
    COALESCE((SELECT MAX(COALESCE(r."finishedAt", r."createdAt")) FROM "BotRun" r WHERE r."botId" = b."id"), b."createdAt")
FROM "Bot" b
WHERE b."kind" = 'nexus' AND b."projectId" IS NOT NULL;

UPDATE "BotRun" SET "conversationId" = (
    SELECT c."id" FROM "BotConversation" c WHERE c."botId" = "BotRun"."botId"
)
WHERE "botId" IN (SELECT "botId" FROM "BotConversation");
