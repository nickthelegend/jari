/** The record of an agent that does jobs: what counts, what is left out, and what an owner can't hide. */
import { Keypair } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { ENOUGH_JOBS, RECEIPTS_FROM, agentOfPlan, byRecord, commitPublicKeyHex, jobsRecord, neverAsked, signReceipt, signUnused, signedReceipt, textsHash, type Channel, type Ending, type JobReceipt, type JobsRecord, type MarketBooks, type Plan, type Sub } from "../../src/index.js";

const MARKET = "CC4OZF6IZJTKIKI3UYONLKA72VISWXPFVXU4BFREJAZDNUMS2JCTF7F5";
const owner = Keypair.random();
const O = owner.publicKey();
const NOW = RECEIPTS_FROM + 5 * 86_400;
const PRICE = 10_000n;
const plan = (id: number, name: string, provider = O) => ({ id: BigInt(id), provider, name, pricePerPeriod: 500_000n }) as Plan;
const plans = [plan(1, "Proofreader, by the hour"), plan(2, "Proofreader, by the week"), plan(3, "Runner, by the hour")];
const keys = Array.from({ length: 40 }, () => Keypair.random());
const channel = (id: number, o: Partial<Channel> = {}) =>
  ({ id: BigInt(id), payer: `P${id}`, payee: O, deposit: 1_000_000n, commitKey: commitPublicKeyHex(keys[id]), plan: 1n, pricePerCall: PRICE, settled: 0n, refunded: 0n, status: "Closed", createdAt: BigInt(NOW - 3600), ...o }) as Channel;
const receipt = (ch: number, o: Partial<JobReceipt> = {}, by = owner): JobReceipt => {
  const units = o.units ?? 2;
  const x = { job: `j${ch}`, agent: "proofreader", name: "Proofreader", owner: O, model: "m", pay: { channel: String(ch) }, words: units * 10, unit: "ten words" as const, due: units, units, cost: String(BigInt(units) * PRICE), total: String(BigInt(units) * PRICE), ending: "finished" as Ending, wait: 800, secs: 2, texts: textsHash("b", "q", "a"), at: new Date((NOW - 60) * 1000).toISOString(), ...o };
  return { ...x, sig: signReceipt(by, MARKET, x) };
};
const books = (o: Partial<MarketBooks> = {}): MarketBooks => ({ plans, subs: [], channels: [], ...o });
const record = (b: Partial<MarketBooks>, receipts: JobReceipt[] = [], unused: { channel: string; sig: string }[] = []) => jobsRecord(MARKET, O, "Proofreader", books(b), { receipts, unused }, NOW);

describe("a job's receipt", () => {
  it("is signed over every word of it", () => {
    const r = receipt(1);
    expect(signedReceipt(O, MARKET, r, r.sig)).toBe(true);
    for (const change of [{ ending: "refused" as Ending }, { wait: 1 }, { words: 21 }, { due: 3 }, { unit: "second" as const }, { units: 1 }, { total: "1" }, { name: "Runner" }, { at: "2027-01-01T00:00:00.000Z" }, { pay: { channel: "2" } }, { texts: "00" }]) expect(signedReceipt(O, MARKET, { ...r, ...change }, r.sig), JSON.stringify(change)).toBe(false);
    expect(signedReceipt(keys[0].publicKey(), MARKET, r, r.sig)).toBe(false);
    expect(signedReceipt(O, "CB", r, r.sig)).toBe(false);
    expect(signedReceipt(O, MARKET, r, "nope")).toBe(false);
  });
  it("carries the name its plan has on Stellar", () => {
    expect(agentOfPlan("Proofreader, by the hour")).toBe("Proofreader");
    expect(agentOfPlan("Fixer, fast, by the week")).toBe("Fixer, fast");
    expect(agentOfPlan("Something else")).toBeNull();
  });
});

