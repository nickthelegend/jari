/** Server-side caps and small pure helpers. */
import { describe, expect, it } from "vitest";
import { serverCap } from "../../src/tools.js";
import { shapeOnly } from "../../src/providers.js";
import { stripFence } from "../../src/services.js";
import { ContentStore, canonicalJson, sha256 } from "../../src/content.js";
import { envName } from "../../src/catalog.js";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const U = 10_000_000n;
describe("server-side caps", () => {
  it("allows a spend under the call cap and the daily cap", () => {
    expect(() => serverCap(2n * U, 3n * U, 5n * U, 10n * U, "open_job")).not.toThrow();
  });
  it("refuses over the per-call cap before any tx", () => {
    expect(() => serverCap(4n * U, 3n * U, 0n, 10n * U, "open_job")).toThrow(/over this server's cap of 3 USDC/);
  });
  it("refuses over the daily cap", () => {
    expect(() => serverCap(2n * U, 3n * U, 9n * U, 10n * U, "open_job")).toThrow(/daily cap/);
  });
  it("refuses zero and negative amounts", () => {
    expect(() => serverCap(0n, 3n * U, 0n, 10n * U, "x")).toThrow(/> 0/);
    expect(() => serverCap(-1n, 3n * U, 0n, 10n * U, "x")).toThrow(/> 0/);
  });
});

describe("helpers", () => {
  it("shapeOnly keeps structure and drops bounds the structured-output format does not take", () => {
    const s = shapeOnly({ $schema: "x", title: "t", type: "object", required: ["a"], properties: { a: { type: "string", minLength: 40, maxLength: 9, pattern: "^a" }, b: { type: "array", minItems: 3, items: { type: "string" } } } });
    expect(s).toEqual({ type: "object", required: ["a"], properties: { a: { type: "string" }, b: { type: "array", items: { type: "string" } } } });
  });
  it("stripFence removes one markdown fence and nothing else", () => {
    expect(stripFence("```js\nexport const a = 1;\n```")).toBe("export const a = 1;\n");
    expect(stripFence("export const a = 1;\n")).toBe("export const a = 1;\n");
  });
  it("the content store is addressed by sha256 and canonical JSON is stable", () => {
    const st = new ContentStore(mkdtempSync(join(tmpdir(), "pumasi-cs-")), mkdtempSync(join(tmpdir(), "pumasi-rc-")));
    const h = st.putJson({ b: 1n, a: [1, 2] });
    expect(h).toBe(sha256(canonicalJson({ b: 1n, a: [1, 2] })));
    expect(st.getJson(h)).toEqual({ b: "1", a: [1, 2] });
    expect(() => st.get("0".repeat(64))).toThrow(/no content/);
    expect(() => st.path("../etc/passwd")).toThrow(/not a sha256/);
  });
  it("env names for team keys", () => {
    expect(envName("verSchema")).toBe("PUMASI_VER_SCHEMA_SECRET");
    expect(envName("ver1")).toBe("PUMASI_VER1_SECRET");
    expect(envName("ava")).toBe("PUMASI_AVA_SECRET");
  });
});
