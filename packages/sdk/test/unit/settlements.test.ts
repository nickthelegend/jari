/** Offline tests of the RPC boundaries and the untrusted HTTP list. */
import { afterEach, describe, expect, it, vi } from "vitest";
import deployment from "../../../../deployments/testnet.json" with { type: "json" };
import saved from "../../src/settlements.json" with { type: "json" };
import { combine, settlements, validArchive } from "../../src/customer-events.js";
import { indexOf, readCustomers } from "../../src/customers.js";
import { OURS, connect, type AgentRecord, type GainAgent, type CourtJob, type Deployment, type Stake } from "../../src/index.js";

const tip = saved.through + 100;
const newer = { ...saved, through: tip - 10 };
const cursor = (ledger: number) => ((BigInt(ledger + 1) << 32n) - 1n) + "-4294967295";
function client(oldestLedger = tip - 120_959, latestLedger = tip) {
  const c = connect(deployment as Deployment);
  vi.spyOn(c.registry, "get").mockResolvedValue({ who: OURS[0], endpoint: "https://owner.example/" } as never);
  vi.spyOn(c.chain.server, "getHealth").mockResolvedValue({ oldestLedger, latestLedger } as never);
  const events = vi.spyOn(c.chain.server, "getEvents").mockImplementation(async ({ endLedger }) =>
    ({ events: [], latestLedger, cursor: cursor(endLedger! - 1) }) as never);
  return { c, events };
}
const publish = (value: unknown) => vi.stubGlobal("fetch", vi.fn(async () => Response.json(value)));
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("settlement lookups", () => {
  it("uses the listed owner and scans the exact remaining ledgers", async () => {
    const { c, events } = client();
    publish(newer);
    expect((await indexOf(c)).through).toBe(tip);
    expect(fetch).toHaveBeenCalledWith("https://owner.example/settlements", expect.objectContaining({ signal: expect.any(AbortSignal) }));
    expect(events).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ startLedger: newer.through + 1, endLedger: tip + 1 }));
  });
  it("falls back to the package when the server is away", async () => {
    const { c, events } = client();
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Offline.")));
    expect(await indexOf(c)).toMatchObject({ from: saved.from, through: tip, jobs: saved.jobs });
    expect(events.mock.calls[0][0].startLedger).toBe(saved.through + 1);
  });
  it("bounds the whole wait even when registry discovery stalls", async () => {
    const { c, events } = client();
    vi.mocked(c.registry.get).mockReturnValue(new Promise(() => {}));
    expect((await indexOf(c)).through).toBe(tip);
    expect(events.mock.calls[0][0].startLedger).toBe(saved.through + 1);
  }, 4000);
  it("rejects other contracts, broken shapes, truncated history, stale and future checkpoints", async () => {
    const { c, events } = client();
    for (const value of [
      { ...newer, contracts: [...newer.contracts].reverse() }, { ...newer, rents: {} },
      { ...newer, through: tip + 101 }, { ...newer, from: newer.from + 1 }, { ...newer, through: saved.through - 1 },
    ]) {
      publish(value);
      await indexOf(c);
      expect(events.mock.lastCall![0].startLedger).toBe(saved.through + 1);
    }
  });
  it("takes a list that is a few ledgers ahead of the public node", async () => {
    const { c, events } = client();
    publish({ ...newer, through: tip + 3 });
    expect((await indexOf(c)).through).toBe(tip + 3);
    expect(events).not.toHaveBeenCalled();
  });
  it("checks every key, hash, ledger, address and rental number", () => {
    const { c } = client();
    const r = saved.rents[0];
    expect(validArchive(c, saved)).toBe(true);
    for (const bad of [
      { market: [] }, { market: { channel01: r.tx } }, { market: { sub18446744073709551616: r.tx } },
      { jobs: { [r.tx]: "bad" } }, { jobs: { bad: r.tx } }, { through: 0 }, { from: 1.5 }, { rents: [r, r] },
      ...[{ k: -1 }, { n: 2 ** 32 }, { who: r.who.slice(1) }, { owner: [] }, { tx: [r.tx] }].map((v) => ({ rents: [{ ...r, ...v }] })),
    ]) expect(validArchive(c, { ...newer, ...bad })).toBe(false);
  });
  it("cannot turn a missing job, a lost vote or an unearned rent into a payment", async () => {
    const { c } = client();
    const [a, b] = Object.keys(saved.jobs);
    const { owner, n, tx } = saved.rents[0];
    const id = "reviewer";
    publish({ ...newer, jobs: { [a]: tx, [b]: tx }, rents: [saved.rents[0]], market: { sub0: tx } });
    const jobs = vi.spyOn(c.court!, "jobs").mockResolvedValue([null, { id: b, owner, agent: id, end: "notDone", price: 1n, payer: owner } as CourtJob]);
    const rents = vi.spyOn(c.gain!, "rentals").mockResolvedValue([{ owner, n, earned: false } as never]);
    const report = await readCustomers(c, {
      owner, id, name: "Code reviewer", books: Promise.resolve({ channels: [], plans: [], subs: [] }),
      stake: Promise.resolve({ done: 1 } as Stake), trading: { owner, n, contract: c.record!.id, name: id } as AgentRecord,
    });
    expect(jobs).toHaveBeenCalledWith([a, b]);
    expect(rents).toHaveBeenCalledWith([saved.rents[0]]);
    expect(report).toMatchObject({ complete: false, customers: null, details: [] });
  });
  it("uses the contract's payer and amount even when the list gives an unrelated transaction", async () => {
    const { c } = client();
    const owner = OURS[0], id = "reviewer", key = Object.keys(saved.jobs)[0];
    publish({ ...newer, jobs: { [key]: saved.rents[0].tx } });
    vi.spyOn(c.court!, "jobs").mockResolvedValue([{ id: key, owner, agent: id, end: "done", price: 1n, payer: owner } as CourtJob]);
    const result = await readCustomers(c, { owner, id, name: "Code reviewer", books: Promise.resolve({ channels: [], plans: [], subs: [] }), stake: Promise.resolve({ done: 1 } as Stake) });
    expect(result.details).toMatchObject([{ address: owner, paid_usdc: "0.0000001" }]);
  });
  it("counts a rental once when its real event follows a premature listing", () => {
    const r = saved.rents[0];
    const tail = { ...newer, from: saved.through + 1, rents: [r] };
    expect(combine({ ...saved, rents: [{ ...r, tx: saved.rents[1].tx }] }, tail).rents).toEqual([r]);
  });
});