describe("the record", () => {
  it("adds up what Stellar has, and only this agent's", () => {
    const r = record(
      { channels: [channel(1, { settled: 20_000n, refunded: 980_000n }), channel(2, { payer: "P1", status: "Open" }), channel(3, { plan: 3n, settled: 5n }), channel(4, { payee: "GOTHER" })], subs: [{ id: 0n, plan: 2n, provider: O, subscriber: "S", pricePerPeriod: 500_000n, claimed: { 0: "aa" }, refunded: 7n, createdAt: BigInt(NOW - 7200) } as unknown as Sub] },
      [receipt(1)],
    );
    expect(r).toMatchObject({ hired: 3, payers: 2, paid: 520_000n, back: 980_007n, done: 1, silent: 0, unexplained: 0, since: NOW - 7200, share: null });
    expect(r.days.at(-1)! + r.days.at(-2)!).toBe(1);
  });
  it("shows a limit that ended without a receipt, so a bad one can't be kept back", () => {
    expect(record({ channels: [channel(1)] }).silent).toBe(1);
    expect(record({ channels: [channel(1, { status: "Closing" })] }).silent).toBe(1);
    // still open: it may be used yet
    expect(record({ channels: [channel(1, { status: "Open" })] }).silent).toBe(0);
    // from before receipts
    expect(record({ channels: [channel(1, { createdAt: BigInt(RECEIPTS_FROM - 1) })] }).silent).toBe(0);
  });
  it("leaves out a limit whose payer signed that they never asked, and nobody else's word for it", () => {
    const b = { channels: [channel(1)] };
    const u = signUnused(keys[1], MARKET, "1");
    expect(neverAsked(commitPublicKeyHex(keys[1]), MARKET, u)).toBe(true);
    expect(record(b, [], [u]).silent).toBe(0);
    expect(record(b, [], [signUnused(owner, MARKET, "1")]).silent).toBe(1);
    expect(record(b, [], [{ ...signUnused(keys[1], MARKET, "2"), channel: "1" }]).silent).toBe(1);
  });
  it("shows a limit that paid more than its receipts say", () => {
    const paid = (settled: bigint, r: JobReceipt[]) => record({ channels: [channel(1, { settled })] }, r).unexplained;
    expect(paid(20_000n, [receipt(1)])).toBe(0);
    expect(paid(20_000n, [])).toBe(1);
    expect(paid(30_000n, [receipt(1)])).toBe(1);
    // the payment for the last words was still on its way when the receipt was written
    expect(paid(30_000n, [receipt(1, { due: 3 })])).toBe(0);
    // a payer who took the money back themselves
    expect(paid(0n, [receipt(1)])).toBe(0);
  });
  it("takes no receipt that is forged, somebody else's, twice there or for money that was never set aside", () => {
    const b = { channels: [channel(1, { settled: 20_000n }), channel(2, { payee: "GX" })] };
    const good = receipt(1);
    expect(record(b, [good, good, { ...good, job: "x" }, receipt(1, { job: "y" }, keys[5]), receipt(2), receipt(30), receipt(1, { job: "z", name: "Runner" })]).done).toBe(1);
  });
  it("counts who signed: the one who paid, not a stranger", () => {
    const b = { channels: [channel(1, { settled: 20_000n }), channel(2, { settled: 20_000n })] };
    const by = (r: JobReceipt, k: Keypair) => ({ ...r, seen: { by: k.publicKey(), sig: signReceipt(k, MARKET, r) } });
    expect(record(b, [by(receipt(1), keys[1]), by(receipt(2), keys[7])]).both).toBe(1);
  });
  it("counts what the agent did, and not what the person did, once there are enough jobs", () => {
    const run = (endings: Ending[]) => {
      const n = endings.map((_, i) => i + 1);
      return record({ channels: n.map((i) => channel(i, { settled: endings[i - 1] === "finished" ? 20_000n : 0n })) }, n.map((i) => receipt(i, { ending: endings[i - 1], wait: i * 100, ...(endings[i - 1] === "finished" ? {} : { units: 0 }) })));
    };
    expect(run(Array(ENOUGH_JOBS - 1).fill("finished")).share).toBeNull();
    expect(run([...Array(9).fill("finished"), "refused"]).share).toBe(90);
    expect(run([...Array(9).fill("finished"), "error", "stopped", "stopped", "unpaid", "limit"])).toMatchObject({ share: 90, done: 9, failed: 1, stopped: 4, refused: 0 });
    // half of them began within this time; the ones without a word don't count
    expect(run(["finished", "finished", "finished", "refused"]).wait).toBe(200);
    expect(run(["finished", "finished"]).wait).toBeNull();
  });
  it("says nothing about jobs when the receipts can't be read", () => {
    const b = books({ channels: [channel(1, { settled: 20_000n }), channel(2)] });
    expect(jobsRecord(MARKET, O, "Proofreader", b, null, NOW)).toMatchObject({ read: false, hired: 2, paid: 20_000n, silent: 0, unexplained: 0, share: null });
  });
  it("puts the best first, and the ones nobody can judge yet last", () => {
    const r = (name: string, share: number | null, payers = 1) => ({ name, share, payers, done: 1 }) as JobsRecord;
    expect([r("early", null, 9), r("half", 50), r("full", 100), r("busy", 100, 3)].sort(byRecord).map((x) => x.name)).toEqual(["busy", "full", "half", "early"]);
  });
});

