# 45 — Devices: an iPhone or Android emulator in the panel, driven by the user and the chat

**Status:** phases 1 and 2 built (iOS: Devices tab, `nexux_device`, recording, settings, Maestro flows); 2b (network) and 3 (Android) open · 2026-12-28 · D-160, D-161, D-162

## Goal

A mobile project (React Native, Expo, Swift, Kotlin, Flutter) cannot be tried
inside Nexus today. The user opens the iOS Simulator or the Android Emulator
in their own windows, and the chat can only guess what the app looks like.
serve-sim's page opened in Preview works (tried 2026-12-28) but it reads as a
web page: an address bar, serve-sim's device sidebar, a Share button.

The panel gets a **Devices** surface: the integrated browser without its
address bar, next to a panel of the Mac's emulators. It shows a phone — its
screen live, taking taps, swipes and typing. The chat drives the same phone with
one tool, `nexux_device`, and can **test the app on it**: go through a flow,
check what is on screen, read the logs and the network, and report with
screenshots or a clip.

Scope: this Mac only (macOS; iOS needs Apple Silicon). Sandboxes and the
cloud are out: an iOS Simulator only runs on Apple hardware, and a cloud Mac
is a 24-hour, paid lease (EC2 Mac). Real devices are out (see *Later*).

## State of the art (2026-12)

| Need | Tool | Notes |
|---|---|---|
| iOS screen | **serve-sim** (`@expo/serve-sim`, Apache-2.0) | A helper captures the simulator's IOSurface (zero copy, 60 Hz, 5 fps idle) and serves it as MJPEG, H.264 (AVCC) or WebRTC; input, rotation and screen metadata go over a WebSocket. `--no-preview` streams without its web UI. CLI for `gesture`, `button`, `type`, `rotate`, `event-log`, `--network-capture` (HAR, needs mitmproxy). `/healthz`, `/readyz`. HTTP API: expo-device-hub `llp/0003-serve-sim-http-api.spec.md`. arm64 only. Behind Expo's EAS Simulator. |
| iOS (alternatives) | SimStream, ios-bridge | idb based. Less mature. |
| Android screen | emulator gRPC + WebRTC (`android-emulator-webrtc`, needs envoy); **scrcpy** over a WebSocket (`ws-scrcpy`) | The emulator runs headless with `-no-window`. scrcpy is the lighter path on one machine. |
| Agent control | **mobile-mcp** (iOS + Android, accessibility snapshots); **XcodeBuildMCP** (build/run/UI automation through AXe); ios-simulator-mcp (idb) | idb-based tools are fragile on Xcode 27: SimulatorKit moved to `SharedFrameworks`. |
| Test flows | **Maestro** (YAML flows, iOS + Android, no app changes); XCUITest; Detox (React Native) | Maestro is what an agent can write and run without touching the project's build. |
| Editor embedding | Radon IDE | Closed-source server binary. Not reusable. |
| Xcode | `xcrun mcpbridge` (Xcode 26.3+) | Talks to a running Xcode for files and diagnostics; does not touch the simulator. |

Decision: **serve-sim for iOS, scrcpy for Android, both as processes Nexus
starts; Nexus draws the view itself from their streams**. Nexus does not
reimplement capture or input; it does not show their web UIs either.

## What the user sees

**Devices** is a surface in the panel (key `D`, phone icon), opened from ＋
like the others. It **is the integrated browser** (the shell's webview,
D-140/D-142/D-160) with the address bar hidden: what it shows is serve-sim's
page locked to one simulator, so the user sees a phone, not a web page. Next
to it, a narrow **devices panel** of Nexus's own.

- **The devices panel** (left edge of the surface, folds to icons) lists what
  this Mac has: iOS simulators (`xcrun simctl list devices available -j`),
  Android AVDs (`emulator -list-avds`), grouped by platform, each with name,
  OS and a dot for its state (off / booting / on / Nexus is using it). Click
  one to show it; it boots if needed (`simctl boot`; `emulator -avd <name>
  -no-window`). Its ⋯ menu: shut down, open in Simulator, erase. At the
  bottom: *Download a runtime* when one is missing.
- **The phone** fills the rest: the webview, showing
  `serve-sim --single-device <udid> --disable-share` (its device sidebar and
  Share button removed). Its own controls stay — Home, rotate, the on-screen
  keyboard, the tools sidebar (appearance, location, camera, fold) — because
  they are already there and maintained by Expo. Pointer is touch, keyboard
  types, ⌥-drag pinches.
- **No address bar.** In its place a slim header with the device's name, its
  OS, reload, screenshot and *Open in Simulator* (Simulator.app; Xcode 27 has
  none and opens its Devices app, DeviceHub, on its list). A button that fails
  says so in a bar; the phone stays on screen. The page's address is
  Nexus's business, not the user's: a link the stream page opens elsewhere
  goes to a regular Preview tab.
