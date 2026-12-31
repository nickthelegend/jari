import { Keypair } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { countWords, newCallWithin, nextCall, periodAt, seatsLeft, signQuestion, skippedCall, unitsFinished, unitsSoFar, verifyQuestion, wordsArrived, type Question } from "../../src/index.js";

describe("what is owed", () => {
  it("counts a word only when it has fully arrived", () => {
    expect(wordsArrived("one two thr")).toBe(2);
    expect(wordsArrived("one two three ")).toBe(3);
    expect(wordsArrived("")).toBe(0);
  });
  it("counts as the pattern `/\\S+(?=\\s)/g` does, and a word that never ends doesn't hold it up", () => {
    let seed = 7;
    const next = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    for (let i = 0; i < 5_000; i++) {
      const text = Array.from({ length: next(12) }, () => ["a", "é!", " ", "\n", "\u00a0", "word", "🙂"][next(7)]).join("");
      expect(wordsArrived(text)).toBe(text.match(/\S+(?=\s)/g)?.length ?? 0);
    }
    const from = performance.now();
    expect(wordsArrived("!".repeat(1_000_000))).toBe(0);
    expect(performance.now() - from).toBeLessThan(2_000);
  });
  it("charges full tens while writing, and rounds the end up once", () => {
    const w = (n: number) => "w ".repeat(n);
    expect(unitsSoFar(w(9))).toBe(0);
    expect(unitsSoFar(w(10))).toBe(1);
    expect(unitsSoFar(w(29))).toBe(2);
    expect(unitsFinished(w(11))).toBe(unitsFinished(w(20)));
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

describe("when a trading agent's calls are due", () => {
  const day = 1_797_984_000; // a midnight UTC
  const t = { every: 7200, from: 3660 }; // every two hours from 01:01
  const at = (h: number, m: number) => day + h * 3600 + m * 60;
  it("the next one", () => {
    expect([nextCall(t, at(0, 30)), nextCall(t, at(1, 1)), nextCall(t, at(23, 30))]).toEqual([at(1, 1), at(3, 1), at(25, 1)]);
  });
  it("a call that was due and never came is named, but only once it can't come any more", () => {
    // an hour holds a new call only if one is due in it, and has the time to be sealed
    expect([at(1, 30), at(2, 2), at(2, 4), at(3, 2)].map((now) => newCallWithin(t, now, 3600))).toEqual([false, false, true, false]);
    expect([at(1, 30), at(3, 2)].map((now) => newCallWithin(t, now, 2 * 3600 + 120))).toEqual([true, true]);
    expect(skippedCall(t, at(1, 2), at(3, 10))).toBeNull(); // it may still come
    expect(skippedCall(t, at(1, 2), at(3, 25))).toBe(at(3, 1));
    expect(skippedCall(t, at(3, 14), at(3, 25))).toBeNull(); // late, and made
    expect(skippedCall(t, null, at(3, 25))).toBeNull(); // it has made none yet
  });
});

it("seats that are left: never fewer than none, and unknown stays unknown", () => {
  expect([seatsLeft({ total: 10, taken: 3 }), seatsLeft({ total: 3, taken: 3 }), seatsLeft({ total: 3, taken: 4 }), seatsLeft({ total: 10, taken: null }), seatsLeft({ total: 10 })]).toEqual([7, 0, 0, null, null]);
});
