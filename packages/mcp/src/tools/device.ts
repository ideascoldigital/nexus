import { asObject, optionalEnum, optionalInt, optionalString, requiredEnum, requiredString } from "../args";
import type { ToolDefinition } from "../types";

/**
 * The phones on this Mac (spec 45): iOS simulators the chat can boot, show in
 * the panel's Devices tab, and use as a person would — read the screen, tap,
 * type, install and launch the app, read its log — to try or test a mobile
 * app. It acts on the simulator itself, not on the panel, so it works with the
 * panel closed. Nexus chat only.
 */

export const DEVICE_ACTIONS = [
  "list",
  "boot",
  "shutdown",
  "show",
  "screen",
  "screenshot",
  "tap",
  "swipe",
  "type",
  "key",
  "install",
  "launch",
  "terminate",
  "uninstall",
  "openurl",
  "logs",
  "record",
  "set",
  "flow",
] as const;
export type DeviceAction = (typeof DEVICE_ACTIONS)[number];

const DIRECTIONS = ["up", "down", "left", "right"] as const;
const SETTINGS = ["appearance", "textSize", "location", "permission", "push"] as const;

export type DeviceCall = {
  projectId: string;
  action: DeviceAction;
  device?: string;
  ref?: number;
  text?: string;
  x?: number;
  y?: number;
  toX?: number;
  toY?: number;
  direction?: (typeof DIRECTIONS)[number];
  key?: string;
  path?: string;
  bundleId?: string;
  url?: string;
  lines?: number;
  seconds?: number;
  setting?: (typeof SETTINGS)[number];
  value?: string;
};

const point = { min: 0, max: 10_000 };

export const device: ToolDefinition<DeviceCall> = {
  name: "nexux_device",
  description:
    "Use a phone on this Mac — an iOS simulator — to try or test a mobile app as a person would. macOS only (the stream needs Apple silicon). " +
    "Actions: list (the simulators and their state); boot / shutdown (device: its id or name); show (boots it and shows it in the panel's Devices tab — needed before screen, tap, swipe, type, key and logs without bundleId); " +
    "screen (what is on screen as text: each element with a ref, role, label, value and frame in points, and the app in front); screenshot (a PNG path: read it to look, and put it in your reply to show it); " +
    "tap (ref from screen, or text = an element's label, or x and y in points); swipe (direction up|down|left|right — the way the finger moves — or x, y, toX, toY); type (text into the focused field); key (home, lock or enter); " +
    "install (path to a .app built for the simulator, from the project's folders or Xcode's DerivedData); launch / terminate / uninstall (bundleId); openurl (url: https or a deep link); logs (the app's log: bundleId, or the app in front; seconds back, lines). " +
    "To test: record (value start, then stop: an .mp4 of what happened, for a PR); set (setting appearance = light|dark, textSize = extra-small … accessibility-extra-extra-extra-large, location = \"lat,lng\" or clear, permission = \"grant|revoke|reset <service>\" with bundleId, push = the notification JSON with bundleId); " +
    "flow (path: a Maestro flow .yaml, or a folder of them, in the project — pass/fail per flow with the failure and screenshots; prefer writing the steps you just checked as a flow in .maestro/ so the project keeps them). " +
    "device defaults to the one shown in the panel, else a booted one. Take screen after each tap or swipe: refs change with the screen. " +
    "Build the app the project's own way first (expo run:ios, xcodebuild with -destination 'id=<device>', …).",
  scope: "projects:write",
  inputSchema: {
    type: "object",
    properties: {
      projectId: { type: "string" },
      action: { type: "string", enum: [...DEVICE_ACTIONS] },
      device: { type: "string", description: "The simulator's id (from list) or its exact name, e.g. iPhone 18 Pro" },
      ref: { type: "number", description: "For tap: an element's ref from the last screen" },
      text: { type: "string", description: "For tap: an element's label to find. For type: what to type" },
      x: { type: "number", description: "For tap and swipe: in points, from the top left" },
      y: { type: "number" },
      toX: { type: "number", description: "For swipe between two points" },
      toY: { type: "number" },
      direction: { type: "string", enum: [...DIRECTIONS], description: "For swipe: the way the finger moves (up scrolls down a list)" },
      key: { type: "string", description: "For key: home, lock or enter" },
      path: { type: "string", description: "For install: the .app's full path. For flow: the flow or its folder, full or from the main repository" },
      bundleId: { type: "string", description: "For launch, terminate, uninstall and logs, e.g. com.acme.app" },
      url: { type: "string", description: "For openurl" },
      lines: { type: "number", description: "For logs: how many lines at most (default 200)" },
      seconds: { type: "number", description: "For logs: how far back (default 120)" },
      setting: { type: "string", enum: [...SETTINGS], description: "For set" },
      value: { type: "string", description: "For set: the setting's value. For record: start or stop" },
    },
    required: ["projectId", "action"],
    additionalProperties: false,
  },
  parse: (raw) => {
    const o = asObject(raw);
    return {
      projectId: requiredString(o, "projectId"),
      action: requiredEnum(o, "action", DEVICE_ACTIONS),
      device: optionalString(o, "device"),
      ref: optionalInt(o, "ref", { min: 1, max: 100_000 }),
      // Typed text keeps its spaces: not trimmed.
      text: typeof o.text === "string" && o.text !== "" ? o.text : undefined,
      x: optionalInt(o, "x", point),
      y: optionalInt(o, "y", point),
      toX: optionalInt(o, "toX", point),
      toY: optionalInt(o, "toY", point),
      direction: optionalEnum(o, "direction", DIRECTIONS),
      key: optionalString(o, "key"),
      path: optionalString(o, "path"),
      bundleId: optionalString(o, "bundleId"),
      url: optionalString(o, "url"),
      lines: optionalInt(o, "lines", { min: 10, max: 2000 }),
      seconds: optionalInt(o, "seconds", { min: 5, max: 3600 }),
      setting: optionalEnum(o, "setting", SETTINGS),
      value: optionalString(o, "value"),
    };
  },
  run: (ctx, a) => ctx.device(a),
};
