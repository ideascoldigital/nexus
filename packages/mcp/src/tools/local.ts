import { asObject, optionalInt, optionalString, requiredEnum, requiredString } from "../args";
import type { ToolDefinition } from "../types";
import { device } from "./device";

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

type RunArgs = { projectId: string; repo: string; command: string; label?: string };

export const runLocal: ToolDefinition<RunArgs> = {
  name: "nexux_run_local",
  description:
    "Start a long-running command on this Mac in one of the project's repositories — a dev server, an API, a worker, a watcher — the way the Run card does. " +
    "It runs detached in that repository's folder, keeps running after your reply, and shows in the project's Processes tab, where the user sees its output and can stop it. " +
    "Use it for anything that does not end by itself (Bash would hang the reply). Returns the process id; check it started with nexux_local_processes (its output and URL).",
  scope: "projects:write",
  inputSchema: {
    type: "object",
    properties: {
      projectId: { type: "string" },
      repo: { type: "string", description: "The repository's name, exactly as the project has it" },
      command: { type: "string", description: "One line, e.g. npm run dev (chain an install with && when needed)" },
      label: { type: "string", description: "Short name shown in Processes, e.g. API or Web. Default: the repository's name" },
    },
    required: ["projectId", "repo", "command"],
    additionalProperties: false,
  },
  parse: (raw) => {
    const o = asObject(raw);
    return {
      projectId: requiredString(o, "projectId"),
      repo: requiredString(o, "repo"),
      command: requiredString(o, "command"),
      label: optionalString(o, "label"),
    };
  },
  run: (ctx, a) => ctx.runLocal(a),
};

export const stopLocal: ToolDefinition<{ projectId: string; processId: string }> = {
  name: "nexux_stop_local",
  description: "Stop a process started on this Mac (from nexux_run_local or the Run card) — the whole process, its children included. On one that already ended, takes it off the list.",
  scope: "projects:write",
  inputSchema: {
    type: "object",
    properties: { projectId: { type: "string" }, processId: { type: "string", description: "From nexux_local_processes or nexux_run_local" } },
    required: ["projectId", "processId"],
    additionalProperties: false,
  },
  parse: (raw) => {
    const o = asObject(raw);
    return { projectId: requiredString(o, "projectId"), processId: requiredString(o, "processId") };
  },
  run: (ctx, a) => ctx.stopLocal(a.projectId, a.processId),
};

export const BROWSER_ACTIONS = ["status", "open", "snapshot", "click", "type", "eval", "reload", "back"] as const;
export type BrowserAction = (typeof BROWSER_ACTIONS)[number];
export type BrowserCall = {
  projectId: string;
  action: BrowserAction;
  url?: string;
  profile?: string;
  ref?: number;
  selector?: string;
  text?: string;
  target?: string;
  script?: string;
  submit?: boolean;
};

export const browser: ToolDefinition<BrowserCall> = {
  name: "nexux_browser",
  description:
    "Drive Nexus's integrated browser (the project's Preview panel) the way a person would, to try an app or a page: open an address, read what is on it, click, type, run a script. " +
    "Only in the Nexus desktop app on macOS and Linux, and the browser is only there while Nexus is open; if it is not attached the call says so — then use Bash or the user's own tools instead. " +
    "Actions: status (where it is now); open (url, optional profile: omit for the panel's own, \"incognito\" for a throwaway one with no cookies, or a profile name — each profile keeps its own sign-ins); " +
    "snapshot (url, title, the page's text and its clickable/typable elements, each with a ref); click (ref from the snapshot, or selector, or the element's visible text); " +
    "type (ref|selector|text to find the field, plus text to put in it; submit:true presses Enter); eval (script: one expression such as document.title, or statements with return; the value comes back as JSON); reload; back. " +
    "Take a snapshot after open/click to see the result — refs change when the page does. This is the user's real browser session: never sign in as them or submit anything they did not ask for.",
  scope: "projects:write",
  inputSchema: {
    type: "object",
    properties: {
      projectId: { type: "string" },
      action: { type: "string", enum: [...BROWSER_ACTIONS] },
      url: { type: "string", description: "For open: http or https" },
      profile: { type: "string", description: "For open: \"incognito\" or a profile name; omit for the panel's current one" },
      ref: { type: "number", description: "For click/type: the ref of an element from the last snapshot" },
      selector: { type: "string", description: "For click/type: a CSS selector" },
      text: { type: "string", description: "For click: the element's visible text. For type: what to type" },
      target: { type: "string", description: "For type: the visible text/label of the field to find (instead of ref or selector)" },
      script: { type: "string", description: "For eval" },
      submit: { type: "boolean", description: "For type: press Enter after typing" },
    },
    required: ["projectId", "action"],
    additionalProperties: false,
  },
  parse: (raw) => {
    const o = asObject(raw);
    const action = requiredEnum(o, "action", BROWSER_ACTIONS);
    const ref = typeof o.ref === "number" && Number.isInteger(o.ref) ? o.ref : undefined;
    return {
      projectId: requiredString(o, "projectId"),
      action,
      url: optionalString(o, "url"),
      profile: optionalString(o, "profile"),
      ref,
      selector: optionalString(o, "selector"),
      text: optionalString(o, "text"),
      // For `type`, the field is found by ref, selector or this label; `text` is what is typed.
      target: optionalString(o, "target"),
      script: optionalString(o, "script"),
      submit: o.submit === true,
    };
  },
  run: (ctx, a) => ctx.browser(a),
};

export const LOCAL_TOOLS = [localProcesses, terminals, runLocal, stopLocal, browser, device];
