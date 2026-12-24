import assert from "node:assert/strict";
import { test } from "node:test";

import { completion, joinTyped, matchDirs, splitTyped } from "./path-suggest";

test("what is typed splits into the folder to list and the name being written", () => {
  assert.deepEqual(splitTyped("~/work/ne", "/x"), { dir: "~/work", fragment: "ne" });
  assert.deepEqual(splitTyped("~/work/", "/x"), { dir: "~/work", fragment: "" });
  assert.deepEqual(splitTyped("/Us", "/x"), { dir: "/", fragment: "Us" });
  assert.deepEqual(splitTyped("~", "/x"), { dir: "~", fragment: "" });
});

test("a bare name is looked for where the picker already is", () => {
  assert.deepEqual(splitTyped("nex", "/Users/me/work"), { dir: "/Users/me/work", fragment: "nex" });
  assert.deepEqual(splitTyped("  ", "/Users/me"), { dir: "/Users/me", fragment: "" });
});

const dirs = [{ name: "apps" }, { name: "Nexus" }, { name: "nexus-saas" }, { name: "old-nexus" }];

test("names that start with it come before names that only contain it", () => {
  assert.deepEqual(matchDirs(dirs, "nex").map((d) => d.name), ["Nexus", "nexus-saas", "old-nexus"]);
  assert.deepEqual(matchDirs(dirs, ""), dirs);
  assert.deepEqual(matchDirs(dirs, "zzz"), []);
});

test("Tab writes the one match, or as far as the matches agree", () => {
  assert.equal(completion(matchDirs(dirs, "ap"), "ap"), "apps");
  // Told apart by case only: the first one's spelling is as good as any.
  assert.equal(completion(matchDirs(dirs, "n"), "n"), "Nexus");
  assert.equal(completion(matchDirs(dirs, "nexus"), "nexus"), null);
  assert.equal(completion(matchDirs(dirs, "old"), "old"), "old-nexus");
  assert.equal(completion(matchDirs(dirs, "saas"), "saas"), "nexus-saas");
  assert.equal(completion([], "x"), null);
});

test("a completed name keeps the folder as it was typed", () => {
  assert.equal(joinTyped("~/work", "nexus"), "~/work/nexus");
  assert.equal(joinTyped("/", "Users"), "/Users");
});
