/**
 * Google Calendar's tools (spec 36), one implementation for both callers: a
 * bot's computer (relayed through /api/bots/:id/calendar) and the Nexus chat
 * (its nexux_calendar_* tools). Validates the call, picks the account the
 * caller may use, and logs every change with who made it.
 */

import { prisma } from "@nexux/db";
import { z } from "zod";

import { hostTimezone } from "@/lib/bot-routine-store";
import { addressOf } from "@/lib/gmail";
import { EventInputError, isInstant, type EventInput } from "@/lib/google-calendar";
import { GoogleApiError, googleAccountsFor, type GoogleAccount } from "@/services/google";
import {
  createEvent,
  deleteEvent,
  freeBusy,
  getEvent,
  listCalendars,
  listEvents,
  updateEvent,
} from "@/services/google-calendar";
import type { ToolOutcome } from "@/services/gmail-tools";

const instant = z
  .string()
  .max(40)
  .refine(isInstant, "must be a date and time with an offset, like 2026-11-24T00:00:00-05:00");
const id = z.string().min(1).max(1024);
const account = z.string().max(320).optional();
const calendarId = z.string().max(1024).optional();
const event = {
  summary: z.string().max(500).optional(),
  start: z.string().max(40).optional(),
  end: z.string().max(40).optional(),
  timeZone: z.string().max(64).optional(),
  description: z.string().max(8000).optional(),
  location: z.string().max(500).optional(),
  attendees: z.string().max(4000).optional(),
  meet: z.boolean().optional(),
};

export const calendarCallSchema = z.discriminatedUnion("tool", [
  z.object({ tool: z.literal("accounts") }),
  z.object({ tool: z.literal("calendars"), account }),
  z.object({
    tool: z.literal("events"),
    account,
    calendarId,
    timeMin: instant,
    timeMax: instant,
    query: z.string().max(200).optional(),
    max: z.number().int().min(1).max(100).optional(),
  }),
  z.object({ tool: z.literal("get_event"), account, calendarId, eventId: id }),
  z.object({
    tool: z.literal("freebusy"),
    account,
    timeMin: instant,
    timeMax: instant,
    calendars: z.array(z.string().min(1).max(320)).max(20).optional(),
  }),
  z.object({ tool: z.literal("create_event"), account, calendarId, notify: z.boolean().optional(), ...event }),
  z.object({ tool: z.literal("update_event"), account, calendarId, eventId: id, notify: z.boolean().optional(), ...event }),
  z.object({ tool: z.literal("delete_event"), account, calendarId, eventId: id, notify: z.boolean().optional() }),
]);

export type CalendarCall = z.infer<typeof calendarCallSchema>;

/** The account a call is for: the one named, or the only one this caller may use. */
function pick(accounts: GoogleAccount[], wanted: string | undefined): GoogleAccount | string {
  if (!accounts.length) {
    return "No Google Calendar is connected for you. Ask the user to connect it (Connect Apps → Google Calendar).";
  }
  if (wanted?.trim()) {
    const a = accounts.find((x) => x.email === addressOf(wanted));
    return a ?? `You can't use ${wanted}. Your calendars' accounts: ${accounts.map((x) => x.email).join(", ")}.`;
  }
  if (accounts.length === 1) return accounts[0]!;
  return `Say which account (account: …). Yours: ${accounts.map((x) => x.email).join(", ")}.`;
}

export async function runCalendarTool(botId: string, call: CalendarCall): Promise<ToolOutcome> {
  const accounts = await googleAccountsFor(botId, "calendar");
  if (call.tool === "accounts") return { ok: true, result: accounts.map((a) => a.email) };
  const picked = pick(accounts, call.account);
  if (typeof picked === "string") return { ok: false, error: picked, status: 403 };
  const accountId = picked.id;
  const tz = hostTimezone();

  try {
    switch (call.tool) {
      case "calendars":
        return { ok: true, result: await listCalendars(accountId) };
      case "events":
        return { ok: true, result: await listEvents(accountId, call) };
      case "get_event":
        return { ok: true, result: await getEvent(accountId, call.calendarId, call.eventId) };
      case "freebusy":
        return { ok: true, result: await freeBusy(accountId, { ...call, timeZone: tz }) };
      case "create_event": {
        const created = await createEvent(accountId, { calendarId: call.calendarId, event: eventOf(call), notify: call.notify, defaultTimeZone: tz });
        await logChange(botId, `created "${created.summary}"`, picked.email, call.notify);
        return { ok: true, result: created };
      }
      case "update_event": {
        const updated = await updateEvent(accountId, {
          calendarId: call.calendarId,
          eventId: call.eventId,
          event: eventOf(call),
          notify: call.notify,
          defaultTimeZone: tz,
        });
        await logChange(botId, `updated "${updated.summary}"`, picked.email, call.notify);
        return { ok: true, result: updated };
      }
      case "delete_event":
        await deleteEvent(accountId, call);
        await logChange(botId, `deleted event ${call.eventId}`, picked.email, call.notify);
        return { ok: true, result: { message: `Deleted from ${picked.email}'s calendar.` } };
    }
  } catch (err) {
    if (err instanceof EventInputError) return { ok: false, error: `calendar: ${err.message}`, status: 400 };
    if (err instanceof GoogleApiError) return { ok: false, error: err.message, status: err.status };
    throw err;
  }
}

/** Just the event's fields — an update must not see a field the caller left out. */
function eventOf(call: EventInput): EventInput {
  const keys = ["summary", "start", "end", "timeZone", "description", "location", "attendees", "meet"] as const;
  return Object.fromEntries(keys.filter((k) => call[k] !== undefined).map((k) => [k, call[k]])) as EventInput;
}

/** Changes to someone's calendar leave a line in the log, like a sent email does. */
async function logChange(botId: string, what: string, email: string, notify: boolean | undefined) {
  const bot = await prisma.bot.findUnique({ where: { id: botId }, select: { name: true } });
  console.log(`[calendar] ${bot?.name ?? botId} ${what} in ${email}${notify ? " (guests notified)" : ""}`);
}
