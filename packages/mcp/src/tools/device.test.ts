import assert from "node:assert/strict";
import { test } from "node:test";

import { callTool, toolByName } from "../registry";
import type { NexuxContext } from "../types";
import type { DeviceCall } from "./device";

function ctxWith(over: Partial<NexuxContext>): NexuxContext {
  return new Proxy(over as NexuxContext, {
    get: (target, key) =>
      key in target
        ? target[key as keyof NexuxContext]
        : async () => {
            throw new Error(`unexpected call: ${String(key)}`);
          },
  });
}

test("nexux_device needs projects:write", () => {
  assert.equal(toolByName("nexux_device")?.scope, "projects:write");
});

test("a call reaches the host narrowed: typed text kept as is, points as integers, bounds clamped", async () => {
  let got: DeviceCall | null = null;
  const ctx = ctxWith({
    device: async (call) => {
      got = call;
      return { ok: true };
    },
  });
  const res = await callTool(ctx, ["projects:write"], "nexux_device", {
    projectId: "p1",
    action: "type",
    device: " iPhone 18 Pro ",
    text: "  hola mundo ",
    x: 120.7,
    y: -4,
    lines: 99_999,
  });
  assert.equal(res.ok, true);
  assert.deepEqual(got, {
    projectId: "p1",
    action: "type",
    device: "iPhone 18 Pro",
    ref: undefined,
    text: "  hola mundo ",
    x: 120,
    y: 0,
    toX: undefined,
    toY: undefined,
    direction: undefined,
    key: undefined,
    path: undefined,
    bundleId: undefined,
    url: undefined,
    lines: 2000,
    seconds: undefined,
    setting: undefined,
    value: undefined,
  });
});

test("an unknown action or direction is a tool error, not a call", async () => {
  const ctx = ctxWith({});
  const bad = await callTool(ctx, ["projects:write"], "nexux_device", { projectId: "p1", action: "rm" });
  assert.equal(bad.ok, false);
  const way = await callTool(ctx, ["projects:write"], "nexux_device", { projectId: "p1", action: "swipe", direction: "diagonal" });
  assert.equal(way.ok, false);
});

test("set names one of the known settings; its value goes through as a string", async () => {
  let got: DeviceCall | null = null;
  const ctx = ctxWith({
    device: async (call) => {
      got = call;
      return {};
    },
  });
  const ok = await callTool(ctx, ["projects:write"], "nexux_device", { projectId: "p1", action: "set", setting: "appearance", value: "dark" });
  assert.equal(ok.ok, true);
  assert.equal(got!.setting, "appearance");
  assert.equal(got!.value, "dark");
  const bad = await callTool(ctx, ["projects:write"], "nexux_device", { projectId: "p1", action: "set", setting: "wallpaper", value: "x" });
  assert.equal(bad.ok, false);
});

test("without projects:write the tool is not there", async () => {
  const res = await callTool(ctxWith({}), ["projects:read"], "nexux_device", { projectId: "p1", action: "list" });
  assert.equal(res.ok, false);
});
