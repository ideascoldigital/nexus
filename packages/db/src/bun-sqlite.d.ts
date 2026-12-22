// The subset of bun:sqlite that better-sqlite3-bun.ts uses, so it typechecks
// under Node's tsc without @types/bun.
declare module "bun:sqlite" {
  export class Statement {
    readonly columnNames: string[];
    readonly declaredTypes: (string | null)[];
    safeIntegers(toggle: boolean): this;
    run(...params: unknown[]): { changes: number; lastInsertRowid: number | bigint };
    get(...params: unknown[]): unknown;
    all(...params: unknown[]): unknown[];
    values(...params: unknown[]): unknown[][];
  }

  type Transaction<A extends unknown[], R> = ((...args: A) => R) & {
    deferred: (...args: A) => R;
    immediate: (...args: A) => R;
    exclusive: (...args: A) => R;
  };

  export class Database {
    constructor(
      filename?: string,
      options?: { readonly?: boolean; readwrite?: boolean; create?: boolean; strict?: boolean },
    );
    readonly inTransaction: boolean;
    prepare(sql: string): Statement;
    exec(sql: string): unknown;
    transaction<A extends unknown[], R>(fn: (...args: A) => R): Transaction<A, R>;
    close(): void;
  }
}
