-- A bot can be deactivated without deleting it: out of the inbox, routines paused.
ALTER TABLE "Bot" ADD COLUMN "disabledAt" DATETIME;
