import { asObject, optionalInt, optionalString, requiredString } from "../args";
import type { ToolDefinition } from "../types";

/**
 * What is running for a project on this Mac (Nexus chat): the processes its
 * Run card started and the terminals open on it, each with what it printed.
 * So the chat looks for itself when something did not start, instead of asking
 * the user to paste the error.
 */

type Args = { projectId: string; id?: string; tailLines?: number };

const parse = (key: "processId" | "terminalId") => (raw: unknown): Args => {
  const o = asObject(raw);
  return {
    projectId: requiredString(o, "projectId"),
    id: optionalString(o, key),
    tailLines: optionalInt(o, "tailLines", { min: 1, max: 2000 }),
  };
};

export const localProcesses: ToolDefinition<Args> = {
  name: "nexux_local_processes",
  description:
    "The project's apps started on this Mac from the Run card (dev servers, workers): each one's command, folder, status (running, stopped by the user, or ended on its own — a crash or a failed start), its local URL and the end of its output. Give processId for one process's longer output. Use it whenever the user says something did not start, crashed or misbehaves — read the error yourself.",
  scope: "projects:read",
  inputSchema: {
    type: "object",
    properties: {
      projectId: { type: "string" },
      processId: { type: "string", description: "From a previous call, for that process alone with more output" },
      tailLines: { type: "number", description: "How many trailing lines of output (1–2000, default 200 for one process, 40 each in the list)" },
    },
    required: ["projectId"],
    additionalProperties: false,
  },
  parse: parse("processId"),
  run: (ctx, a) => ctx.localProcesses(a.projectId, a.id, a.tailLines ?? 200),
};

export const terminals: ToolDefinition<Args> = {
  name: "nexux_terminals",
  description:
    "The terminals open in the panel on this project (its folders on this Mac, or its sandboxes): where each runs, whether it is on screen, and what it printed last. Give terminalId for one terminal's longer output. Use it to see what the user ran and what came out.",
  scope: "projects:read",
  inputSchema: {
    type: "object",
    properties: {
      projectId: { type: "string" },
      terminalId: { type: "string", description: "From a previous call, for that terminal alone with more output" },
      tailLines: { type: "number", description: "How many trailing lines (1–2000, default 200 for one terminal, 40 each in the list)" },
    },
    required: ["projectId"],
    additionalProperties: false,
  },
  parse: parse("terminalId"),
  run: (ctx, a) => ctx.terminals(a.projectId, a.id, a.tailLines ?? 200),
};

export const LOCAL_TOOLS = [localProcesses, terminals];
