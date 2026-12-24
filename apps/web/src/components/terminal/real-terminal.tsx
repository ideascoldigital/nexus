"use client";

import { useEffect, useRef } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { WebglAddon } from "@xterm/addon-webgl";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import "@xterm/xterm/css/xterm.css";
import {
  NEXUS_TERMINAL_FONT,
  NEXUS_TERMINAL_THEME,
} from "./terminal-theme";
import { openExternal } from "@/services/updates";
import { parseSessionHello } from "@nexux/terminal/sessions";
import { trackTerminalSession, untrackTerminalSession } from "./terminal-sessions";
import { useT } from "@/i18n/provider";


/**
 * A link in the terminal opens in the real browser on ⌘-click (Ctrl-click
 * off macOS) — a plain click stays a click, so selecting text near a URL
 * does not fire it. openExternal goes through the app, which matters in the
 * desktop shell where window.open would stay inside it.
 */
function openTerminalLink(event: MouseEvent, uri: string) {
  if (!(event.metaKey || event.ctrlKey)) return;
  if (!/^https?:\/\//i.test(uri)) return;
  event.preventDefault();
  void openExternal(uri);
}

/**
 * What a click on the prompt line writes to move the shell's cursor there: one
 * arrow key per column. null when moving would be a guess — a full-screen app
 * (alternate buffer), a program that takes the mouse itself, a click that is
 * not on the line being edited, or one that starts a selection.
 */
function cursorMoveKeys(term: Terminal, col: number, row: number): string | null {
  const buf = term.buffer.active;
  if (buf.type !== "normal" || term.modes.mouseTrackingMode !== "none") return null;
  if (term.hasSelection()) return null;
  const cursorRow = buf.baseY + buf.cursorY;
  // The line being edited may wrap over several rows: it starts at the first
  // row that is not a continuation, and a click anywhere in it counts.
  let first = cursorRow;
  while (first > 0 && buf.getLine(first)?.isWrapped) first--;
  if (row < first || row > cursorRow) return null;
  const delta = (row - cursorRow) * term.cols + (col - buf.cursorX);
  if (delta === 0) return null;
  const lead = term.modes.applicationCursorKeysMode ? "\x1bO" : "\x1b[";
  return `${lead}${delta > 0 ? "C" : "D"}`.repeat(Math.abs(delta));
}

interface RealTerminalProps {
  workingDirectory?: string;
  /**
   * Which shell to run (`powershell`, `cmd`, `wsl:Ubuntu-24.04`, `posix`).
   * Omitted means the server picks this machine's default — which is what a
   * pane restored from before shells were selectable gets.
   */
  shellId?: string;
  /**
   * If provided, terminal root DOM is appended into this element via
   * appendChild and reparented on changes. The terminal instance and WS
   * survive slot changes.
   */
  slot?: HTMLElement | null;
  /** Bumped by parent when slot map changes; forces reparent re-check. */
  slotsVersion?: number;
  /**
   * Typed into the shell once it is up (its first output), then Enter — a
   * project's dev command started from the chat, in view, like typing it.
   */
  initialCommand?: string;
  /**
   * Keeps the shell alive on the server when this view goes away, and takes
   * it back (with what it printed meanwhile) when a terminal with the same id
   * mounts again. Ended by endTerminalSession.
   */
  sessionId?: string;
}

export function RealTerminal({
  workingDirectory,
  shellId,
  slot,
  slotsVersion,
  initialCommand,
  sessionId,
}: RealTerminalProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const fallbackRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const openedRef = useRef(false);
  const t = useT("integrations");
  // Read by the socket handlers, so a language change does not reopen the shell.
  const tRef = useRef(t);
  useEffect(() => {
    tRef.current = t;
  }, [t]);

  // Create the persistent container div once
  if (!containerRef.current && typeof document !== "undefined") {
    const el = document.createElement("div");
    el.style.height = "100%";
    el.style.width = "100%";
    el.style.background = NEXUS_TERMINAL_THEME.background!;
    containerRef.current = el;
  }

  // Mount: init xterm once, open on first real parent, init WS once
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const term = new Terminal({
      cursorBlink: true,
      fontSize: 13,
      lineHeight: 1.2,
      letterSpacing: 0,
      fontFamily: NEXUS_TERMINAL_FONT,
      fontWeight: "400",
      fontWeightBold: "600",
      allowProposedApi: true,
      drawBoldTextInBrightColors: true,
      theme: NEXUS_TERMINAL_THEME,
      // OSC 8 hyperlinks (the ones tools print with hidden targets).
      linkHandler: { activate: openTerminalLink, allowNonHttpProtocols: false },
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    // Emoji and wide characters take two columns, as the shell counts them.
    // Without this xterm counts one, the cursor drifts and the line being typed
    // is drawn over the output above it.
    term.loadAddon(new Unicode11Addon());
    term.unicode.activeVersion = "11";
    // Plain URLs in the output: underlined on hover, opened on ⌘-click.
    term.loadAddon(new WebLinksAddon(openTerminalLink));
    termRef.current = term;
    fitRef.current = fit;

    const tryOpen = () => {
      if (openedRef.current) return;
      if (!container.isConnected) return;
      const rect = container.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;
      term.open(container);
      openedRef.current = true;
      try {
        const webgl = new WebglAddon();
        webgl.onContextLoss(() => webgl.dispose());
        term.loadAddon(webgl);
      } catch {
        // webgl unsupported; fall back to canvas
      }
      try {
        fit.fit();
      } catch {
        // ignore
      }
    };

    tryOpen();

    const decoder = new TextDecoder();

    const sendResize = (cols: number, rows: number) => {
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: "resize", cols, rows }));
      }
    };

    let cancelled = false;

    // The pty server port is per-instance (web 3002, desktop dev 3102, …) so we
    // discover it at runtime instead of hardcoding. Falls back to a port derived
    // from the page port if the endpoint is unreachable.
    const connect = async () => {
      let port = 3002;
      let token = "";
      try {
        const res = await fetch("/api/terminal/info", { cache: "no-store" });
        if (res.ok) {
          const info = (await res.json()) as { port?: number; token?: string };
          if (Number.isFinite(info.port)) port = Number(info.port);
          if (info.token) token = info.token;
        }
      } catch {
        // Dev-only heuristic (web 3000→3002, native 3100→3102). Nexus hosts
        // serve on 3030 but keep the terminal on 3002, so don't apply it there.
        const pagePort = Number(window.location.port);
        if (pagePort === 3000 || pagePort === 3100) port = pagePort + 2;
      }
      if (cancelled) return;

      // Same host as the page: a remote nexus host serves its own terminal
      // server next to the app, so hardcoding localhost would silently open a
      // pty on the viewer's machine instead.
      const wsProtocol = window.location.protocol === "https:" ? "wss:" : "ws:";
      const wsUrl = new URL(`${wsProtocol}//${window.location.hostname}:${port}`);
      if (token) wsUrl.searchParams.set("token", token);
      if (workingDirectory) wsUrl.searchParams.set("cwd", workingDirectory);
      if (shellId) wsUrl.searchParams.set("shell", shellId);
      if (sessionId) wsUrl.searchParams.set("session", sessionId);
      const initialCols = Math.max(term.cols || 80, 80);
      const initialRows = Math.max(term.rows || 24, 24);
      wsUrl.searchParams.set("cols", String(initialCols));
      wsUrl.searchParams.set("rows", String(initialRows));

      const ws = new WebSocket(wsUrl.toString());
      ws.binaryType = "arraybuffer";
      wsRef.current = ws;
      if (sessionId) trackTerminalSession(sessionId, ws);

      let typed = !initialCommand;
      let greeted = !sessionId;
      ws.onmessage = (event) => {
        const data =
          typeof event.data === "string"
            ? event.data
            : decoder.decode(new Uint8Array(event.data as ArrayBuffer));
        // A session's first frame: a new shell, or the one it had (whose
        // command already ran — never type it twice).
        if (!greeted) {
          greeted = true;
          const hello = parseSessionHello(data);
          if (hello) {
            if (!hello.fresh) typed = true;
            return;
          }
        }
        term.write(data);
        // The shell has printed something (its prompt): it is ready to type into.
        if (!typed) {
          typed = true;
          setTimeout(() => {
            if (ws.readyState === WebSocket.OPEN) ws.send(`${initialCommand}\r`);
          }, 150);
        }
      };

      ws.onclose = () => {
        if (sessionId) untrackTerminalSession(sessionId, ws);
        if (cancelled) return; // this view went away; the shell did not
        term.writeln(`\r\n\x1b[31m[${tRef.current("termDisconnected")}]\x1b[0m`);
      };

      ws.onerror = () => {
        term.writeln(`\r\n\x1b[31m[${tRef.current("termConnectionError")}]\x1b[0m`);
      };
    };

    void connect();

    // A click on the command being typed puts the cursor there, as in a native
    // terminal: the shell is sent the arrow keys that get it to that column.
    let downAt: { x: number; y: number } | null = null;
    const onMouseDown = (e: MouseEvent) => {
      downAt = e.button === 0 ? { x: e.clientX, y: e.clientY } : null;
    };
    const onMouseUp = (e: MouseEvent) => {
      const start = downAt;
      downAt = null;
      // A drag selects text; only a click moves the cursor. ⌘/Ctrl-click opens links.
      if (!start || e.button !== 0 || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
      if (Math.abs(e.clientX - start.x) > 3 || Math.abs(e.clientY - start.y) > 3) return;
      const screen = container.querySelector<HTMLElement>(".xterm-screen");
      if (!screen || !openedRef.current) return;
      const rect = screen.getBoundingClientRect();
      const col = Math.min(term.cols - 1, Math.max(0, Math.floor(((e.clientX - rect.left) / rect.width) * term.cols)));
      const row = term.buffer.active.viewportY + Math.floor(((e.clientY - rect.top) / rect.height) * term.rows);
      // Let a selection made by a double or triple click stand.
      setTimeout(() => {
        const keys = cursorMoveKeys(term, col, row);
        const ws = wsRef.current;
        if (keys && ws && ws.readyState === WebSocket.OPEN) ws.send(keys);
      }, 0);
    };
    container.addEventListener("mousedown", onMouseDown);
    container.addEventListener("mouseup", onMouseUp);

    const dataDisp = term.onData((data) => {
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) ws.send(data);
    });
    const resizeDisp = term.onResize(({ cols, rows }) => {
      sendResize(cols, rows);
    });

    let rafId: number | null = null;
    const ro = new ResizeObserver(() => {
      tryOpen();
      if (rafId !== null) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        rafId = null;
        try {
          fit.fit();
        } catch {
          // ignore
        }
      });
    });
    ro.observe(container);

    return () => {
      cancelled = true;
      container.removeEventListener("mousedown", onMouseDown);
      container.removeEventListener("mouseup", onMouseUp);
      ro.disconnect();
      if (rafId !== null) cancelAnimationFrame(rafId);
      dataDisp.dispose();
      resizeDisp.dispose();
      const ws = wsRef.current;
      if (ws) {
        if (ws.readyState === WebSocket.CONNECTING) {
          ws.addEventListener("open", () => ws.close());
        } else if (ws.readyState === WebSocket.OPEN) {
          ws.close();
        }
      }
      term.dispose();
      termRef.current = null;
      wsRef.current = null;
      fitRef.current = null;
      openedRef.current = false;
      if (container.parentElement) container.parentElement.removeChild(container);
    };
    // run once for this component instance
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Reparent on slot changes
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const target = slot ?? fallbackRef.current;
    if (!target) return;
    if (container.parentElement !== target) {
      target.appendChild(container);
    }
    requestAnimationFrame(() => {
      try {
        fitRef.current?.fit();
      } catch {
        // ignore
      }
      termRef.current?.focus();
    });
  }, [slot, slotsVersion]);

  // When no slot prop is provided, anchor here so component behaves like before
  if (slot === undefined) {
    return <div ref={fallbackRef} className="h-full w-full bg-[#040609]" />;
  }
  return null;
}