- **Only where it works.** On Windows and Linux the Devices tab is not offered
  (nor its `D` key) until Android (phase 3), and the assistant's prompt names
  `nexux_device` only on a Mac. A Mac without Xcode (or with the tools pointed
  at the Command Line Tools) gets the tab with what to install and the
  `xcode-select` line, in the user's language.
- **What is missing is said in one line with the fix**, never a dead screen:
  no iOS runtime ("Download iOS 27.x Simulator — 9 GB" starts
  `xcodebuild -downloadPlatform iOS` as a process in Processes); Intel Mac
  (no stream on iOS, *Open in Simulator* only); no Android SDK on the PATH
  (Nexus looks in `~/Library/Android/sdk` before giving up); serve-sim
  blocked by fnpm (the line says which version and offers *Review*, which
  opens the chat with the report — never an automatic allow).
- While the chat acts on the phone, its row in the devices panel shows
  "Nexus is using it". The user's own input always wins.
- A booted device stays booted when the panel closes. Nexus shuts down only
  what it booted, and only when asked. Each stream shows in **Processes**
  (`Device · iPhone 18 Pro`), so it can be seen and stopped.
- **Android** (phase 3) uses the same surface: the devices panel, the same
  header, and in the webview a small page Nexus serves that plays scrcpy's
  stream — serve-sim has no Android.

Why the browser and not a view drawn by Nexus: the webview already places
itself over the panel, follows it, hides under menus, has profiles and is
driven by the chat (`nexux_browser`); serve-sim's page already has input,
rotation, keyboard and its tools. Drawing our own would redo both. Hiding the
address bar and adding the devices panel is what makes it read as a device.

## What the chat can do with it

The phone is a place the chat can work in, the way Preview is for a web app.
`nexux_device` (Nexus chat only, `projects:write`):

| Action | What it does | iOS | Android |
|---|---|---|---|
| `list`, `boot`, `shutdown`, `show` | devices, their state, put one in the Device surface | `simctl` | `emulator`, `adb` |
| `install`, `launch`, `terminate`, `uninstall` | the app under test (`.app` / `.apk`, bundle id / package) | `simctl install/launch` | `adb install`, `am start` |
| `screen` | what is on screen as text: the accessibility tree, each element with a ref, label, role, frame — the same shape as `nexux_browser` snapshot | serve-sim's accessibility refs | `uiautomator dump` |
| `screenshot` | a PNG path the chat can look at and put in its reply | `simctl io screenshot` | `screencap` |
| `tap`, `swipe`, `type`, `key` | input by ref, by visible text, or by x/y in points | serve-sim `gesture`, `type`, `button` | `input tap/swipe/text/keyevent` |
| `openurl` | deep links, universal links | `simctl openurl` | `am start -d` |
| `logs` | the last N lines of the app's log, or since the last action | `simctl spawn log stream --predicate process` | `logcat --pid` |
| `network` | the requests since the last action (method, URL, status, time) | serve-sim `--network-capture` | proxy via `adb shell settings put global http_proxy` |
| `set` | appearance, locale, location, permissions, push a notification | `simctl ui`, `location`, `privacy`, `push` | `adb emu geo fix`, `cmd uimode` |
| `record` | start/stop a clip | `simctl io recordVideo` | `screenrecord` |
| `flow` | run a Maestro flow (YAML) and return pass/fail per step with screenshots | `maestro test` | `maestro test` |

What that makes possible, in the user's words:

- **"Pruébalo en el iPhone"** — the chat builds the app the project's way
  (`expo run:ios`, `xcodebuild … -destination 'id=<udid>'`,
  `./gradlew installDebug`), installs it, launches it, and walks through what
  it just changed: reads the screen, taps through, checks the text, looks at
  the logs and the network, and answers with screenshots.
- **"El login falla en Android"** — it reproduces it on the emulator, reads the
  error in `logs` and the failed request in `network`, fixes the code, and
  tries again until it passes.
- **A regression test** — the chat writes the flow it just walked as a Maestro
  file in the repo (`.maestro/login.yaml`), runs it with `flow`, and the
  project keeps it. Next time "corre los flujos" runs them all.
- **A PR with proof** — `record` while it goes through the flow; the clip and
  screenshots go into the PR.
- **Dark mode, another language, a small phone** — `set` and `boot` another
  model, then the same walk.

The tool talks to the helpers, not to the page, so it also works with the
panel closed, or from Telegram. That is the difference from `nexux_browser`,
whose bridge is the page.

The chat's system prompt gets one line: a mobile project is tried on a phone
with `nexux_device`, after building it the project's own way; when the user
asks to test it, prefer a Maestro flow the repo can keep.

## Web pages in Preview, driven by the chat too

Preview showed local addresses (a dev server on `localhost`, a LAN IP) in a
frame of Nexus's page and only public sites in the shell's webview (D-140).
`nexux_browser` drives the webview, so the chat could not drive a local dev
server — the most common thing to try. From this spec on, the desktop app
opens every address in the webview; the frame stays for Nexus opened in a
browser. And the app's `Info.plist` allows plain-http web content
(`NSAllowsArbitraryLoadsInWebContent`, `NSAllowsLocalNetworking`): without it
macOS refused every `http://` page in the webview.

