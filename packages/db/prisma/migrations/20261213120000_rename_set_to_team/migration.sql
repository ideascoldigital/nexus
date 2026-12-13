-- "set" became "team" (spec 43, D-125). A rename, not a rebuild: the rows stay,
-- so a team installed before this keeps its bots, its skills and its counters.
--
-- RENAME TO also rewrites the REFERENCES clause in Bot, which is why the FK
-- survives; the indexes keep their old names, so they are dropped and remade.
ALTER TABLE "BotSet" RENAME TO "BotTeam";
DROP INDEX IF EXISTS "BotSet_workspaceId_idx";
CREATE INDEX "BotTeam_workspaceId_idx" ON "BotTeam"("workspaceId");

ALTER TABLE "Bot" RENAME COLUMN "setId" TO "teamId";
DROP INDEX IF EXISTS "Bot_setId_idx";
CREATE INDEX "Bot_teamId_idx" ON "Bot"("teamId");

-- budgetKey()'s scope travelled in the key itself, so today's counters move too.
UPDATE "BudgetUsage" SET "key" = 'team:' || substr("key", 5) WHERE "key" LIKE 'set:%';
