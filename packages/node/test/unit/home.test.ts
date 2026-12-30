import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { Keypair } from "@stellar/stellar-sdk";
import { afterAll, describe, expect, it } from "vitest";
import { localDir, occupy, ownerKey, pack, sealedCalls, sealedLine, unpack } from "../../src/index.js";
import { REPO, writeJson, writeSecret } from "../../src/files.js";

const all = mkdtempSync(join(tmpdir(), "jari-home-"));
afterAll(() => rmSync(all, { recursive: true, force: true }));
let n = 0;
const folder = () => join(all, String(++n));
const b64 = (s: string) => Buffer.from(s).toString("base64");
const packedBy = (x: unknown) => {
  const body = gzipSync(JSON.stringify(x)).toString("base64");
  return `JARI-MOVE-1 ${createHash("sha256").update(body).digest("hex")} ${body}\n`;
};

describe("a computer that waits for a moved wallet", () => {
  it("never makes one of its own, and says what to do", () => {
    const was = process.env.JARI_LOCAL_DIR;
    process.env.JARI_LOCAL_DIR = folder();
    process.env.JARI_WALLET = "moved";
    try {
      expect(() => ownerKey()).toThrow(/No wallet has been moved into .+ jari move \| ssh .+ jari take/);
      expect(existsSync(localDir())).toBe(false);
      process.env.JARI_WALLET = "new";
      const made = ownerKey().publicKey();
      process.env.JARI_WALLET = "moved";
      expect(ownerKey().publicKey()).toBe(made);
    } finally {
      delete process.env.JARI_WALLET;
      process.env.JARI_LOCAL_DIR = was;
    }
  });
});

describe("moving a wallet to another computer", () => {
  const key = Keypair.random();
  const old = folder();
  writeSecret(join(old, "node/owner.secret"), key.secret());
  writeJson(join(old, "node/subs.json"), { uses: { 7: [] } });
  writeSecret(join(old, "node/calls.token"), "stays");
  writeSecret(join(old, "node/jobs/a/question.txt"), "stays");
  const secs = Math.floor(Date.now() / 1000);
  const call = (openIn: number, index = 17) => ({ index, endsAt: secs + openIn - 10_800, openBy: secs + openIn });
  writeJson(join(old, "trader/trend/sealed.json"), [call(3 * 3600)]);
  writeSecret(join(old, "trader/trend/a file nobody told us about.bin"), new Uint8Array([0, 255, 7]));
  writeJson(join(old, "trader/snap/sealed.json"), []);
  writeSecret(join(old, "hirer/foreman/owner.secret"), "the purse of an agent that hires");

  it("takes the key, the books and the trading agents' files, and nothing else", () => {
    const text = pack(old);
    const to = folder();
    expect(unpack(`something a shell printed first\n${text}`, to)).toBe(key.publicKey());
    expect(readFileSync(join(to, "node/owner.secret"), "utf8") === key.secret()).toBe(true);
    for (const f of ["node/subs.json", "trader/trend/sealed.json", "trader/trend/a file nobody told us about.bin", "trader/snap/sealed.json", "hirer/foreman/owner.secret"]) expect(readFileSync(join(to, f), "utf8")).toBe(readFileSync(join(old, f), "utf8"));
    for (const f of ["node/calls.token", "node/jobs"]) expect(existsSync(join(to, f))).toBe(false);
  });
  it("knows about a call that is still sealed on both sides", () => {
    expect(sealedLine(sealedCalls(old), secs)).toMatch(/^1 trading call is sealed\. The first, trend 17, has to be opened by \d\d:\d\d UTC: 3 h 0 min left$/);
  });
  it("can't be packed twice", () => {
    expect(() => pack(old)).toThrow("was moved to another computer");
  });
  describe("refuses, and changes nothing,", () => {
    const fresh = () => {
      const dir = folder();
      writeSecret(join(dir, "node/owner.secret"), key.secret());
      return dir;
    };
    const stillFree = (dir: string) => expect(unpack(pack(dir, [], true), folder())).toBe(key.publicKey());
    it("when a sealed call has to be opened within the hour, unless told", () => {
      const dir = fresh();
      writeJson(join(dir, "trader/trend/sealed.json"), [call(9000, 4), call(40 * 60, 3)]);
      expect(() => pack(dir)).toThrow(/2 trading calls are sealed\. The first, trend 3, .* 39 min left|40 min left/);
      stillFree(dir);
    });
    it("when a trading agent doesn't say what is sealed", () => {
      const dir = fresh();
      writeJson(join(dir, "trader/trend/calls.json"), []); // a salt is written here before its commit is sent
      expect(() => pack(dir, [], true)).toThrow("which calls are still sealed");
      writeJson(join(dir, "trader/trend/sealed.json"), []);
      stillFree(dir);
    });
    it("but not over an agent that was stopped before it ever sealed a call", () => {
      const dir = fresh();
      writeSecret(join(dir, "trader/trend/agent.secret"), "x");
      expect(sealedCalls(dir)).toEqual([]);
      stillFree(dir);
    });
    it("when something it doesn't know would stay behind, and names it", () => {
      const dir = fresh();
      writeSecret(join(dir, "notes.txt"), "x");
      writeSecret(join(dir, "models/big.gguf"), "x");
      expect(() => pack(dir)).toThrow(/stay behind in .*: notes\.txt\. Nothing was moved/);
      expect(unpack(pack(dir, ["notes.txt"]), folder())).toBe(key.publicKey());
    });
    it("while a trading agent still runs", async () => {
      const dir = fresh();
      writeJson(join(dir, "trader/trend/sealed.json"), []);
      const free = await occupy(join(dir, "trader/trend"));
      expect(() => pack(dir)).toThrow("still runs from");
      free();
      stillFree(dir);
    });
  });
  it("never works on the real folder in a test", () => {
    expect(localDir().startsWith(REPO)).toBe(false);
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
    writeSecret(join(dir, "running"), "");
    const t0 = Date.now();
    (await occupy(dir, 200))();
    expect(Date.now() - t0).toBeGreaterThan(300);
  });
});
