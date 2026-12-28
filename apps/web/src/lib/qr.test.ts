import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";

import {
  addEccAndInterleave,
  alignmentPositions,
  byteCapacity,
  dataCodewords,
  encodeQr,
  formatBits,
  numRawDataModules,
  qrSvgPath,
  reedSolomonDivisor,
  reedSolomonRemainder,
  versionBits,
} from "./qr";

const fingerprint = (modules: boolean[][]) =>
  createHash("sha256")
    .update(modules.map((r) => r.map((m) => (m ? 1 : 0)).join("")).join("\n"))
    .digest("hex")
    .slice(0, 16);

test("Reed–Solomon matches the standard's worked example (HELLO WORLD, 1-M)", () => {
  const data = [32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236, 17, 236, 17];
  assert.deepEqual(reedSolomonRemainder(data, reedSolomonDivisor(10)), [196, 35, 39, 119, 235, 215, 231, 226, 93, 23]);
});

test("capacities in byte mode are the standard's", () => {
  assert.equal(byteCapacity(1, "L"), 17);
  assert.equal(byteCapacity(1, "M"), 14);
  assert.equal(byteCapacity(1, "Q"), 11);
  assert.equal(byteCapacity(1, "H"), 7);
  assert.equal(byteCapacity(10, "M"), 213);
  assert.equal(byteCapacity(40, "L"), 2953);
  assert.equal(byteCapacity(40, "H"), 1273);
  assert.equal(numRawDataModules(1), 208);
  assert.equal(numRawDataModules(40), 29648);
});

test("format, version and alignment tables are the standard's", () => {
  assert.equal(formatBits("L", 0), 0b111011111000100);
  assert.equal(formatBits("M", 0), 0b101010000010010);
  assert.equal(formatBits("L", 4), 0b110011000101111);
  assert.equal(formatBits("Q", 6), 0b010111011011010);
  assert.equal(formatBits("H", 3), 0b001100111010000);
  assert.equal(formatBits("H", 7), 0b000100000111011);
  assert.equal(versionBits(7), 0b000111110010010100);
  assert.equal(versionBits(40), 0b101000110001101001);
  assert.deepEqual(alignmentPositions(1), []);
  assert.deepEqual(alignmentPositions(2), [6, 18]);
  assert.deepEqual(alignmentPositions(7), [6, 22, 38]);
  assert.deepEqual(alignmentPositions(32), [6, 34, 60, 86, 112, 138]);
  assert.deepEqual(alignmentPositions(40), [6, 30, 58, 86, 114, 142, 170]);
});

test("data is padded with 0xEC 0x11 and split into the right blocks", () => {
  const data = dataCodewords(new TextEncoder().encode("hi"), 1, "M");
  assert.equal(data.length, 16);
  assert.deepEqual(data.slice(0, 4), [0x40, 0x26, 0x86, 0x90]);
  assert.deepEqual(data.slice(4, 8), [0xec, 0x11, 0xec, 0x11]);
  // 5-Q has two short and two long blocks: every codeword is sent once.
  const d5 = dataCodewords(new Uint8Array(40), 5, "Q");
  assert.equal(addEccAndInterleave(d5, 5, "Q").length, Math.floor(numRawDataModules(5) / 8));
});

test("a code has its finders, timing and dark module, and grows with the text", () => {
  const qr = encodeQr("hi");
  assert.equal(qr.version, 1);
  assert.equal(qr.size, 21);
  // Finder: a dark ring, a light ring, a dark 3×3 core.
  assert.equal(qr.modules[0][0], true);
  assert.equal(qr.modules[1][1], false);
  assert.equal(qr.modules[3][3], true);
  assert.equal(qr.modules[6][8], true); // timing
  assert.equal(qr.modules[qr.size - 8][8], true); // dark module
  assert.equal(encodeQr("x".repeat(300)).version, 13); // 12-M holds 287 bytes, 13-M 331
  assert.throws(() => encodeQr("x".repeat(3000)), /Too long/);
});

test("the level is raised for free when the text still fits that size", () => {
  assert.equal(encodeQr("hi", { ecl: "L" }).ecl, "H");
  assert.equal(encodeQr("x".repeat(17), { ecl: "L" }).ecl, "L");
});

// Each of these was decoded back to its text by macOS's own QR reader (Vision),
// as were all 8 masks at all 4 levels and versions 1 to 40: these fingerprints
// keep the output from drifting.
test("outputs checked against a real reader stay the same", () => {
  const link = encodeQr("https://t.me/acme_bot?startgroup=grp_Ab3dEf6hIj9kLm2nOp5qRs8t&admin=manage_topics+pin_messages+delete_messages", { ecl: "M" });
  assert.deepEqual([link.version, link.ecl, link.mask, fingerprint(link.modules)], [7, "M", 6, "ab05a4d057aa5a55"]);
  const utf8 = encodeQr("Hola, ¿qué tal? ñandú 🚀", { ecl: "Q" });
  assert.deepEqual([utf8.version, utf8.ecl, utf8.mask, fingerprint(utf8.modules)], [3, "Q", 4, "b54ec4d954ba7823"]);
});

test("the SVG path has one square per dark module, inside the quiet zone", () => {
  const qr = encodeQr("hi");
  const dark = qr.modules.flat().filter(Boolean).length;
  const path = qrSvgPath(qr, 4);
  assert.equal(path.split("M").length - 1, dark);
  assert.ok(path.startsWith("M4,4h1v1h-1z"));
});
