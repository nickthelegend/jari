/**
 * "Try again" on the page's own functions, with real payments on Stellar testnet: a split, a limit and a rental.
 * The first try is dropped at the worst moments, and the ledger has to show one payment. Answers from Stellar are real; the
 * test only decides when the page hears them. The owner's computer is a small server here: it says that the agent is online.
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Keypair } from "@stellar/stellar-sdk";
import { TESTNET, ensureFunded, trustUsdc, type Plan } from "@jari/sdk";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

// what a browser keeps when a page is closed
const kept = new Map<string, string>();
vi.stubGlobal("localStorage", { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) });
const { P } = await import("../../src/data/chain");
const seat = await import("../../src/data/seat");
// not there on older versions of the page, which this test has to fail on
const { Dropped = Error } = await import(/* @vite-ignore */ "../../src/data/" + "purchase").catch(() => ({}) as { Dropped?: typeof Error });
const { startSplit } = await import("../../src/data/splits");
type Step = Parameters<Parameters<typeof seat.setLimit>[2]>[0];
type Row = Parameters<typeof seat.setLimit>[0];

const owner = Keypair.random();
const me = seat.wallet().publicKey();
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
let server: Server;
let url = "";
/** The owner's computer waits for this before it answers. */
let online: () => Promise<unknown> = async () => {};
/** One agent for each test that rents, because nobody rents the same one twice at a time. */
const agents: { row: Row; plan: Plan }[] = [];