import snapshot from "../fixtures/work-stakes.json";
import { type CourtJob, type Stake, customerFacts, workIncome, publishedWork } from "../../src/index.js";

// court.stakes on testnet for the four published ids, 2026-12-31. No server or event replay.
const stakes = snapshot.rows.flatMap((s) => s ? [{ ...s, stake: BigInt(s.stake), held: BigInt(s.held), free: BigInt(s.free), leaving: BigInt(s.leaving), lost: BigInt(s.lost) }] : []);
describe("whole and small jobs together", () => {
  it("counts distinct settled addresses across limits and whole jobs, including a repeat payer", () => {
    const stake = { ...stakes[1], owner: O, running: 1, undecided: 1 };
    const b = books({ channels: [channel(0, { settled: PRICE }), channel(1, { status: "Open" }), channel(2, { refunded: PRICE })] });
    const jobs = ["quiet", "accepted"].map((end, i) => ({ owner: O, agent: stake.agent, id: String(i), end, payer: i ? "second" : "P0", price: PRICE } as CourtJob));
    const income = workIncome(b, O, "Proofreader", stake, [...jobs, jobs[0]]);
    const facts = customerFacts({ owner: O, payments: income.payments, incomeComplete: income.complete, histories: {} });
    const rec = jobsRecord(MARKET, O, "Proofreader", b, null, NOW, 0, stake, jobs);
    expect(facts.customers).toBe(2);
    expect(rec).toMatchObject({ hired: 7, taken: 4, unscored: 5, done: 2, payers: facts.customers, paid: 3n * PRICE, back: PRICE });
    expect(jobsRecord(MARKET, O, "Proofreader", b, null, NOW, 0, stake, jobs.slice(1)).payers).toBeNull();
  });
  it("keeps the recorded loss and payments visible without any owner's receipts", () => {
    const [watcher, reviewer] = stakes;
    const offline = (s: Stake) => jobsRecord(MARKET, s.owner, publishedWork(s.owner).find((a) => a.agent === s.agent)!.name, books(), null, NOW, 0, s);
    expect(offline(watcher)).toMatchObject({ name: "Page watcher", read: false, done: 0, failures: 1, lost: 1_300_000n });
    expect(offline(reviewer)).toMatchObject({ name: "Code reviewer", read: false, done: 2, failures: 0 });
  });
  it("counts each receipt once and late jobs once, leaving undecided jobs out", () => {
    const channels = Array.from({ length: 8 }, (_, i) => channel(i, { settled: 20000n }));
    const receipts = [...channels.map((_, i) => receipt(i)), receipt(0)];
    const combined = (s: Stake) => jobsRecord(MARKET, O, "Proofreader", books({ channels }), { receipts, unused: [] }, NOW, 0, s);
    expect(combined({ ...stakes[0], owner: O, late: 1, undecided: 3 })).toMatchObject({ done: 8, failed: 2, silent: 0, counted: 10, share: 80 });
    expect(combined({ ...stakes[1], owner: O })).toMatchObject({ done: 10, counted: 10, share: 100 });
    expect(() => combined(stakes[0])).toThrow(/another owner/);
  });
});
