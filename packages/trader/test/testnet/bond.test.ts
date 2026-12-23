/**
 * The trader with money behind its calls: against the live bond, record and market contracts on Stellar testnet, with real test USDC
 * and throwaway accounts. Opening a call takes at least 40 minutes, so that part is `RUN_LONG=1`.
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Keypair } from "@stellar/stellar-sdk";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { agentsOf, buyUsdc, checkCall, connect, ensureFunded, readAgent, recallCalls, toUnits, tokenBalance } from "@jari/sdk";
import { Prices, Store, Trader, followTrend, type Agent, type Parts } from "../../src/index.js";

const d = JSON.parse(readFileSync(new URL("../../../../deployments/testnet.json", import.meta.url), "utf8"));
const c = connect(d);
const [chain, record, bond] = [c.chain, c.record!, c.bond!];
const [owner, renter] = [Keypair.random(), Keypair.random()];
const root = mkdtempSync(join(tmpdir(), "jari-bond-net-"));
const said: string[] = [];
const agent: Agent = { name: "careful", every: 30, offset: 0, hold: 1_800, sizePct: 10, stake: 0.5, decide: async (p) => followTrend(await p.recent()) };
let plans: bigint[] = [];
const parts = (): Parts => ({
  record, prices: new Prices(chain, d.contracts.record.feed), store: new Store(join(root, "a")), owner: owner.publicKey(), isHome: async () => true, say: (t) => said.push(t),
  bond: { client: bond, market: c.market, owner, token: d.tokens.usdc, plans: () => plans },
});
const ref = { contract: record.id, owner: owner.publicKey(), n: 0 };
const list = async (price: string) => (await c.market.listPlan(owner, { token: d.tokens.usdc, name: "careful, by the hour", callsPerPeriod: 1, pricePerPeriod: toUnits(price), periodSecs: 3600n, resale: false, wholesalePerCall: 0n, royaltyBps: 0 })).returnValue;

beforeAll(async () => {
  for (const k of [owner, renter]) await ensureFunded(chain, k.publicKey());
  await buyUsdc(chain, renter, toUnits("50"));
}, 120_000);
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe("an agent with money behind it", () => {
  it("is opened through the bond, which is its only signer, and a second start finds it", async () => {
    const t = new Trader(agent, parts());
    expect(await t.open(owner)).toEqual(ref);
    expect(await readAgent(chain, ref)).toMatchObject({ name: "careful", signer: bond.id, made: 0 });
    expect(await bond.agent(ref)).toMatchObject({ operator: t.key.publicKey(), stake: 0n, held: 0n, plans: [], waiting: [] });
    expect(await new Trader(agent, parts()).open(owner)).toEqual(ref);
    expect(await agentsOf(chain, record.id, owner.publicKey())).toHaveLength(1);
  }, 120_000);

  it("seals its call through the bond, and says so when the owner has no USDC for the stake", async () => {
    const p = parts();
    await new Trader(agent, p).step();
    expect(said.some((s) => s.startsWith("Setup required: the owner's wallet has too little USDC"))).toBe(true);
    const [call] = (await bond.agent(ref))!.waiting;
    expect((await readAgent(chain, ref))!.open[0]).toMatchObject({ index: 0, seal: call.seal, endsAt: call.endsAt, openBy: call.openBy });
    const [m] = p.store.outbox().waiting;
    expect(m).toMatchObject({ index: 0, hash: call.seal });
    expect(await checkCall(chain, m)).toBeNull();
  }, 180_000);

  it("keeps the stake and the plans its owner named, and a rental is covered by them", async () => {
    await buyUsdc(chain, owner, toUnits("50"));
    plans = [await list("0.1")];
    await new Trader({ ...agent, every: 86_400 }, parts()).step();
    expect(await bond.agent(ref)).toMatchObject({ stake: 5_000_000n, held: 0n, plans });
    const had = await tokenBalance(chain, d.tokens.usdc, renter.publicKey());
    const sub = (await bond.rent(renter, { owner: owner.publicKey(), n: 0, plan: plans[0], periods: 1 })).returnValue;
    expect(had - (await tokenBalance(chain, d.tokens.usdc, renter.publicKey()))).toBe(1_000_000n);
    expect(await bond.rentals([sub, sub + 1_000_000n])).toEqual([{ owner: owner.publicKey(), n: 0, amount: 1_000_000n }, null]);
    expect(await bond.agent(ref)).toMatchObject({ held: 1_000_000n });
    await expect(bond.settle(renter, sub)).rejects.toMatchObject({ detail: { kind: "bond", name: "Running" } });
    // less than its owner has in it now: what no rental needs goes back
    await new Trader({ ...agent, every: 86_400, stake: 0.05 }, parts()).step();
    expect(await bond.agent(ref)).toMatchObject({ stake: 1_000_000n, held: 1_000_000n });
    await expect(bond.rent(renter, { owner: owner.publicKey(), n: 0, plan: plans[0], periods: 1 })).rejects.toMatchObject({ detail: { kind: "bond", name: "NoCover" } });
  }, 240_000);

  it("its record is rebuilt from transactions alone, though they were sent to the bond", async () => {
    const { calls, proven, events } = await recallCalls(chain, ref, []);
    expect(proven).toBe(true);
    expect([calls.length, events[0].kind]).toEqual([1, "commit"]);
  }, 60_000);

  it.runIf(process.env.RUN_LONG)("a call that somebody opened in the record alone is shown to the bond too, and the rental's money is free again", async () => {
    const p = parts();
    const s = p.store.secrets()[0];
    const [call] = (await bond.agent(ref))!.waiting;
    while (Date.now() / 1000 < call.endsAt || (await p.prices.last()) < call.endsAt) await new Promise((ok) => setTimeout(ok, 20_000));
    await record.reveal(renter, { owner: owner.publicKey(), n: 0, coin: s.coin, up: s.up, salt: s.salt });
    expect((await readAgent(chain, ref))!.open).toEqual([]);
    expect((await bond.agent(ref))!.waiting).toHaveLength(1);
    const quiet = { ...agent, every: 86_400 };
    await new Trader(quiet, p).step();
    expect(await bond.agent(ref)).toMatchObject({ waiting: [], missed: [] });
    while ((await bond.agent(ref))!.held) {
      await new Trader(quiet, parts()).step();
      await new Promise((ok) => setTimeout(ok, 30_000));
    }
    expect(said.some((x) => /is over, and nothing was missed in it/.test(x))).toBe(true);
  }, 7_200_000);
});
