-- Spec 44 phase 2: where a conversation works, and where a project's new ones do by default.
ALTER TABLE "BotConversation" ADD COLUMN "place" TEXT NOT NULL DEFAULT 'host';
ALTER TABLE "BotConversation" ADD COLUMN "dockerEndpointId" TEXT REFERENCES "DockerEndpoint" ("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "BotConversation" ADD COLUMN "sandboxId" TEXT;

ALTER TABLE "Project" ADD COLUMN "conversationPlace" TEXT NOT NULL DEFAULT 'host';
ALTER TABLE "Project" ADD COLUMN "conversationEndpointId" TEXT REFERENCES "DockerEndpoint" ("id") ON DELETE SET NULL ON UPDATE CASCADE;