describe("retained events", () => {
  it("covers a whole RPC week, three requests at a time, including empty ranges", async () => {
    const latest = saved.through + 120_960;
    const { c, events } = client(saved.through + 1, latest);
    publish(null);
    let active = 0, peak = 0;
    events.mockImplementation(async ({ endLedger }) => {
      peak = Math.max(peak, ++active);
      await Promise.resolve();
      active--;
      return { events: [], latestLedger: latest, cursor: cursor(endLedger! - 1) } as never;
    });
    expect((await indexOf(c)).through).toBe(latest);
    expect(peak).toBe(3);
    expect(events.mock.calls.map(([r]) => [r.startLedger, r.endLedger])).toEqual(Array.from({ length: 13 }, (_, i) =>
      [saved.through + 1 + i * 10_000, Math.min(latest + 1, saved.through + 1 + (i + 1) * 10_000)]));
  });
  it("leaves an expired gap visible even after reading newer evidence", async () => {
    const { c, events } = client(saved.through + 2);
    publish(null);
    expect(await indexOf(c)).toMatchObject({ through: saved.through, latestLedger: tip });
    expect(events.mock.calls[0][0].startLedger).toBe(saved.through + 2);
  });
  it("withholds the customer total for a trading agent when rental history has a gap", async () => {
    const { c } = client(saved.through + 2);
    publish(null);
    const owner = OURS[0], id = "trend";
    const trading = { owner, n: 0, contract: c.record!.id, name: id } as AgentRecord;
    vi.spyOn(c.gain!, "rentals").mockResolvedValue([]);
    vi.spyOn(c.gain!, "agent").mockResolvedValue({} as GainAgent);
    const result = await readCustomers(c, { owner, id, name: "Trend", trading, books: Promise.resolve({ channels: [], plans: [], subs: [] }), stake: Promise.resolve(null) });
    expect(result).toMatchObject({ complete: false, customers: null, biggest_share_pct: null });
  });
  it("stops at a failed middle range despite a successful later range", async () => {
    const { c, events } = client();
    events.mockResolvedValueOnce({ events: [], latestLedger: tip, cursor: cursor(10_000) } as never).mockRejectedValueOnce(new Error("Offline."));
    expect((await settlements(c, 1, 40_000)).through).toBe(10_000);
    expect(events).toHaveBeenCalledTimes(3);
  });
  it("stops on a stuck cursor instead of crediting the rest of the range", async () => {
    const { c, events } = client();
    events.mockResolvedValue({ events: [], latestLedger: tip, cursor: cursor(32) } as never);
    expect((await settlements(c, 1, 100)).through).toBe(32);
    expect(events).toHaveBeenCalledTimes(2);
  });
});
