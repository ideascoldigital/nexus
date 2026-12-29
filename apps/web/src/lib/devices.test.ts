import assert from "node:assert/strict";
import { test } from "node:test";

import {
  findElement,
  freshAx,
  frontApp,
  parseSse,
  hasIosRuntime,
  installAllowed,
  isUdid,
  logPredicate,
  normalize,
  ownNode,
  pageOf,
  parseSimctlDevices,
  runtimeName,
  screenText,
  serveSimCommand,
  streamFailure,
  streamPort,
  swipeEvents,
  swipeFor,
  toScreen,
} from "./devices";

const A = "A3A75DD3-26C2-454B-8C34-A98051C03BDE";
const B = "B18CAD24-59CC-4048-80CA-838153181A0D";
const C = "CF737BC5-E95D-4FB0-AE68-0335F0AF6A84";
const D = "0090D6D6-A5A7-4058-B32D-4AD9B7622DA6";

test("a runtime's key reads as its name", () => {
  assert.equal(runtimeName("com.apple.CoreSimulator.SimRuntime.iOS-27-3"), "iOS 27.3");
  assert.equal(runtimeName("com.apple.CoreSimulator.SimRuntime.watchOS-12-0"), "watchOS 12.0");
  assert.equal(runtimeName("weird"), "weird");
});

test("simctl's devices: iOS only, newest OS first, iPhones first, booted first", () => {
  const json = JSON.stringify({
    devices: {
      "com.apple.CoreSimulator.SimRuntime.iOS-26-4": [{ udid: D, name: "iPhone 17e", state: "Shutdown", isAvailable: true }],
      "com.apple.CoreSimulator.SimRuntime.iOS-27-3": [
        { udid: C, name: "iPad Pro 13-inch (M5)", state: "Shutdown", isAvailable: true },
        { udid: B, name: "iPhone Air", state: "Shutdown", isAvailable: true },
        { udid: A, name: "iPhone 18 Pro", state: "Booted", isAvailable: true },
        { udid: "not-a-udid", name: "Broken", state: "Shutdown" },
        { udid: "11111111-2222-3333-4444-555555555555", name: "Gone", state: "Shutdown", isAvailable: false },
      ],
      "com.apple.CoreSimulator.SimRuntime.watchOS-12-0": [{ udid: "22222222-2222-3333-4444-555555555555", name: "Apple Watch", state: "Shutdown" }],
    },
  });
  const list = parseSimctlDevices(json);
  assert.deepEqual(
    list.map((d) => [d.name, d.os, d.state, d.kind]),
    [
      ["iPhone 18 Pro", "iOS 27.3", "booted", "iphone"],
      ["iPhone Air", "iOS 27.3", "shutdown", "iphone"],
      ["iPad Pro 13-inch (M5)", "iOS 27.3", "shutdown", "ipad"],
      ["iPhone 17e", "iOS 26.4", "shutdown", "iphone"],
    ],
  );
  assert.deepEqual(parseSimctlDevices("not json"), []);
});

test("an iOS runtime is there, or the panel offers to download one", () => {
  assert.equal(hasIosRuntime(JSON.stringify({ runtimes: [{ platform: "iOS", name: "iOS 27.3", isAvailable: true }] })), true);
  assert.equal(hasIosRuntime(JSON.stringify({ runtimes: [] })), false);
  assert.equal(hasIosRuntime(JSON.stringify({ runtimes: [{ platform: "watchOS", isAvailable: true }] })), false);
  assert.equal(hasIosRuntime("nope"), false);
});

test("only a simulator id reaches a command", () => {
  assert.equal(isUdid(A), true);
  assert.equal(isUdid(`${A}; rm -rf ~`), false);
  assert.equal(isUdid("iPhone 18 Pro"), false);
  assert.throws(() => serveSimCommand("$(whoami)", 3200, true));
});

test("serve-sim's command, through fnpm or npx, and its port read back", () => {
  const withFnpm = serveSimCommand(A, 3201, true);
  assert.equal(withFnpm, `fnpm dlx @expo/serve-sim@0.16.0 -- --single-device ${A} --disable-share -p 3201`);
  assert.equal(serveSimCommand(A, 3201, true, false), `fnpm dlx @expo/serve-sim -- --single-device ${A} --disable-share -p 3201`);
  assert.equal(serveSimCommand(A, 3200, false), `npx -y @expo/serve-sim@0.16.0 --single-device ${A} --disable-share -p 3200`);
  assert.equal(streamPort(withFnpm), 3201);
  assert.equal(streamPort("npm run dev"), null);
});

