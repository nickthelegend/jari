/**
 * The trader with "No gain, no rent": against the live gain, record and bond contracts on Stellar testnet, with real test USDC and
 * throwaway accounts. The first part takes about two minutes. `RUN_LONG=1` adds the rents and the time when nobody can reach the
 * contract: an agent can be rented ten minutes after its first call through it, and a rent goes back once the calls before it have
 * their results, so that takes two hours.
 *
 * `GAIN_WASM=<file>` puts a copy of that file on testnet for this run alone.
 */
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Address, Keypair, Operation } from "@stellar/stellar-sdk";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Chain, GainClient, buyUsdc, checkCall, connect, ensureFunded, readAgent, recallCalls, sv, toUnits, tokenBalance, type RentalId } from "@jari/sdk";
import { Prices, Store, Trader, floorOf, followTrend, type Agent, type Parts } from "../../src/index.js";

const d = JSON.parse(readFileSync(new URL("../../../../deployments/testnet.json", import.meta.url), "utf8"));
const c = connect(d);
const [chain, record] = [c.chain, c.record!];
const usdc: string = d.tokens.usdc;
const file = process.env.GAIN_WASM;
const [owner, payer] = [Keypair.random(), Keypair.random()];
const renters = Array.from({ length: 5 }, () => Keypair.random());
const LONG = Boolean(process.env.RUN_LONG);
const root = mkdtempSync(join(tmpdir(), "jari-gain-net-"));
const said: string[] = [];
const MINUTE = 60 / 3600;
/** Due every half minute, so a test doesn't wait for the hour. For a minute: as long as it takes to be over within the test. */
const agent: Agent = { name: "careful", every: 30, offset: 0, hold: 1_800, sizePct: 10, gain: [{ hours: MINUTE, price: 0.1 }], decide: async (p) => followTrend(await p.recent()) };
/** Seals nothing, and isn't offered: it only finishes what is there. */
const quiet: Agent = { ...agent, every: 86_400, gain: [] };
const offer = { secs: 60, price: toUnits("0.1"), floor: floorOf(agent, MINUTE) };
let gain: GainClient;
const parts = (client = gain): Parts => ({
  record, prices: new Prices(chain, d.contracts.record.feed), store: new Store(join(root, "a")), owner: owner.publicKey(), isHome: async () => true, say: (t) => said.push(t),
  gain: { client, owner },
});
const ref = { contract: record.id, owner: owner.publicKey(), n: 0 };
const seen = async () => (await gain.agent(ref))!;
const book = async () => (await readAgent(chain, ref))!;
const pause = (secs: number) => new Promise((ok) => setTimeout(ok, secs * 1000));
const past = async (secs: number) => {
  while (Date.now() / 1000 < secs + 8) await pause(5);
};
const has = (k: Keypair) => tokenBalance(chain, usdc, k.publicKey());

/** Until every call has its result. */
const opened = async () => {
  for (const t = new Trader(quiet, parts()); (await book()).open.length || (await seen()).done < (await seen()).made; await pause(20)) await t.step();
};

beforeAll(async () => {
  await Promise.all([owner, payer, ...renters].map((k) => ensureFunded(chain, k.publicKey())));
  for (const k of [owner, ...renters]) await buyUsdc(chain, k, toUnits("5"));
  if (c.gain && !file) return void (gain = c.gain);
  if (!file) throw new Error("there is no gain contract in deployments/testnet.json, and GAIN_WASM names no file");
  const wasm = readFileSync(file);
  await chain.submit(payer, Operation.uploadContractWasm({ wasm }), { label: "upload" });
  const made = await chain.submit(payer, Operation.createCustomContract({ address: new Address(payer.publicKey()), wasmHash: createHash("sha256").update(wasm).digest(), salt: randomBytes(32), constructorArgs: [record.id, c.bond!.id, d.contracts.record.feed, usdc].map(sv.address) }), { label: "deploy" });
  gain = new GainClient(chain, Address.fromScVal(made.returnValue).toString());
  console.log(`a copy for this run: ${gain.id}`);
}, 300_000);
afterAll(() => {
  console.log(said.filter((s) => /rental|offered|has to wait|past the contract/.test(s)).join("\n"));
  rmSync(root, { recursive: true, force: true });
});

