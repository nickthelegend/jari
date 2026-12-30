/** The file of receipts: it only grows, survives a restart and a power cut, and only the one who paid can sign in it. */
import { appendFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Keypair } from "@stellar/stellar-sdk";
import { signReceipt, signUnused, signedReceipt, type JobReceipt } from "@jari/sdk";
import { afterAll, describe, expect, it } from "vitest";
import { Refused } from "../../src/channels.js";
import { Jobs } from "../../src/jobs.js";

const dir = mkdtempSync(join(tmpdir(), "jari-jobs-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const MARKET = "CC4OZF6IZJTKIKI3UYONLKA72VISWXPFVXU4BFREJAZDNUMS2JCTF7F5";
const [owner, payer, stranger] = [Keypair.random(), Keypair.random(), Keypair.random()];
const receipt = (job: string, o: Partial<JobReceipt> = {}): JobReceipt => {
  const x = { job, agent: "a", name: "A", owner: owner.publicKey(), model: "m", pay: { channel: "7" }, words: 9, unit: "ten words" as const, due: 1, units: 1, cost: "1", total: "1", ending: "finished" as const, wait: 1, secs: 1, texts: "t", at: "2026-12-31T00:00:00.000Z", ...o };
  return { ...x, sig: signReceipt(owner, MARKET, x) };
};
const code = (f: () => unknown) => {
  try {
    return f(), "accepted";
  } catch (e) {
    return e instanceof Refused ? e.code : String(e);
  }
};

describe("receipts for everybody", () => {
  it("are there again after a restart, also when the last line was cut off", () => {
    const file = join(dir, "a.jsonl");
    const j = new Jobs(file, MARKET);
    j.add(receipt("1"));
    j.add(receipt("2", { agent: "b" }));
    j.seen("1", payer.publicKey(), signReceipt(payer, MARKET, receipt("1")), payer.publicKey());
    j.addUnused("a", signUnused(payer, MARKET, "9"));
    appendFileSync(file, '{"receipt":{"job":"3","age');
    const again = new Jobs(file, MARKET);
    expect(again.page("a", 0)).toEqual(j.page("a", 0));
    expect(again.page("a", 0)).toMatchObject({ total: 1, receipts: [{ job: "1", seen: { by: payer.publicKey() } }], unused: [{ channel: "9" }] });
    expect(again.page("b", 0).unused).toEqual([]);
    expect(again.page("a", 1).receipts).toEqual([]);
    // what is added after the half line doesn't get lost in it
    again.add(receipt("4"));
    expect(new Jobs(file, MARKET).page("a", 0).receipts.map((r) => r.job)).toEqual(["1", "4"]);
    expect(readFileSync(file, "utf8")).not.toContain("question");
  });
  it("take a second signature from the one who paid, once, and from nobody else", () => {
    const j = new Jobs(join(dir, "b.jsonl"), MARKET);
    const r = receipt("1");
    j.add(r);
    const by = (k: Keypair, x = r) => [k.publicKey(), signReceipt(k, MARKET, x)] as const;
    expect(code(() => j.seen("1", ...by(stranger), payer.publicKey()))).toBe("bad_signature");
    expect(code(() => j.seen("1", payer.publicKey(), by(stranger)[1], payer.publicKey()))).toBe("bad_signature");
    expect(code(() => j.seen("1", ...by(payer, receipt("1", { words: 8 })), payer.publicKey()))).toBe("bad_signature");
    expect(code(() => j.seen("1", ...by(payer), null))).toBe("bad_signature");
    expect(code(() => j.seen("2", ...by(payer), payer.publicKey()))).toBe("no_job");
    expect(code(() => j.seen("1", ...by(payer), payer.publicKey()))).toBe("accepted");
    const s = j.page("a", 0).receipts[0].seen!;
    expect(signedReceipt(s.by, MARKET, r, s.sig)).toBe(true);
  });
  it("count one refusal for one limit, until it gets an answer", () => {
    const j = new Jobs(join(dir, "c.jsonl"), MARKET);
    expect(j.turnedAway("7")).toBe(false);
    j.add(receipt("1", { ending: "refused" }));
    expect(j.turnedAway("7")).toBe(true);
    expect(j.turnedAway("8")).toBe(false);
    j.add(receipt("2"));
    expect(j.turnedAway("7")).toBe(false);
  });
});