test("why a stream did not start, in one line", () => {
  const blocked = "fnpm: ✖ risk policy\nfnpm: ✖ Blocked @expo/serve-sim@0.16.0, inspect-webkit@0.0.6\n";
  assert.match(streamFailure(blocked), /fnpm blocked @expo\/serve-sim@0\.16\.0.*fnpm allow @expo\/serve-sim@0\.16\.0/);
  assert.match(streamFailure("fnpm: ✖ Blocked: could not audit @expo/serve-sim@0.16.0\n"), /could not audit @expo\/serve-sim@0\.16\.0/);
  assert.match(streamFailure("\x1b[31mBad CPU type in executable\x1b[0m"), /Apple silicon/);
  assert.match(streamFailure("line one\nError: boom\n"), /did not start: line one Error: boom/);
  assert.equal(streamFailure(""), "The device's stream did not start.");
});

const AX = {
  screen: { width: 402, height: 874 },
  elements: [
    { id: "BackButton", path: "0.0", label: "Back", value: "", role: "back button", type: "Button", enabled: true, frame: { x: 16, y: 62, width: 44, height: 44 } },
    { id: "0.1.0", label: "General", value: "", role: "heading", enabled: true, frame: { x: 36, y: 241, width: 80, height: 26 } },
    { id: "com.apple.settings.general.about", label: "About", value: "", role: "button", enabled: true, frame: { x: 16, y: 407, width: 370, height: 52 } },
    { label: "Invisible", role: "button", frame: { x: 0, y: 0, width: 0, height: 0 } },
    { label: "Name", value: "Ada", role: "text field", enabled: false, frame: { x: 16, y: 500, width: 370, height: 44 } },
  ],
};

test("the accessibility event becomes numbered elements; empty frames are dropped", () => {
  const screen = toScreen(AX);
  assert.equal(screen.width, 402);
  assert.deepEqual(
    screen.elements.map((e) => [e.ref, e.label, e.id ?? null, e.enabled]),
    [
      [1, "Back", "BackButton", true],
      [2, "General", null, true],
      [3, "About", "com.apple.settings.general.about", true],
      [4, "Name", null, false],
    ],
  );
  assert.deepEqual(toScreen(null), { width: 0, height: 0, elements: [] });
});

test("the screen as lines for the chat", () => {
  const text = screenText(toScreen(AX), { bundleId: "com.apple.Preferences", label: "Settings" });
  const lines = text.split("\n");
  assert.equal(lines[0], "Screen 402×874 pt · app in front: Settings (com.apple.Preferences)");
  assert.equal(lines[1], '[1] back button "Back" #BackButton @ 16,62 44×44');
  assert.equal(lines[4], '[4] text field "Name" = "Ada" (disabled) @ 16,500 370×44');
  assert.match(screenText(toScreen(AX), null).split("\n")[0]!, /home screen$/);
});

test("a tap finds its element by ref, exact label, id, prefix, then substring", () => {
  const screen = toScreen(AX);
  assert.equal(findElement(screen, { ref: 3 })?.label, "About");
  assert.equal(findElement(screen, { ref: 99 }), null);
  assert.equal(findElement(screen, { text: "about" })?.ref, 3);
  assert.equal(findElement(screen, { text: "backbutton" })?.ref, 1);
  assert.equal(findElement(screen, { text: "Gen" })?.ref, 2);
  assert.equal(findElement(screen, { text: "bou" })?.ref, 3);
  assert.equal(findElement(screen, { text: "nothing like it" }), null);
  assert.equal(findElement(screen, { text: "  " }), null);
});

test("points become serve-sim's 0..1, kept on the screen", () => {
  const screen = toScreen(AX);
  assert.deepEqual(normalize(screen, 201, 437), { x: 0.5, y: 0.5 });
  assert.deepEqual(normalize(screen, -5, 9999), { x: 0, y: 1 });
});

