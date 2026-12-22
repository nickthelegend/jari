/**
 * The trader against the live record contract on Stellar testnet, with Reflector's live prices and throwaway accounts.
 * Opening a call takes at least 40 minutes, so that part is `RUN_LONG=1`; the agents that run every day do it too.
 */
import { chmodSync, cpSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Keypair } from "@stellar/stellar-sdk";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { agentsOf, checkCall, connect, ensureFunded, foldEvents, readAgent, readCalls, sealOf, writeNote, type RecordClient } from "@jari/sdk";
import { Prices, Store, Trader, followTrend, type Agent, type Parts } from "../../src/index.js";

const d = JSON.parse(readFileSync(new URL("../../../../deployments/testnet.json", import.meta.url), "utf8"));
const { chain, record } = connect(d);
const r = record as RecordClient;
const prices = new Prices(chain, d.contracts.record.feed);
const owner = Keypair.random();
const root = mkdtempSync(join(tmpdir(), "jari-trader-net-"));
const said: string[] = [];
/** Due every half minute, so a test doesn't wait for the hour. */
const quick: Agent = { name: "quick", every: 30, offset: 0, hold: 1_800, sizePct: 10, decide: async (p) => followTrend(await p.recent()) };
const parts = (dir: string, over: Partial<Parts> = {}): Parts => ({ record: r, prices, store: new Store(join(root, dir)), owner: owner.publicKey(), isHome: async () => true, say: (t) => said.push(t), ...over });
/** The next moment a call is due. */
const due = () => new Promise((ok) => setTimeout(ok, 31_000));

beforeAll(async () => void (await ensureFunded(chain, owner.publicKey())), 60_000);
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe("one agent, from its first start on", () => {
  let t: Trader;
  it("opens its record: its own account sends, and the owner may be sending something else at the same moment", async () => {
    t = new Trader(quick, parts("a"));
    // the owner's server and the trader at once: both land, because only one of them uses the owner's sequence number
    const [ref, note] = await Promise.all([t.open(owner), writeNote(chain, owner, "jari busy", Buffer.from("1"))]);
    expect(ref).toEqual({ contract: r.id, owner: owner.publicKey(), n: 0 });
    expect(note.hash).toMatch(/^[0-9a-f]{64}$/);
    const a = (await readAgent(chain, ref))!;
    expect(a).toMatchObject({ name: "quick", signer: t.key.publicKey(), made: 0, account: 100_000_000_000n, open: [], tooEarly: true });
    // a second start finds it and opens no other
    expect(await new Trader(quick, parts("a")).open(owner)).toEqual(ref);
    expect(await agentsOf(chain, r.id, owner.publicKey())).toHaveLength(1);
  }, 120_000);

  it("the salt is on the disk before the commit is sent, and a lost reply doesn't lose or repeat the call", async () => {
    const p = parts("a");
    // the real contract and the real transaction; only the program that sent it stops before it hears the answer
    const stops = Object.create(r) as RecordClient;
    let onDisk = false;
    stops.commit = async (key, c) => {
      onDisk = new Store(join(root, "a")).secrets().some((s) => s.seal === c.seal);
      await r.commit(key, c);
      throw new Error("stopped");
    };
    await expect(new Trader(quick, { ...p, record: stops }).step()).rejects.toThrow("stopped");
    expect(onDisk).toBe(true);
    // started again: call 0 is there, its message is lined up, and nobody sealed it twice
    const again = new Trader({ ...quick, every: 86_400 }, p);
    await again.step();
    const { calls, proven } = await readCalls(chain, { contract: r.id, owner: owner.publicKey(), n: 0 });
    expect(calls.map((c) => [c.index, c.state, c.sizePct])).toEqual([[0, "sealed", 10]]);
    expect(proven).toBe(true);
    const [m] = p.store.outbox().waiting;
    expect(m).toMatchObject({ v: 1, agent: "quick", index: 0, hash: calls[0].seal, commitTx: calls[0].commitTx, size: "10000000000" });
    expect(sealOf({ ...m.record, index: 0, coin: m.coin, up: m.up, salt: m.salt })).toBe(m.hash);
    expect(m.startsAt - m.committedAt).toBeGreaterThan(300);
    expect(await checkCall(chain, m)).toBeNull();
    expect(await checkCall(chain, { ...m, up: !m.up })).toMatch(/hash doesn't match/);
    expect(await checkCall(chain, { ...m, size: "1" })).toMatch(/aren't the ones on chain/);
  }, 180_000);

  it("another computer with a copy of the folder goes on at the next number", async () => {
    cpSync(join(root, "a"), join(root, "b"), { recursive: true });
    await due();
    const p = parts("b");
    await new Trader(quick, p).step();
    const a = (await readAgent(chain, { contract: r.id, owner: owner.publicKey(), n: 0 }))!;
    expect(a.made).toBe(2);
    expect(a.open.map((c) => c.index)).toEqual([0, 1]);
    expect(p.store.outbox().waiting.map((m) => m.index)).toEqual([0, 1]);
    // it can open both: the first was sealed by the other copy, before this one was made
    for (const c of a.open) expect(p.store.secrets().some((s) => s.seal === c.seal)).toBe(true);
    expect(foldEvents(p.store.events())).toBe(a.chain);
  }, 180_000);

  it("a folder that can't be written stops new calls, and says so", async () => {
    await due();
    const p = parts("b");
    chmodSync(p.store.dir, 0o500);
    await expect(new Trader(quick, p).step()).rejects.toThrow(/^IT SEALS NOTHING NEW: .*EACCES/);
    chmodSync(p.store.dir, 0o700);
    expect((await readAgent(chain, { contract: r.id, owner: owner.publicKey(), n: 0 }))!.made).toBe(2);
  }, 120_000);

  it("when the wallet lives elsewhere it seals nothing, and stays until its own calls are opened", async () => {
    await due();
    said.length = 0;
    const left = new Trader(quick, parts("a", { isHome: async () => false }));
    expect(await left.step()).toBe(true);
    expect(left.away).toBe(true);
    expect(said).toEqual(["the owner's wallet runs somewhere else now, so nothing new is sealed here"]);
    expect((await readAgent(chain, { contract: r.id, owner: owner.publicKey(), n: 0 }))!.made).toBe(2);
    // a computer that sealed none of the open calls has nothing to wait for
    mkdirSync(join(root, "c"));
    writeFileSync(join(root, "c/agent.secret"), readFileSync(join(root, "a/agent.secret")), { mode: 0o600 });
    expect(await new Trader(quick, parts("c", { isHome: async () => false })).step()).toBe(false);
  }, 120_000);

  it.runIf(process.env.RUN_LONG)("opens both calls when they end, and the account is what the prices say", async () => {
    const p = parts("b");
    const t = new Trader({ ...quick, every: 86_400 }, p);
    const ref = { contract: r.id, owner: owner.publicKey(), n: 0 };
    for (let a = await readAgent(chain, ref); a!.open.length; a = await readAgent(chain, ref)) {
      await t.step();
      await new Promise((ok) => setTimeout(ok, 20_000));
    }
    const { calls, proven } = await readCalls(chain, ref, p.store.events());
    expect(proven).toBe(true);
    let account = 100_000_000_000n;
    for (const c of calls.reverse()) {
      expect(c.state).toBe("opened");
      const move = (c.endPrice! / c.startPrice! - 1) * (c.up ? 1 : -1);
      expect(Number(c.result)).toBeCloseTo(Number(c.size) * (move - 0.001), -3);
      expect((account += c.result!)).toBe(c.account);
    }
  }, 3_600_000);
});
