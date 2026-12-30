import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { hash } from "@stellar/stellar-sdk";
import { Chain, COURT, CourtClient, TESTNET, courtJobId, courtNow, courtSeal, courtTerms, drandSignature, drandTime, longSignature, overBy, spendCalls, type CourtBallot, type CourtJob } from "../../src/index.js";

const testdata = (f: string) => readFileSync(new URL(`../../../contracts/court/testdata/${f}`, import.meta.url), "utf8");
const T0 = 1_798_000_000;
const ballot = (over: Partial<CourtBallot> = {}): CourtBallot => ({ owner: "G", agent: "a", put: 1n, seal: null, done: null, ...over });
const job = (over: Partial<CourtJob> = {}): CourtJob => ({
  id: "00", payer: "P", person: "P", owner: "O", agent: "a", price: 1n, fee: 1n, part: 1n, text: "", answer: null, madeAt: T0, due: T0 + 900, until: T0 + 2_000,
  step: "open", askedAt: 0, round: 0, ballots: [], sealBy: 0, openBy: 0, end: null, ...over,
});

describe("what a staked job costs", () => {
  it("a fifth and a fiftieth, rounded up, and never under two cents and one", () => {
    // the same pairs as in the contract's own test
    for (const [price, part, fee] of [[1n, 200_000n, 100_000n], [1_000_000n, 200_000n, 100_000n], [1_000_001n, 200_001n, 100_000n], [5_000_001n, 1_000_001n, 100_001n], [COURT.maxPrice, 200_000_000n, 20_000_000n]])
      expect(courtTerms(price)).toEqual({ price, part, fee, total: price + 3n * fee, reserve: part + 3n * fee });
  });
  it("nothing for nothing, and nothing above 100 USDC", () => {
    for (const price of [0n, -1n, COURT.maxPrice + 1n]) expect(() => courtTerms(price)).toThrow();
  });
});

describe("numbers that the contract computes too", () => {
  // the contract's tests read the same file
  const v = Object.fromEntries(testdata("vectors.txt").split("\n").filter((l) => l && !l.startsWith("#")).map((l) => [l.slice(0, l.indexOf(" ")), l.slice(l.indexOf(" ") + 1)]));
  it("a job's number", () => {
    expect(courtJobId(v.payer, v.salt)).toBe(v.job);
  });
  it("a seal, with a reason that isn't plain ASCII", () => {
    expect(courtSeal(v.court, v.job, v.voter, { done: false, reason: v.reason, salt: v.salt })).toBe(v.seal);
    expect(courtSeal(v.court, v.job, v.voter, { done: true, reason: v.reason, salt: v.salt })).not.toBe(v.seal);
  });
});

describe("drand", () => {
  const rounds = testdata("drand.txt").trim().split("\n").slice(1).map((l) => l.split(" "));
  const short = (long: string) => {
    const b = Buffer.from(long.slice(0, 96), "hex");
    b[0] |= 0x80 | (BigInt(`0x${long.slice(96)}`) > 0x0d0088f51cbff34d258dd3db21a5d66bb23ba5c279c2895fb39869507b587b120f55ffff58a9ffffdcff7fffffffd555n ? 0x20 : 0);
    return b.toString("hex");
  };
  it("writes a signature out as the contract takes it, for a hundred real rounds", () => {
    for (const [, , long, number] of rounds) {
      expect(Buffer.from(hash(Buffer.from(short(long), "hex"))).toString("hex")).toBe(number);
      expect(longSignature(short(long))).toBe(long);
    }
  });
  it("knows when a round comes", () => {
    for (const [asked, round] of rounds) {
      expect(drandTime(Number(round))).toBeGreaterThanOrEqual(Number(asked) + 30);
      expect(drandTime(Number(round) - 1)).toBeLessThan(Number(asked) + 30);
    }
  });
  it("goes to the next server when one doesn't answer, and says why when none does", async () => {
    const [, round, long] = rounds[0];
    const seen: string[] = [];
    const net = (async (url: string) => {
      seen.push(new URL(url).host);
      if (seen.length === 1) throw new Error("refused");
      if (seen.length === 2) return new Response("no", { status: 425 });
      return Response.json({ round: Number(round), signature: short(long) });
    }) as typeof fetch;
    expect(await drandSignature(Number(round), net)).toBe(long);
    expect(seen).toEqual(["api.drand.sh", "api2.drand.sh", "api3.drand.sh"]);
    await expect(drandSignature(1, (async () => new Response("no", { status: 404 })) as unknown as typeof fetch)).rejects.toThrow(/HTTP 404/);
    // another round than the one asked for is no answer
    await expect(drandSignature(1, (async () => Response.json({ round: 2, signature: short(long) })) as unknown as typeof fetch)).rejects.toThrow(/round 2/);
  });
  it("doesn't take rubbish", () => {
    for (const s of ["", "00".repeat(48), "c0" + "00".repeat(47), "ff".repeat(48)]) expect(() => longSignature(s)).toThrow();
  });
});

