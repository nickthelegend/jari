// Committed tests for the slugify task bounty. sha256 of this file is in the task spec.
import { test } from "node:test";
import assert from "node:assert/strict";
import { slugify } from "./solution.mjs";

test("basic slugs", () => {
  assert.equal(slugify("Hello, World!"), "hello-world");
  assert.equal(slugify("  Agents hire agents  "), "agents-hire-agents");
  assert.equal(slugify("Stellar -- Soroban__v30"), "stellar-soroban-v30");
});

test("accents are folded", () => {
  assert.equal(slugify("Crème Brûlée"), "creme-brulee");
  assert.equal(slugify("Ångström"), "angstrom");
});

test("edge cases", () => {
  assert.equal(slugify("!!!"), "");
  assert.equal(slugify(""), "");
  assert.throws(() => slugify(7), TypeError);
});
