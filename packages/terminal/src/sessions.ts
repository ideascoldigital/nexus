/**
 * Terminals that outlive their view. The panel that shows a terminal comes and
 * goes (another bot, another view, a reload), and a shell killed with it takes
 * a running dev server or a long build along. A terminal opened with a session
 * id keeps its shell when its socket closes, for a while, writing into a
 * bounded scrollback; the next socket with that id takes it over and gets the
 * scrollback first. Only closing the tab (a "kill" message) or the shell
 * exiting ends it.
 */

/** How long a shell nobody is looking at stays alive. */
export const DETACHED_TTL_MS = 6 * 60 * 60 * 1000;
/** What a detached terminal keeps of its output, replayed on reattach. */
export const SCROLLBACK_BYTES = 256 * 1024;

/** A session id from the client: what it may be, since it keys a live shell. */
export const isSessionId = (id: string | null | undefined): id is string => !!id && /^[A-Za-z0-9_-]{8,64}$/.test(id);

/**
 * The tail of a terminal's output, capped. When trimmed it starts after a
 * line break when it can, so the replay does not open in the middle of an
 * escape sequence.
 */
export class Scrollback {
  private chunks: string[] = [];
  private size = 0;
  constructor(private readonly max = SCROLLBACK_BYTES) {}

  push(data: string) {
    this.chunks.push(data);
    this.size += data.length;
    if (this.size <= this.max) return;
    let all = this.chunks.join("");
    all = all.slice(all.length - this.max);
    const nl = all.indexOf("\n");
    if (nl !== -1 && nl < 4096) all = all.slice(nl + 1);
    this.chunks = [all];
    this.size = all.length;
  }

  text() {
    return this.chunks.join("");
  }
}

/**
 * The first frame of a session's socket, so the client knows whether it got a
 * new shell or an old one back (a Run tab types its command only into a new
 * one). Output never starts with it: it is sent before any.
 */
export const sessionHello = (fresh: boolean) => JSON.stringify({ nexux: "session", fresh });

export function parseSessionHello(frame: string): { fresh: boolean } | null {
  if (!frame.startsWith('{"nexux":"session"')) return null;
  try {
    const o = JSON.parse(frame) as { nexux?: string; fresh?: boolean };
    return o.nexux === "session" ? { fresh: o.fresh !== false } : null;
  } catch {
    return null;
  }
}

/** What Nexus may tell about an open terminal (the chat reads these to see what ran). */
export type TerminalInfo = {
  id: string;
  /** Where it opened: a folder on this Mac, or ssh:// / docker:// for a sandbox. */
  cwd: string;
  startedAt: string;
  /** Someone has it on screen right now. */
  attached: boolean;
  /** Its recent output, as printed (escape codes included). */
  output: () => string;
};

const g = globalThis as unknown as { nexuxTerminals?: Map<string, TerminalInfo> };

/**
 * The open terminals of this Nexus, shared through globalThis: the terminal
 * server runs in the same process as the app's routes, but in another bundle.
 */
export const terminalRegistry = (): Map<string, TerminalInfo> => (g.nexuxTerminals ??= new Map());

/** Terminal output as text: colors, cursor moves and titles removed, carriage-return redraws collapsed. */
export function plainOutput(raw: string): string {
  return raw
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "") // OSC (titles, hyperlinks)
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "") // CSI (colors, cursor)
    .replace(/\x1b[@-Z\\-_]/g, "")
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => line.split("\r").filter(Boolean).at(-1) ?? "") // a progress bar keeps its last state
    .join("\n")
    .replace(/[\x00-\x08\x0b-\x1f\x7f]/g, "");
}

/** The last `n` non-empty-trailing lines of a text. */
export function lastLines(text: string, n: number): string {
  return text.replace(/\s+$/, "").split("\n").slice(-n).join("\n");
}