describe("whose turn it is", () => {
  const at = (j: Partial<CourtJob>, now: number) => courtNow(job(j), now);
  it("every date belongs to the step before it, and after it anybody can end the job", () => {
    expect(at({}, T0 + 900)).toEqual({ turn: "agent", can: ["take", "cancel"], by: T0 + 900 });
    expect(at({}, T0 + 901)).toMatchObject({ turn: "anyone", can: ["end", "cancel"] });
    expect(at({ step: "taken" }, T0 + 900)).toEqual({ turn: "agent", can: ["deliver"], by: T0 + 900 });
    expect(at({ step: "taken" }, T0 + 901)).toEqual({ turn: "anyone", can: ["end"], by: null });
    expect(at({ step: "answered" }, T0 + 2_000)).toEqual({ turn: "person", can: ["accept", "claw_back"], by: T0 + 2_000 });
    expect(at({ step: "answered" }, T0 + 2_001)).toEqual({ turn: "anyone", can: ["end", "accept"], by: null });
    expect(at({ step: "over", end: "done" }, T0)).toEqual({ turn: "nobody", can: [], by: null });
  });
  it("a vote is drawn, sealed, opened and counted", () => {
    const v = { step: "voting" as const, askedAt: T0 };
    expect(at(v, T0 + 3_600)).toEqual({ turn: "anyone", can: ["draw"], by: T0 + 3_600 });
    expect(at(v, T0 + 3_601)).toEqual({ turn: "anyone", can: ["end"], by: null });
    const drawn = { ...v, sealBy: T0 + 5_000, openBy: T0 + 8_600 };
    const [none, sealed, open] = [ballot(), ballot({ seal: "aa" }), ballot({ seal: "aa", done: true })];
    expect(at({ ...drawn, ballots: [sealed, sealed, none] }, T0 + 5_000)).toEqual({ turn: "voters", can: ["seal"], by: T0 + 5_000 });
    expect(at({ ...drawn, ballots: [sealed, sealed, none] }, T0 + 5_001)).toEqual({ turn: "voters", can: ["open"], by: T0 + 8_600 });
    expect(at({ ...drawn, ballots: [open, open, none] }, T0 + 5_001)).toMatchObject({ can: ["end"] });
    expect(at({ ...drawn, ballots: [open, open, sealed] }, T0 + 8_600)).toMatchObject({ can: ["open"] });
    expect(at({ ...drawn, ballots: [open, open, sealed] }, T0 + 8_601)).toMatchObject({ can: ["end"] });
    expect(at({ ...drawn, ballots: [open, open, open] }, T0 + 10)).toMatchObject({ can: ["end"] });
    expect(at({ ...drawn, ballots: [none, none, none] }, T0 + 5_001)).toMatchObject({ can: ["end"] });
  });
  it("says when it is over at the latest", () => {
    expect(overBy(job())).toBe(T0 + 2_000 + 3 * 3_600);
  });
});

describe("a budget pays", () => {
  it("for the job and the fees, and the key that spends decides about it", () => {
    const v = Object.fromEntries(testdata("vectors.txt").split("\n").map((l) => l.split(" ")));
    const court = new CourtClient(new Chain({ ...TESTNET, readAccount: v.payer }), v.court);
    const c = spendCalls.hireWithStake(v.court, court, { person: v.payer, owner: v.voter, agent: "a", price: 10_000_000n, text: "Hi", due: T0, until: T0 + 600, salt: v.salt });
    expect(c).toMatchObject({ kind: "job", provider: v.voter, amount: 10_600_000n, target: v.court, func: "hire" });
    expect(c.args).toHaveLength(9);
  });
});