describe("an agent with no gain, no rent", () => {
  let first: RentalId[] = [];

  it("keeps the record it had: the calls before stay, and the next one goes through the contract", async () => {
    const t = new Trader(agent, parts());
    await t.open(owner);
    await t.step(); // sealed as before, then offered
    expect([(await book()).made, (await seen()).made]).toEqual([1, 0]);
    expect((await seen()).offers).toEqual([offer]);
    await expect(gain.rent(renters[0], { owner: ref.owner, n: 0, offer })).rejects.toMatchObject({ detail: { kind: "gain", name: "NotReady" } });
    await pause(31);
    await t.step();
    const g = await seen();
    expect([(await book()).made, g.made, g.next]).toEqual([2, 1, 2]);
    const [call] = await gain.calls(ref, 0, 1);
    expect((await book()).open[1]).toMatchObject({ index: 1, seal: call.seal, size: call.size, startsAt: call.startsAt, endsAt: call.endsAt });
    expect(g.blind).toBe(call.startsAt);
    // the renters of the other kinds get it as before
    const m = parts().store.outbox().waiting.at(-1)!;
    expect([m.index, m.hash, await checkCall(chain, m)]).toEqual([1, call.seal, null]);
  }, 240_000);

  it("its record is rebuilt from transactions alone, whichever contract they were sent to", async () => {
    const { calls, proven } = await recallCalls(chain, ref, []);
    expect([calls.length, proven]).toEqual([2, true]);
  }, 60_000);

  it.runIf(LONG)("five people who rent it at the same moment all get in, each with one transaction", async () => {
    await past((await seen()).blind);
    const at = async (k: Keypair) => BigInt((await chain.server.getAccount(k.publicKey())).sequenceNumber());
    const before = await Promise.all(renters.map(at));
    const had = await Promise.all(renters.map(has));
    const got = await Promise.all(renters.map((k) => gain.rent(k, { owner: ref.owner, n: 0, offer })));
    expect(got.map((r) => r.returnValue)).toEqual([0, 0, 0, 0, 0]);
    // a try that the ledger threw out would have used up a number too
    expect((await Promise.all(renters.map(at))).map((x, i) => x - before[i])).toEqual([1n, 1n, 1n, 1n, 1n]);
    expect((await Promise.all(renters.map(has))).map((x, i) => had[i] - x)).toEqual(Array(5).fill(offer.price));
    console.log(`rented in ledgers ${got.map((r) => r.ledger).join(", ")}`);
    first = renters.map((k) => ({ who: k.publicKey(), k: 0 }));
    expect((await gain.rentalsOf(ref)).ids.map((i) => i.who).sort()).toEqual(first.map((i) => i.who).sort());
    expect(await gain.mine(renters[0].publicKey())).toMatchObject([{ ...first[0], owner: ref.owner, n: 0, offer, earned: null }]);
  }, 1_200_000);

  it.runIf(LONG)("the contract refuses a call in the middle of that: it is sealed directly, and none is missed", async () => {
    // a mistake of the owner's: the contract now looks for the agent's key in the bond, which doesn't have it
    await gain.offer(payer, owner, { n: 0, bonded: true, offers: [offer] });
    await pause(31);
    await new Trader(agent, parts()).step();
    expect([(await book()).made, (await seen()).made]).toEqual([3, 1]);
    expect(said.some((s) => /has to wait: .*NotFound/.test(s))).toBe(true);
    expect(said.some((s) => s.startsWith("sealed call 2, past the contract"))).toBe(true);
  }, 240_000);

  it.runIf(LONG)("over, but a call from before still waits: nobody is paid yet, nobody hears of a trouble, and the owner's mistake is put right", async () => {
    await past((await gain.rental(first[0]))!.endsAt);
    const had = await Promise.all(renters.map(has));
    await new Trader(quiet, parts()).step();
    expect((await gain.rentals(first)).map((x) => x!.earned)).toEqual(Array(5).fill(null));
    expect(await Promise.all(renters.map(has))).toEqual(had);
    expect(parts().store.rents()!.ids).toHaveLength(5);
    expect(said.filter((s) => /rental .*has to wait|has to wait: .*Running/.test(s))).toEqual([]);
    expect((await seen()).bonded).toBe(false);
  }, 240_000);

  it.runIf(LONG)("once it has its result, all five rents go back without anybody asking", async () => {
    const had = await Promise.all(renters.map(has));
    await opened();
    expect(await book()).toMatchObject({ made: 3, missed: 0, finished: 3 });
    await new Trader(quiet, parts()).step();
    expect((await gain.rentals(first)).map((x) => x!.earned)).toEqual(Array(5).fill(false));
    expect((await Promise.all(renters.map(has))).map((x, i) => x - had[i])).toEqual(Array(5).fill(offer.price));
    if (file) expect(await tokenBalance(chain, usdc, gain.id)).toBe(0n); // the real one holds other people's rents too
    expect(parts().store.rents()!.ids).toEqual([]);
    await expect(gain.settle(payer, first[0], 1)).rejects.toMatchObject({ detail: { kind: "gain", name: "Settled" } });
  }, 5_400_000);

  it.runIf(LONG)("the contract can't be reached at all: the calls go on, and a gap ends with the next call through it", async () => {
    // its own way to testnet leads nowhere; everything else has the usual one
    const gone = new GainClient(new Chain({ rpcUrl: "http://127.0.0.1:9", readAccount: payer.publicKey() }), gain.id);
    await new Trader(agent, parts(gone)).step();
    expect([(await book()).made, (await seen()).made]).toEqual([4, 1]);
    await pause(31);
    await new Trader(agent, parts()).step();
    const g = await seen();
    expect([(await book()).made, g.made, g.next]).toEqual([5, 2, 5]);
    await past(g.blind);
    // it can be rented again
    const id = { who: renters[0].publicKey(), k: (await gain.rent(renters[0], { owner: ref.owner, n: 0, offer })).returnValue };
    expect(id.k).toBe(1);
    await opened();
    expect(await book()).toMatchObject({ made: 5, missed: 0 });
    // no call started in it, so it goes back
    expect((await gain.rental(id))!.earned).toBe(false);
  }, 10_800_000);
});

describe("the switch", () => {
  it("an agent that nobody named stays away from the contract. Named, it is offered. Taken out again, it isn't, and goes on through it", async () => {
    const day: Agent = { ...agent, name: "daily", every: 86_400, offset: (Math.floor(Date.now() / 1000) + 43_200) % 86_400, gain: [{ hours: 24, price: 0.1 }] }; // no call is due now
    const at = (off: boolean) => new Trader(day, { ...parts(), store: new Store(join(root, "b")), gain: { client: gain, owner, off } });
    const r = await at(true).open(owner);
    await at(true).step();
    expect(await gain.agent(r)).toBeNull();
    await at(false).step();
    expect((await gain.agent(r))!.offers).toEqual([{ secs: 86_400, price: toUnits("0.1"), floor: floorOf(day, 24) }]);
    await at(true).step();
    expect(await gain.agent(r)).toMatchObject({ offers: [], made: 0 });
    // its next call is sealed through the contract all the same
    await new Trader({ ...day, offset: (Math.floor(Date.now() / 1000) - 5) % 86_400 }, { ...parts(), store: new Store(join(root, "b")), gain: { client: gain, owner, off: true } }).step();
    expect((await gain.agent(r))!.made).toBe(1);
  }, 240_000);
});
