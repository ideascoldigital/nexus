// `nexux_browser` (D-142): turns the chat's call into a command for the
// integrated browser and tells the chat what came back.

import { runBrowserCommand, type BrowserCommand, type CommandResult } from "@/lib/browser-control";
import { backScript, clickScript, evalScript, snapshotScript, typeScript, type Target } from "@/lib/browser-scripts";

export type BrowserToolCall = {
  action: "status" | "open" | "snapshot" | "click" | "type" | "eval" | "reload" | "back";
  url?: string;
  profile?: string;
  ref?: number;
  selector?: string;
  text?: string;
  target?: string;
  script?: string;
  submit?: boolean;
};

/** An address the browser may open: http(s) only, never a file or an app's scheme. */
export function browserUrl(raw: string | undefined): string | null {
  if (!raw) return null;
  try {
    const u = new URL(/^([a-z][a-z0-9+.-]*:\/\/|(file|javascript|data|blob|about|mailto|tel):)/i.test(raw) ? raw : `http://${raw}`);
    return u.protocol === "http:" || u.protocol === "https:" ? u.href : null;
  } catch {
    return null;
  }
}

/** The command for a call, or the reason it cannot be one. Pure. */
export function commandFor(call: BrowserToolCall): BrowserCommand | { error: string } {
  const finder: Target = { ref: call.ref, selector: call.selector, text: call.action === "type" ? call.target : call.text };
  const hasFinder = call.ref !== undefined || !!call.selector || !!finder.text;
  switch (call.action) {
    case "status":
      return { kind: "status" };
    case "open": {
      const url = browserUrl(call.url);
      return url ? { kind: "open", url, profile: call.profile } : { error: "open needs an http or https url" };
    }
    case "snapshot":
      return { kind: "script", script: snapshotScript() };
    case "click":
      return hasFinder ? { kind: "script", script: clickScript(finder) } : { error: "click needs a ref, a selector or the element's text" };
    case "type":
      if (!hasFinder) return { error: "type needs a ref, a selector or a target label to find the field" };
      if (call.text === undefined) return { error: "type needs the text to type" };
      return { kind: "script", script: typeScript(finder, call.text, call.submit === true) };
    case "eval":
      return call.script?.trim() ? { kind: "script", script: evalScript(call.script) } : { error: "eval needs a script" };
    case "reload":
      return { kind: "reload" };
    case "back":
      return { kind: "script", script: backScript() };
  }
}

export async function runBrowserTool(call: BrowserToolCall): Promise<CommandResult["value"]> {
  const command = commandFor(call);
  if ("error" in command) throw new Error(command.error);
  const result = await runBrowserCommand(command);
  if (!result.ok) throw new Error(result.error ?? "the integrated browser failed");
  return result.value ?? { ok: true };
}
