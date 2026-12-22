import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { Keypair } from "@stellar/stellar-sdk";
import { afterAll, describe, expect, it } from "vitest";
import { occupy, pack, unpack } from "../../src/index.js";
import { writeJson, writeSecret } from "../../src/files.js";

const all = mkdtempSync(join(tmpdir(), "jari-home-"));
afterAll(() => rmSync(all, { recursive: true, force: true }));
let n = 0;
const folder = () => join(all, String(++n));
const b64 = (s: string) => Buffer.from(s).toString("base64");
const packedBy = (x: unknown) => {
  const body = gzipSync(JSON.stringify(x)).toString("base64");
  return `JARI-MOVE-1 ${createHash("sha256").update(body).digest("hex")} ${body}\n`;
};

describe("moving a wallet to another computer", () => {
  const key = Keypair.random();
  const old = folder();
  writeSecret(join(old, "node/owner.secret"), key.secret());
  writeJson(join(old, "node/subs.json"), { uses: { 7: [] } });
  writeSecret(join(old, "node/calls.token"), "stays");
  writeSecret(join(old, "node/jobs/a/question.txt"), "stays");
  writeSecret(join(old, "trader/trend/open.json"), "{}");

  it("takes the key, the books and the trading agents' files, and nothing else", () => {
    const text = pack(old);
    const to = folder();
    expect(unpack(`something a shell printed first\n${text}`, to)).toBe(key.publicKey());
    expect(readFileSync(join(to, "node/owner.secret"), "utf8") === key.secret()).toBe(true);
    for (const f of ["node/subs.json", "trader/trend/open.json"]) expect(readFileSync(join(to, f), "utf8")).toBe(readFileSync(join(old, f), "utf8"));
    for (const f of ["node/calls.token", "node/jobs"]) expect(existsSync(join(to, f))).toBe(false);
  });
  it("can't be packed twice", () => {
    expect(() => pack(old)).toThrow("was moved to another computer");
  });
  it("writes nothing when a file would land outside, or the key is another wallet's", () => {
    for (const [files, why] of [
      [{ "node/../../out.txt": b64("x"), "node/owner.secret": b64(key.secret()) }, "doesn't belong"],
      [{ "models/x": b64("x"), "node/owner.secret": b64(key.secret()) }, "doesn't belong"],
      [{ "node/owner.secret": b64(Keypair.random().secret()) }, "isn't the one"],
    ] as const) {
      const to = folder();
      expect(() => unpack(packedBy({ address: key.publicKey(), from: "0".repeat(32), files }), to)).toThrow(why);
      expect(existsSync(to)).toBe(false);
    }
  });
});

describe("one running program for each folder", () => {
  it("refuses a second one, and starts after a crash once the file has gone quiet", async () => {
    const dir = folder();
    const free = await occupy(dir, 200);
    await expect(occupy(dir, 200)).rejects.toThrow("already runs");
    free();
    (await occupy(dir, 200))();
    writeSecret(join(dir, "node/running"), "");
    const t0 = Date.now();
    (await occupy(dir, 200))();
    expect(Date.now() - t0).toBeGreaterThan(300);
  });
});
