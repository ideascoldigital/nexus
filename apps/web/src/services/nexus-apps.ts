/** The connected apps of one Nexus chat, from the database (see lib/nexus-apps). */

import { hostMcpServer, splitCatalog, type NexusApps } from "@/lib/nexus-apps";
import { connectorServersFor } from "@/services/connector-store";
import { googleAccountsFor } from "@/services/google";

export async function nexusApps(botId: string): Promise<NexusApps> {
  const [raw, gmail, calendar, drive, sheets] = await Promise.all([
    connectorServersFor(botId),
    googleAccountsFor(botId, "gmail"),
    googleAccountsFor(botId, "calendar"),
    googleAccountsFor(botId, "drive"),
    googleAccountsFor(botId, "sheets"),
  ]);
  const google = { gmail: gmail.map((a) => a.email), calendar: calendar.map((a) => a.email), drive: drive.map((a) => a.email), sheets: sheets.map((a) => a.email) };
  const servers = Object.fromEntries(Object.entries(raw).map(([id, s]) => [id, hostMcpServer(s)]));
  return { servers, google, ...splitCatalog(Object.keys(servers), google) };
}