test("a swipe is begin, moves, end, within serve-sim's limits", () => {
  const screen = toScreen(AX);
  const { from, to } = swipeFor(screen, "up");
  assert.ok(from.y > to.y);
  const events = swipeEvents(screen, from, to, 300);
  assert.equal(events[0]!.type, "begin");
  assert.equal(events.at(-1)!.type, "end");
  assert.ok(events.slice(1, -1).every((e) => e.type === "move"));
  assert.ok(events.every((e) => e.x >= 0 && e.x <= 1 && e.y >= 0 && e.y <= 1));
  assert.ok(events.every((e) => (e.delayMs ?? 0) <= 1000));
  assert.equal(events[0]!.delayMs, undefined);
  const left = swipeFor(screen, "left");
  assert.ok(left.from.x > left.to.x);
});

test("an app installs only from the project's folders or DerivedData", () => {
  const roots = ["/work/acme/app"];
  const home = "/Users/dev";
  assert.equal(installAllowed("/work/acme/app/ios/build/Acme.app", roots, home), true);
  assert.equal(installAllowed("/Users/dev/Library/Developer/Xcode/DerivedData/Acme-abc/Build/Products/Debug-iphonesimulator/Acme.app", roots, home), true);
  assert.equal(installAllowed("/work/acme/app/../../other/Evil.app", roots, home), false);
  assert.equal(installAllowed("/work/acme/application/Evil.app", roots, home), false);
  assert.equal(installAllowed("/tmp/Evil.app", roots, home), false);
  assert.equal(installAllowed("/work/acme/app/notes.txt", roots, home), false);
});

test("an app's log is read by its executable, else its pid", () => {
  assert.equal(logPredicate({ executable: "Acme" }), 'process == "Acme"');
  assert.equal(logPredicate({ executable: 'x" OR 1==1', pid: 42 }), "processID == 42");
  assert.equal(logPredicate({ pid: 1.5 }), null);
  assert.equal(logPredicate({}), null);
});

test("server-sent events: name and JSON data, the unfinished one kept for later", () => {
  const { events, rest } = parseSse(':\n\nevent: foreground-clear\ndata: null\n\ndata: {"bundleId":"com.acme"}\n\ndata: {"half');
  assert.deepEqual(events, [
    { event: "foreground-clear", data: null },
    { event: "message", data: { bundleId: "com.acme" } },
  ]);
  assert.equal(rest, 'data: {"half');
});

test("the screen is the fresh tree, not the one serve-sim had cached", () => {
  const old = { elements: ["old"] };
  const now = { elements: ["new"] };
  assert.equal(freshAx([{ data: old, at: 5 }], false), undefined);
  assert.equal(freshAx([{ data: old, at: 5 }, { data: now, at: 600 }], false), now);
  assert.equal(freshAx([{ data: old, at: 450 }], false), old);
  assert.equal(freshAx([{ data: old, at: 5 }], true), old);
  assert.equal(freshAx([], true), undefined);
});

test("the app in front comes after serve-sim clears it; none is the home screen", () => {
  const clear = { event: "foreground-clear", data: null };
  const app = { event: "message", data: { bundleId: "com.apple.Preferences", label: "Settings", pid: 7 } };
  assert.equal(frontApp([clear], false), undefined);
  assert.deepEqual(frontApp([clear, app], false), app.data);
  assert.equal(frontApp([clear], true), null);
});

test("serve-sim's CLI runs on Nexus's own node, never on a Bun-built Nexus", () => {
  assert.equal(ownNode({}, "/Applications/Nexus.app/Contents/MacOS/node"), "/Applications/Nexus.app/Contents/MacOS/node");
  assert.equal(ownNode({ bun: "1.5.0" }, "/Applications/Nexus.app/Contents/MacOS/nexus-server"), null);
});

test("each stream's page has its own address, so a restarted stream is loaded again", () => {
  assert.equal(pageOf({ url: "http://127.0.0.1:3200/", process: { id: "proc_a" } }), "http://127.0.0.1:3200/?stream=proc_a");
  assert.notEqual(pageOf({ url: "http://127.0.0.1:3200/", process: { id: "proc_b" } }), pageOf({ url: "http://127.0.0.1:3200/", process: { id: "proc_a" } }));
  assert.equal(pageOf(undefined), null);
});
