// Runs under Bun only (bun:sqlite), launched by better-sqlite3-bun.test.ts.
import { strict as assert } from "node:assert";
import { test } from "node:test";

import Database from "./better-sqlite3-bun";

function fresh(): Database {
  const db = new Database(":memory:");
  db.exec(`
    CREATE TABLE parent (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE);
    CREATE TABLE child (
      id INTEGER PRIMARY KEY,
      parent_id INTEGER NOT NULL REFERENCES parent(id) ON DELETE CASCADE,
      data BLOB,
      at DATETIME
    );
  `);
  return db;
}

test("has better-sqlite3's SQLite defaults: foreign keys on, 5 s busy timeout", () => {
  const db = fresh();
  assert.equal(db.pragma("foreign_keys", { simple: true }), 1);
  assert.equal(db.pragma("busy_timeout", { simple: true }), 5000);
  db.prepare("INSERT INTO parent (id, name) VALUES (1, 'p')").run();
  db.prepare("INSERT INTO child (parent_id) VALUES (1)").run();
  db.prepare("DELETE FROM parent WHERE id = 1").run();
  assert.deepEqual(db.prepare("SELECT count(*) AS n FROM child").get(), { n: 0 });
});

test("a timeout option sets busy_timeout", () => {
  assert.equal(new Database(":memory:", { timeout: 1234 }).pragma("busy_timeout", { simple: true }), 1234);
});

test("runs Prisma's adapter path: bind an array, reader, columns, raw rows, safe integers", () => {
  const db = fresh().defaultSafeIntegers(true);
  const insert = db.prepare("INSERT INTO parent (name) VALUES (?)").bind(["a"]);
  assert.equal(insert.reader, false);
  assert.deepEqual(insert.run(), { changes: 1, lastInsertRowid: 1n });

  const select = db.prepare("SELECT id, name, 1 + 1 AS two FROM parent WHERE name = ?").bind(["a"]);
  assert.equal(select.reader, true);
  assert.deepEqual(
    select.columns().map((c) => [c.name, c.type]),
    [["id", "INTEGER"], ["name", "TEXT"], ["two", null]],
  );
  assert.deepEqual(select.raw().all(), [[1n, "a", 2n]]);
});

test("a RETURNING write is a reader", () => {
  const db = fresh();
  const stmt = db.prepare("INSERT INTO parent (name) VALUES (?) RETURNING id").bind(["r"]);
  assert.equal(stmt.reader, true);
  assert.deepEqual(stmt.raw().all(), [[1]]);
});

test("returns BLOBs as Buffer and no row as undefined", () => {
  const db = fresh();
  db.prepare("INSERT INTO parent (id, name) VALUES (1, 'p')").run();
  db.prepare("INSERT INTO child (parent_id, data) VALUES (?, ?)").run(1, Buffer.from([1, 2, 3]));
  const row = db.prepare("SELECT data FROM child").get() as { data: Buffer };
  assert.ok(Buffer.isBuffer(row.data));
  assert.deepEqual([...row.data], [1, 2, 3]);
  assert.equal(db.prepare("SELECT * FROM parent WHERE id = ?").get(99), undefined);
});

test("binds named parameters without their prefix", () => {
  const db = fresh();
  db.prepare("INSERT INTO parent (id, name) VALUES (@id, :name)").run({ id: 7, name: "n" });
  assert.deepEqual(db.prepare("SELECT id, name FROM parent").all(), [{ id: 7, name: "n" }]);
});

test("throws errors with better-sqlite3's codes, which Prisma maps", () => {
  const db = fresh();
  db.prepare("INSERT INTO parent (name) VALUES ('dup')").run();
  assert.throws(() => db.prepare("INSERT INTO parent (name) VALUES ('dup')").run(), {
    code: "SQLITE_CONSTRAINT_UNIQUE",
    message: /^UNIQUE constraint failed: parent\.name/,
  });
  assert.throws(() => db.prepare("INSERT INTO child (parent_id) VALUES (42)").run(), {
    code: "SQLITE_CONSTRAINT_FOREIGNKEY",
  });
});

test("transactions commit, and roll back on a throw", () => {
  const db = fresh();
  const add = db.transaction((name: string) => db.prepare("INSERT INTO parent (name) VALUES (?)").run(name));
  add.immediate("kept");
  assert.throws(() =>
    db.transaction(() => {
      db.prepare("INSERT INTO parent (name) VALUES ('lost')").run();
      throw new Error("boom");
    })(),
  );
  assert.deepEqual(db.prepare("SELECT name FROM parent").all(), [{ name: "kept" }]);
});

test("a bound statement refuses more parameters", () => {
  const stmt = fresh().prepare("SELECT ? AS v").bind(1);
  assert.throws(() => stmt.get(2), /already has bound parameters/);
  assert.throws(() => stmt.bind(3), /only be invoked once/);
});
