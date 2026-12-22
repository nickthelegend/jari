import { Keypair } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { countWords, periodAt, signQuestion, unitsFinished, unitsSoFar, verifyQuestion, wordsArrived, type Question } from "../../src/index.js";

describe("what is owed", () => {
  it("counts a word only when it has fully arrived", () => {
    expect(wordsArrived("one two thr")).toBe(2);
    expect(wordsArrived("one two three ")).toBe(3);
    expect(wordsArrived("")).toBe(0);
  });
  it("charges full tens while writing, and rounds the end up once", () => {
    const w = (n: number) => "w ".repeat(n);
    expect(unitsSoFar(w(9))).toBe(0);
    expect(unitsSoFar(w(10))).toBe(1);
    expect(unitsSoFar(w(29))).toBe(2);
    expect(unitsFinished(w(29))).toBe(3);
    expect(unitsFinished("")).toBe(0);
    expect(countWords("  a  b\nc ")).toBe(3);
  });
});

describe("a signed question", () => {
  const kp = Keypair.random();
  const q: Question = { market: "CM", owner: "GO", agent: "proofreader", pay: { sub: "4" }, nonce: 1, text: "fix this" };
  const sig = signQuestion(kp, q);
  it("verifies for its signer and for nothing else", () => {
    expect(verifyQuestion(kp.publicKey(), q, sig)).toBe(true);
    expect(verifyQuestion(Keypair.random().publicKey(), q, sig)).toBe(false);
    const changed: Partial<Question>[] = [{ text: "fix that" }, { nonce: 2 }, { agent: "reviewer" }, { owner: "GX" }, { market: "CX" }, { pay: { sub: "5" } }, { pay: { channel: "4" } }];
    for (const c of changed) expect(verifyQuestion(kp.publicKey(), { ...q, ...c }, sig)).toBe(false);
    expect(verifyQuestion(kp.publicKey(), q, "zz")).toBe(false);
    expect(verifyQuestion("not an address", q, sig)).toBe(false);
  });
});

describe("periods", () => {
  const s = { start: 1000n, periodSecs: 3600n, periods: 3 };
  it("knows which one is running and when the last is over", () => {
    expect(periodAt(s, 999)).toBe(null);
    expect(periodAt(s, 1000)).toBe(0);
    expect(periodAt(s, 4599)).toBe(0);
    expect(periodAt(s, 4600)).toBe(1);
    expect(periodAt(s, 11799)).toBe(2);
    expect(periodAt(s, 11800)).toBe(null);
  });
});
