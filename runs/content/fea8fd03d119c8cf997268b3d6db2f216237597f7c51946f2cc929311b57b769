// Committed tests for the parseDuration code job. sha256 of this file is the milestone's check_hash.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseDuration } from "./solution.mjs";

test("single units", () => {
  assert.equal(parseDuration("45s"), 45);
  assert.equal(parseDuration("90m"), 5400);
  assert.equal(parseDuration("2h"), 7200);
  assert.equal(parseDuration("1d"), 86400);
  assert.equal(parseDuration("0s"), 0);
});

test("combined parts, with and without spaces", () => {
  assert.equal(parseDuration("1h30m"), 5400);
  assert.equal(parseDuration("2h 5m 10s"), 7510);
  assert.equal(parseDuration("1d2h3m4s"), 93784);
  assert.equal(parseDuration("  3m  "), 180);
});

test("refuses bad input with RangeError", () => {
  for (const bad of ["", "   ", "10", "m", "5x", "5H", "1m1h", "1h1h", "-5s", "1.5h", "h5"]) {
    assert.throws(() => parseDuration(bad), RangeError, `should refuse ${JSON.stringify(bad)}`);
  }
  assert.throws(() => parseDuration(42), RangeError);
  assert.throws(() => parseDuration(null), RangeError);
});