## How it is built

- `lib/devices.ts` (web, server): discovery (`simctl -j`, `emulator -list-avds`,
  `adb devices`), boot/shutdown, finding the Android SDK, and a registry of
  running stream helpers (`dataDir/run/devices.json`, like `local-processes`).
- **iOS stream:** one serve-sim per device shown,
  `fnpm dlx @expo/serve-sim@<pinned> -- --single-device <udid> --disable-share -p <free port>`
  (the `--` is needed), started with the same detached spawn as
  `local-processes` so it shows in Processes; ready when `GET /readyz` says so.
  Loopback only, never `--tunnel`, never `--host 0.0.0.0`; `--allow-exec`
  stays off.
- **Android stream:** scrcpy's server pushed to the emulator over `adb`, H.264
  over a local WebSocket the surface decodes with WebCodecs (the `ws-scrcpy`
  approach, without its UI). Fallback for a first cut: `screencap` frames and
  input through `adb`.
- **The surface** (`components/bots/device-surface.tsx`): the devices panel and
  the header, around the same `NativePage` Preview uses (its own instance,
  D-156), with the address bar left out. Its URL is the stream's, kept by the
  surface. Without the desktop app (Nexus in a browser) the page goes in a
  frame, which serve-sim allows.
- **The chat and the page:** `nexux_browser` can already read and click
  serve-sim's page in this surface (it is a webview like any Preview tab), but
  the phone's own content is pixels there. Acting inside the app goes through
  `nexux_device` (accessibility tree, taps by ref), not through the page.
- **The tool** (`packages/mcp/src/tools/device.ts`, in `LOCAL_TOOLS`):
  `ctx.device` calls `POST /api/devices/<action>` with the same JSON-only guard
  as `/api/browser-control` (`localRequestRejection`). Maestro is optional: if
  it is not installed, `flow` says so with the install line.

## Security

- The helpers listen on 127.0.0.1 only, with a token Nexus keeps; the page
  reaches them through Nexus's server. A site in Preview cannot reach them.
- `install` takes only paths inside the project's folders or Xcode's
  DerivedData / Gradle's build folders.
- Text the chat types is data: passed as arguments, never spliced into a shell
  line (`adb shell input text` escaped, serve-sim's JSON channel).
- serve-sim is pinned and goes through fnpm. fnpm flags it (and
  `inspect-webkit`) as critical because they spawn processes (`execFileSync`,
  `spawnSync`): that is how they drive `xcrun simctl`. Each version bump is
  reviewed and allowed with `fnpm allow`, not waved through.
- Network capture keeps metadata only unless the user turns on bodies;
  captured bodies are never sent anywhere but the chat that asked.

## Phases

1. **iOS, the Devices surface and the basics of the tool.** Discovery, boot,
   serve-sim per device, the surface (devices panel, header, webview without
   address bar),
   `nexux_device` with list/boot/show/install/launch/screen/screenshot/tap/
   swipe/type/key/openurl/logs. The runtime download line. The Preview change
   above. **Built.**
2. **Testing.** `record` (simctl recordVideo, H.264 at the device's size;
   stopped with SIGINT so the file is written out), `set` (appearance, text
   size, location, permission, push), `flow` (Maestro: JUnit report, pass/fail
   per flow, the step screenshots in `--test-output-dir`); in the tab's
   header, Record/Stop with "Show in Finder", and light/dark. The "Nexus is
   using it" indicator came with phase 1. **Built** (Maestro's run not yet
   tried on this Mac: it was not installed).
   - **2b, `network`:** serve-sim's capture needs mitmproxy on the Mac and its
     routes need the preview session's bearer token, which only serve-sim's
     page holds. Its own page already lists the requests in its tools panel,
     so the user has them; the chat gets them when Nexus starts serve-sim
     with `--require-token` and keeps the token (which also closes the
     "no token" gap in D-161).
3. **Android.** AVDs, headless boot, the same tool over adb, scrcpy stream.

## Later

- Real devices over USB (go-ios + WebDriverAgent; `adb` for Android).
- A remote Mac as a Docker endpoint (spec 25) or EAS Simulator as a
  conversation's place (spec 44).

## Open questions

- serve-sim on Xcode 27: keyboard input needs Device Hub. Check on this Mac's
  Xcode 27.3 in phase 1.
- serve-sim's codec in the webview: `auto` (H.264 where WebCodecs works,
  MJPEG otherwise). Measure CPU on a long session.
- Whether `nexux_device` should sit on mobile-mcp instead of serve-sim + adb:
  one dependency for both platforms, but a second MCP server with its own
  shapes and no tie to the surface. Current lean: our tool.

Answered:

- serve-sim's page can be framed (no `X-Frame-Options` or CSP), binds to
  127.0.0.1 unless `--host 0.0.0.0`, streams 1206×2622 from the IOSurface,
  and in Preview the phone shows and answers to touch (tried 2026-12-28,
  Xcode 27.3, iPhone 18 Pro on iOS 27.3).
