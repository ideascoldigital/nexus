/**
 * better-sqlite3 on bun:sqlite: the part of its API that
 * @prisma/adapter-better-sqlite3 and migrate.ts call.
 *
 * Bun cannot load better-sqlite3, a V8 C++ addon (oven-sh/bun#4290), so the
 * Bun executable build (apps/web/scripts/compile-bun.ts) resolves
 * `better-sqlite3` to this module. Node never loads it.
 */
import { Database as BunDatabase, type Statement as BunStatement } from "bun:sqlite";

export interface Options {
  readonly?: boolean;
  fileMustExist?: boolean;
  /** busy_timeout in ms; better-sqlite3's default is 5000. */
  timeout?: number;
}

export interface ColumnDefinition {
  name: string;
  column: string | null;
  table: string | null;
  database: string | null;
  type: string | null;
}

export interface RunResult {
  changes: number;
  lastInsertRowid: number | bigint;
}

type Param = unknown;

// better-sqlite3 binds an array argument as its elements, and an object as
// named parameters (keys without the @/:/$ prefix — bun's `strict` mode).
function flattenParams(params: Param[]): Param[] {
  return params.flatMap((p) => (Array.isArray(p) ? p : [p]));
}

function isNamed(params: Param[]): params is [Record<string, unknown>] {
  const [only] = params;
  return (
    params.length === 1 &&
    typeof only === "object" &&
    only !== null &&
    !(only instanceof Uint8Array) &&
    !(only instanceof ArrayBuffer)
  );
}

// bun:sqlite returns BLOBs as Uint8Array; better-sqlite3 as Buffer.
function toBuffer(value: unknown): unknown {
  return value instanceof Uint8Array && !Buffer.isBuffer(value)
    ? Buffer.from(value.buffer, value.byteOffset, value.byteLength)
    : value;
}

function mapRow<T>(row: T): T {
  if (row === null || typeof row !== "object") return row;
  if (Array.isArray(row)) return row.map(toBuffer) as T;
  for (const key of Object.keys(row)) {
    (row as Record<string, unknown>)[key] = toBuffer((row as Record<string, unknown>)[key]);
  }
  return row;
}

export class Statement {
  #stmt: BunStatement;
  #bound: Param[] | null = null;
  #raw = false;

  constructor(stmt: BunStatement, safeIntegers: boolean) {
    this.#stmt = stmt;
    this.#stmt.safeIntegers(safeIntegers);
  }

  /** True when the statement returns rows (a SELECT, or anything RETURNING). */
  get reader(): boolean {
    return this.#stmt.columnNames.length > 0;
  }

  bind(...params: Param[]): this {
    if (this.#bound) throw new TypeError("The bind() method can only be invoked once per statement object");
    this.#bound = flattenParams(params);
    return this;
  }

  raw(toggle = true): this {
    if (toggle && !this.reader) {
      throw new TypeError("The raw() method is only for statements that return data");
    }
    this.#raw = toggle;
    return this;
  }

  safeIntegers(toggle = true): this {
    this.#stmt.safeIntegers(toggle);
    return this;
  }

  columns(): ColumnDefinition[] {
    const types = this.#stmt.declaredTypes;
    return this.#stmt.columnNames.map((name, i) => ({
      name,
      column: null,
      table: null,
      database: null,
      type: types[i] ?? null,
    }));
  }

  run(...params: Param[]): RunResult {
    const { changes, lastInsertRowid } = this.#call("run", params) as RunResult;
    return { changes, lastInsertRowid };
  }

  get(...params: Param[]): unknown {
    if (this.#raw) return mapRow((this.#call("values", params) as unknown[][])[0]);
    return mapRow(this.#call("get", params)) ?? undefined;
  }

  all(...params: Param[]): unknown[] {
    const rows = this.#call(this.#raw ? "values" : "all", params) as unknown[];
    return rows.map(mapRow);
  }

  #call(method: "run" | "get" | "all" | "values", params: Param[]): unknown {
    if (params.length > 0 && this.#bound) {
      throw new TypeError("This statement already has bound parameters");
    }
    const args = this.#bound ?? flattenParams(params);
    const stmt = this.#stmt as unknown as Record<typeof method, (...a: unknown[]) => unknown>;
    return isNamed(args) ? stmt[method](args[0]) : stmt[method](...args);
  }
}

export default class Database {
  readonly name: string;
  readonly readonly: boolean;
  #db: BunDatabase;
  #open = true;
  #safeIntegers = false;

  constructor(filename = ":memory:", options: Options = {}) {
    this.name = filename;
    this.readonly = Boolean(options.readonly);
    this.#db = new BunDatabase(
      filename,
      this.readonly
        ? { readonly: true, strict: true }
        : { readwrite: true, create: !options.fileMustExist, strict: true },
    );
    // better-sqlite3 ships its own SQLite built with these defaults
    // (deps/defines.gypi); Bun uses the system's, which has none of them.
    // Prisma's onDelete: Cascade depends on foreign_keys.
    this.#db.exec("PRAGMA foreign_keys = ON");
    this.#db.exec(`PRAGMA busy_timeout = ${options.timeout ?? 5000}`);
    this.#db.exec("PRAGMA cache_size = -16000");
  }

  get open(): boolean {
    return this.#open;
  }

  get inTransaction(): boolean {
    return this.#db.inTransaction;
  }

  prepare(sql: string): Statement {
    return new Statement(this.#db.prepare(sql), this.#safeIntegers);
  }

  exec(sql: string): this {
    this.#db.exec(sql);
    return this;
  }

  pragma(source: string, options: { simple?: boolean } = {}): unknown {
    const rows = this.prepare(`PRAGMA ${source}`).all() as Record<string, unknown>[];
    if (!options.simple) return rows;
    const first = rows[0];
    return first === undefined ? undefined : Object.values(first)[0];
  }

  // Same shape as better-sqlite3's: a function with .deferred, .immediate
  // and .exclusive variants.
  transaction<A extends unknown[], R>(fn: (...args: A) => R) {
    return this.#db.transaction(fn);
  }

  defaultSafeIntegers(toggle = true): this {
    this.#safeIntegers = toggle;
    return this;
  }

  close(): this {
    this.#db.close();
    this.#open = false;
    return this;
  }
}
