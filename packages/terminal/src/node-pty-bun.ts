/**
 * node-pty on Bun.Terminal: the part terminal-server.ts uses.
 *
 * node-pty loads under Bun, but an interactive shell's output never reaches
 * onData (a command that exits at once does), so the Bun executable build
 * (apps/web/scripts/compile-bun.ts) resolves `node-pty` to this module. Node
 * never loads it.
 */
import os from "node:os";

interface BunTerminal {
  write(data: string): void;
  resize(cols: number, rows: number): void;
}

interface BunSubprocess {
  readonly pid: number;
  readonly exited: Promise<number>;
  readonly exitCode: number | null;
  readonly signalCode: string | null;
  readonly terminal: BunTerminal;
  kill(signal?: string | number): void;
}

declare const Bun: {
  spawn(
    cmd: string[],
    options: {
      cwd?: string;
      env?: Record<string, string>;
      terminal: { cols: number; rows: number; data(terminal: BunTerminal, data: Uint8Array): void };
    },
  ): BunSubprocess;
};

export interface IDisposable {
  dispose(): void;
}

export interface ExitEvent {
  exitCode: number;
  signal?: number;
}

export interface SpawnOptions {
  /** TERM, as in node-pty: it wins over env.TERM. */
  name?: string;
  cols?: number;
  rows?: number;
  cwd?: string;
  env?: Record<string, string | undefined>;
}

class Emitter<T> {
  #listeners = new Set<(event: T) => void>();

  readonly event = (listener: (event: T) => void): IDisposable => {
    this.#listeners.add(listener);
    return { dispose: () => this.#listeners.delete(listener) };
  };

  fire(event: T): void {
    for (const listener of this.#listeners) listener(event);
  }
}

export class BunPty {
  readonly pid: number;
  cols: number;
  rows: number;
  #proc: BunSubprocess;
  #data = new Emitter<string>();
  #exit = new Emitter<ExitEvent>();
  #paused = false;
  #held: string[] = [];

  readonly onData = this.#data.event;
  readonly onExit = this.#exit.event;

  constructor(file: string, args: string[], opts: SpawnOptions) {
    this.cols = opts.cols ?? 80;
    this.rows = opts.rows ?? 24;
    const env: Record<string, string> = {};
    for (const [key, value] of Object.entries(opts.env ?? process.env)) {
      if (value !== undefined) env[key] = value;
    }
    env.TERM = opts.name || env.TERM || "xterm";

    const decoder = new TextDecoder();
    this.#proc = Bun.spawn([file, ...args], {
      cwd: opts.cwd,
      env,
      terminal: {
        cols: this.cols,
        rows: this.rows,
        data: (_terminal, bytes) => this.#push(decoder.decode(bytes, { stream: true })),
      },
    });
    this.pid = this.#proc.pid;

    void this.#proc.exited.then(() => {
      this.#push(decoder.decode());
      this.resume();
      const signal = this.#proc.signalCode;
      this.#exit.fire({
        exitCode: this.#proc.exitCode ?? 0,
        signal: signal ? os.constants.signals[signal as keyof typeof os.constants.signals] : 0,
      });
    });
  }

  write(data: string): void {
    this.#proc.terminal.write(data);
  }

  resize(cols: number, rows: number): void {
    this.cols = cols;
    this.rows = rows;
    this.#proc.terminal.resize(cols, rows);
  }

  /** node-pty's default is SIGHUP, what a closed terminal sends. */
  kill(signal = "SIGHUP"): void {
    this.#proc.kill(signal);
  }

  // Bun.Terminal cannot stop reading the pty, so a pause holds the output
  // here instead: the WebSocket stops filling, the shell does not slow down.
  pause(): void {
    this.#paused = true;
  }

  resume(): void {
    this.#paused = false;
    const held = this.#held.join("");
    this.#held = [];
    if (held) this.#data.fire(held);
  }

  #push(text: string): void {
    if (!text) return;
    if (this.#paused) this.#held.push(text);
    else this.#data.fire(text);
  }
}

export function spawn(file: string, args: string[] | string, opts: SpawnOptions = {}): BunPty {
  return new BunPty(file, Array.isArray(args) ? args : [args], opts);
}
