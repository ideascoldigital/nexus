/**
 * Open sockets of session terminals (RealTerminal's sessionId), so closing a
 * tab can end its shell. Apart from real-terminal.tsx because xterm touches
 * `window` at import, and the panel needs this on the server render too.
 */
const sockets = new Map<string, WebSocket>();

export function trackTerminalSession(sessionId: string, ws: WebSocket) {
  sockets.set(sessionId, ws);
}

export function untrackTerminalSession(sessionId: string, ws: WebSocket) {
  if (sockets.get(sessionId) === ws) sockets.delete(sessionId);
}

/**
 * Ends a session terminal's shell — its tab was closed. Leaving the view
 * without closing the tab only detaches it, and the shell keeps running.
 */
export function endTerminalSession(sessionId: string) {
  const ws = sockets.get(sessionId);
  if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "kill" }));
}
