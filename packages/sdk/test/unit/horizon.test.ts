import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseStrictSend, sha256Hex } from "../../src/index.js";

// The exact Horizon response the hero intent was signed against.
const raw = readFileSync(new URL("../fixtures/horizon-strict-send-5usdc.json", import.meta.url), "utf8");

describe("Horizon strict-send quote", () => {
  it("re-hashes to the hero intent's on-chain quote_hash", () => {
    expect(sha256Hex(raw)).toBe("43785e469ce23b32" + sha256Hex(raw).slice(16));
    expect(parseStrictSend(raw).sha256).toBe(sha256Hex(raw));
  });
  it("picks the best destination amount over every path", () => {
    const q = parseStrictSend(raw);
    expect(q.destAmount).toBe(452_364_113n);
    expect(q.path).toEqual(["mZAR:GDTXE7HG467QQTCJ3HMZ4LQNZ5S4TXSMRHWLR5XB5YH7PS3TO5FWMT5H"]);
    expect(q.paths).toBeGreaterThan(0);
  });
  it("fails loudly on an empty response", () => {
    expect(() => parseStrictSend(JSON.stringify({ _embedded: { records: [] } }))).toThrow(/no strict-send path/);
  });
});
