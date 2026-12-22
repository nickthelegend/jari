/** A shared subscription on Stellar testnet from start to end, with throwaway wallets and Circle's test USDC. */
import { readFileSync } from "node:fs";
import { Keypair } from "@stellar/stellar-sdk";
import { beforeAll, describe, expect, it } from "vitest";
import { TESTNET, buyUsdc, connect, ensureFunded, partOf, seatHolds, tokenBalance, trustUsdc, type SplitClient, type Submitted } from "../../src/index.js";

const d = JSON.parse(readFileSync(new URL("../../../../deployments/testnet.json", import.meta.url), "utf8"));
const { chain, market, split } = connect(d);
const s = split as SplitClient;
const [provider, ana, ben, cho, dev] = Array.from({ length: 5 }, () => Keypair.random());
const usdc = (k: Keypair) => tokenBalance(chain, TESTNET.usdc.sac, k.publicKey());
const PRICE = 1_000_000n; // 0.10 USDC a week
const said = (what: string, r: Submitted) => console.log(`${what}: ${r.hash}`);
const now = () => Math.floor(Date.now() / 1000);
let plan: bigint;

beforeAll(async () => {
  for (const k of [provider, ana, ben, cho, dev]) await ensureFunded(chain, k.publicKey());
  await trustUsdc(chain, provider);
  for (const k of [ana, ben, cho, dev]) await buyUsdc(chain, k, 200_0000000n);
  const p = await market.listPlan(provider, { provider: provider.publicKey(), token: TESTNET.usdc.sac, name: "Split test weekly", callsPerPeriod: 500, pricePerPeriod: PRICE, periodSecs: 604_800n, resale: false, wholesalePerCall: 0n, royaltyBps: 0 } as any);
  plan = p.returnValue;
}, 300_000);

describe("three people share four weeks", () => {
  let id: bigint;
  const part = partOf(PRICE, 4, 3);
  it("only after the provider allows it", async () => {
    expect(await s.allowed(plan)).toBe(0);
    await expect(s.start(ana, { plan, periods: 4, seats: 3, until: now() + 3600 })).rejects.toMatchObject({ detail: { name: "BadSeats" } });
    said("allow", await s.allow(provider, plan, 3));
    expect(await s.allowed(plan)).toBe(3);
  }, 120_000);

  it("start and join: each pays a third, and the last one starts the subscription", async () => {
    const before = await usdc(ana);
    const r = await s.start(ana, { plan, periods: 4, seats: 3, until: now() + 3600 });
    said("start", r);
    id = r.returnValue;
    expect(before - (await usdc(ana))).toBe(part);
    expect(await s.split(id)).toMatchObject({ state: "waiting", part, seats: 3, votesNeeded: 2, members: [{ address: ana.publicKey(), asks: null }] });
    said("join", await s.join(ben, id));
    await expect(s.join(ben, id)).rejects.toMatchObject({ detail: { name: "AlreadyIn" } });
    said("join, now full", await s.join(cho, id));
    const now3 = (await s.split(id))!;
    expect(now3.state).toBe("running");
    const sub = await market.sub(now3.sub!);
    expect(sub).toMatchObject({ subscriber: s.id, plan, periods: 4, paid: 4n * PRICE });
    expect(seatHolds(now3, sub)).toMatchObject({ running: true, periodsLeft: 3, ifCancelled: PRICE });
    expect((await s.mine(ben.publicKey())).map((x) => x.id)).toEqual([id]);
  }, 240_000);

  it("a seat is sold, and the money goes to its seller", async () => {
    said("ask", await s.ask(cho, id, 500_000n));
    const [before, seller] = [await usdc(dev), await usdc(cho)];
    await expect(s.buy(dev, id, cho.publicKey(), 400_000n)).rejects.toMatchObject({ detail: { name: "NotForSale" } });
    said("buy", await s.buy(dev, id, cho.publicKey(), 500_000n));
    expect([before - (await usdc(dev)), (await usdc(cho)) - seller]).toEqual([500_000n, 500_000n]);
    expect((await s.split(id))!.members.map((m) => m.address)).toEqual([ana, ben, dev].map((k) => k.publicKey()));
  }, 120_000);

  it("two of three cancel, and all three take an equal share, each alone", async () => {
    const first = await s.vote(ana, id);
    said("vote", first);
    expect(first.returnValue).toBe(false);
    expect((await s.split(id))!.members.map((m) => m.wantsOut)).toEqual([true, false, false]);
    await expect(s.take(ana, id)).rejects.toMatchObject({ detail: { name: "Running" } });
    const second = await s.vote(dev, id);
    said("vote that cancels", second);
    expect(second.returnValue).toBe(true);
    // three of the four weeks hadn't begun
    expect(await s.split(id)).toMatchObject({ state: "cancelled", share: PRICE });
    for (const k of [ben, ana, dev]) {
      const before = await usdc(k);
      const r = await s.take(k, id);
      said("take", r);
      expect([r.returnValue, (await usdc(k)) - before]).toEqual([PRICE, PRICE]);
    }
    await expect(s.take(ben, id)).rejects.toMatchObject({ detail: { name: "AlreadyTaken" } });
    expect((await s.split(id))!.members.every((m) => m.paidBack)).toBe(true);
  }, 240_000);
});

describe("one that doesn't fill", () => {
  it("nobody joins after the deadline, and everybody gets their whole part back", async () => {
    const [a0, b0] = [await usdc(ana), await usdc(ben)];
    const until = now() + 60;
    const r = await s.start(ana, { plan, periods: 2, seats: 3, until });
    said("start, never filled", r);
    const id = r.returnValue;
    said("join, never filled", await s.join(ben, id));
    while (now() < until + 15) await new Promise((ok) => setTimeout(ok, 1000));
    expect((await s.split(id))!.state).toBe("late");
    await expect(s.join(cho, id)).rejects.toMatchObject({ detail: { name: "TooLate" } });
    said("leave", await s.take(ben, id));
    said("leave, the last one", await s.take(ana, id));
    expect([await usdc(ana), await usdc(ben)]).toEqual([a0, b0]);
    expect(await s.split(id)).toBeNull();
  }, 240_000);
});
