-- What each run read and wrote, for the menu-bar panel's usage section.
ALTER TABLE "BotRun" ADD COLUMN "inputTokens" INTEGER;
ALTER TABLE "BotRun" ADD COLUMN "outputTokens" INTEGER;
ALTER TABLE "BotRun" ADD COLUMN "cacheReadTokens" INTEGER;
ALTER TABLE "BotRun" ADD COLUMN "cacheWriteTokens" INTEGER;
ALTER TABLE "BotRun" ADD COLUMN "model" TEXT;