beforeAll(async () => {
  await ensureFunded(P.chain, owner.publicKey());
  await trustUsdc(P.chain, owner);
  const cards: Row["card"][] = [];
  for (const [i, secs] of [3600, 3600, 20].entries()) {
    const { returnValue: id } = await P.market.listPlan(owner, { provider: owner.publicKey(), token: TESTNET.usdc.sac, name: `Try again test ${i}`, callsPerPeriod: 20, pricePerPeriod: 1_000_000n, periodSecs: BigInt(secs), resale: false, wholesalePerCall: 0n, royaltyBps: 0 } as any);
    cards.push({ id: `agent${i}`, name: `Agent ${i}`, job: "", state: "online", unitPrice: "10000", plans: [{ id: String(id), every: "hour" }], seats: { total: 3, taken: 0 }, edits: false, placeholder: "" } as any);
  }
  await P.split!.allow(owner, BigInt(cards[0].plans[0].id), 2);
  const info = { jari: 1, owner: owner.publicKey(), name: "Test", market: P.market.id, token: TESTNET.usdc.sac, agents: cards };
  server = createServer(async (_q, res) => {
    await online();
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(info));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  for (const card of cards) agents.push({ row: { owner: { address: owner.publicKey(), name: "Test", url, here: false, listed: true, info }, card } as any, plan: await P.market.plan(BigInt(card.plans[0].id)) });
  await seat.readyWallet(50_000_000n, () => {});
}, 240_000);
afterAll(() => void (server.closeAllConnections(), server.close()));
afterEach(() => (vi.restoreAllMocks(), (online = async () => {})));

/** One press. Dropped, it stops at its next step, as the page's `useRun` does it. */
function press() {
  let gone = false;
  return { drop: () => (gone = true), step: (_: Step) => { if (gone) throw new Dropped("A newer try has taken over"); } };
}
/** The next call waits: before it asks, or with the answer in its hand. */
function hold(on: any, name: string, when: "asking" | "answered" = "asking", only: (...a: any[]) => boolean = () => true) {
  let open!: () => void;
  let there!: () => void;
  const [gate, reached] = [new Promise<void>((r) => (open = r)), new Promise<void>((r) => (there = r))];
  const real = on[name].bind(on);
  let used = false;
  vi.spyOn(on, name).mockImplementation(async (...a: any[]) => {
    if (used || !only(...a)) return real(...a);
    used = true;
    const early = when === "answered" ? await real(...a) : undefined;
    there();
    await gate;
    return when === "answered" ? early : real(...a);
  });
  return { open, reached };
}

const kinds = {
  split: {
    buy: (step: (s: Step) => void, i = 0) => startSplit(agents[i].row, agents[i].plan, 1, 2, step),
    paid: async (_ = 0) => (await P.split!.mine(me)).length,
  },
  limit: {
    buy: (step: (s: Step) => void, i = 0) => seat.setLimit(agents[i].row, "0.10", step).then((l) => l.channel),
    paid: async (_ = 0) => (await P.market.channels(Array.from({ length: Number(await P.market.channelCount()) }, (_, i) => i))).filter((c) => c.payer === me).length,
  },
  rental: {
    buy: (step: (s: Step) => void, i = 0) => seat.subscribe(agents[i].row, agents[i].plan, 1, step),
    paid: async (i = 0) => (await P.market.allSubs()).filter((s) => s.subscriber === me && s.plan === agents[i].plan.id).length,
  },
};

describe.each(Object.keys(kinds) as (keyof typeof kinds)[])("%s", (kind) => {
  const { buy, paid } = kinds[kind];

  it("the first one lands while the second gets its wallet ready: paid once", async () => {
    const before = await paid(0);
    const [a, b] = [press(), press()];
    const heard = hold(P.chain.server, "getTransaction");
    const first = buy(a.step, 0).catch((e: Error) => e);
    await heard.reached; // sent, and the ledger's answer is still out
    a.drop();
    const wallet = hold(P.chain, "read", "asking", (_id, fn) => fn === "balance");
    const second = buy(b.step, 0);
    await Promise.race([wallet.reached, sleep(4000)]);
    heard.open();
    expect(await first).toBeInstanceOf(Error);
    wallet.open();
    await second;
    expect((await paid(0)) - before).toBe(1);
  }, 120_000);

  it("the first one lands right after the second's last look: paid once", async () => {
    const i = kind === "rental" ? 1 : 0;
    const before = await paid(i);
    const [a, b] = [press(), press()];
    const sending = hold(P.chain.server, "sendTransaction");
    const first = buy(a.step, i).catch((e: Error) => e);
    await sending.reached; // signed, and on its way out
    a.drop();
    // the last look: who has a seat, or whether the agent is online
    let look: { open: () => void; reached: Promise<void> };
    if (kind === "rental") look = hold(P.market, "allSubs", "answered");
    else {
      let open!: () => void;
      const gate = new Promise<void>((r) => (open = r));
      look = { open, reached: new Promise<void>((there) => (online = () => (there(), gate))) };
    }
    const second = buy(b.step, i);
    await Promise.race([look.reached, sleep(4000)]);
    sending.open();
    expect(await first).toBeInstanceOf(Error);
    look.open();
    await second;
    expect((await paid(i)) - before).toBe(1);
  }, 120_000);

  it("pressed again on purpose after a success: paid again", async () => {
    const i = kind === "rental" ? 2 : 0;
    const before = await paid(i);
    const first = Date.now();
    await buy(press().step, i);
    if (kind === "rental") {
      await buy(press().step, i); // it runs: there is nothing to buy a second time
      expect((await paid(i)) - before).toBe(1);
      await sleep(Math.max(0, first + 32_000 - Date.now()));
    }
    await buy(press().step, i);
    expect((await paid(i)) - before).toBe(2);
  }, 150_000);
});

it("nobody can say for a minute and a half what became of a split: the same button again finds it", async () => {
  const before = await kinds.split.paid();
  // the ledger can't be asked, and the clock runs ahead, so that nobody has to wait for the minute and a half
  const [clock, t0] = [Date.now.bind(Date), Date.now()];
  vi.spyOn(Date, "now").mockImplementation(() => t0 + 20 * (clock() - t0));
  const spy = vi.spyOn(P.chain.server, "getTransaction").mockRejectedValue(new Error("Failed to fetch"));
  await expect(kinds.split.buy(press().step)).rejects.toMatchObject({ detail: { unsure: true } });
  spy.mockRestore();
  vi.mocked(Date.now).mockRestore();
  await kinds.split.buy(press().step);
  expect((await kinds.split.paid()) - before).toBe(1);
}, 120_000);

it("the page is closed while a limit is being set: the next page finds it and can use it", async () => {
  const before = await kinds.limit.paid();
  const a = press();
  const heard = hold(P.chain.server, "getTransaction");
  const first = seat.setLimit(agents[1].row, "0.05", a.step).catch((e: Error) => e);
  await heard.reached;
  vi.resetModules();
  const next = await import("../../src/data/seat");
  let limit;
  for (let i = 0; i < 10 && !limit; i++) {
    await sleep(2000);
    await next.refreshLimits();
    const saved = JSON.parse(kept.get("jari.seat.v1")!) as { limits: { deposit: string; seed: string; channel: string }[] };
    limit = saved.limits.find((l) => l.deposit === "500000");
  }
  expect(limit?.seed).toMatch(/^[0-9a-f]{64}$/);
  const back = await next.takeBackAlone(limit!.channel).then(() => P.market.channel(BigInt(limit!.channel)));
  expect(back).toMatchObject({ payer: me, status: "Closing", deposit: 500_000n });
  expect((await kinds.limit.paid()) - before).toBe(1);
  a.drop();
  heard.open();
  await first;
}, 120_000);
