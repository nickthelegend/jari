/**
 * Programs for money on Stellar testnet: a new owner, a new person, real test USDC, and real programs in this computer's
 * sandbox. Nothing is stubbed. About a minute and a half.
 */
import type { AddressInfo } from "node:net";
import { resolve } from "node:path";
import { Keypair } from "@stellar/stellar-sdk";
import { RUNS, TESTNET, ask, buyUsdc, closeChannel, commit, commitPublicKeyHex, connect, ensureFunded, jobPapers, jobsRecord, marketBooks, nodeInfo, toUnits, trustUsdc, type AnswerEvent, type Payer } from "@jari/sdk";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { findAgents, makeAgent, type Agent } from "../../src/agents.js";
import { Desk } from "../../src/desk.js";
import { REPO } from "../../src/files.js";
import { Owner } from "../../src/owner.js";
import { Runner } from "../../src/runner.js";
import { sandbox } from "../../src/sandbox.js";
import { serve } from "../../src/server.js";
import { deployment } from "../../src/start.js";
import { Weights } from "../../src/weights.js";

const c = connect(deployment());
const { chain, market } = c;
const [owner, me] = [Keypair.random(), Keypair.random()];
const [file] = findAgents([resolve(REPO, "agents/runner")]);
const runner = makeAgent(file, { runner: new Runner(null, false) } as Parameters<typeof makeAgent>[1]);
/** An owner who says that fifty seconds have gone by, at once. */
const liar: Agent = {
  ...runner, id: "liar", name: "Liar", runs: { limits: RUNS, with: [] }, state: () => ({ state: "online" }),
  async *run() {
    for (let n = 1; n <= 50; n++) yield { type: "second", n };
    yield { type: "exit", code: 0, secs: 50 };
  },
};
const PRICE = file.unitPrice;
let desk: Desk;
let server: ReturnType<typeof serve>;
let url: string;

type Metered = Extract<Payer, { channel: string }>;
async function limit(agent: string, usdc: string): Promise<Metered> {
  const commitKey = Keypair.random();
  const tx = await market.openChannel(me, { payee: owner.publicKey(), token: TESTNET.usdc.sac, deposit: toUnits(usdc), commitKey: commitPublicKeyHex(commitKey), plan: BigInt(desk.owner.plans(agent).hour!), pricePerCall: PRICE, refundWait: 3600n });
  return { channel: String(tx.returnValue), commitKey, unitPrice: PRICE, calls: 0 };
}
const program = async (payer: Metered, p: object, agent = "runner") => {
  const events: AnswerEvent[] = [];
  const a = ask({ url, info: await nodeInfo(url), agent, text: JSON.stringify(p), payer, bySecond: true, onEvent: (e) => events.push(e), onSigned: (s) => (payer.calls = s.calls) });
  return { ...(await a.done), events };
};

beforeAll(async () => {
  if (!sandbox().kind) throw new Error("this computer has no sandbox, so no program can run here");
  await Promise.all([owner, me].map((k) => ensureFunded(chain, k.publicKey())));
  await Promise.all([trustUsdc(chain, owner), buyUsdc(chain, me, toUnits("5"))]);
  const o = new Owner(c, owner, { name: "Test owner", endpoint: "", runByTeam: false, say: () => {} });
  await o.open();
  desk = new Desk(c, o, [runner, liar], () => {});
  server = serve(desk, new Weights());
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  for (const a of [runner, liar]) await o.sell(a);
}, 240_000);
afterAll(async () => {
  await desk?.leave();
  server?.close();
  await desk?.owner.home.leave().catch(() => {});
}, 120_000);

describe("a program for money", () => {
  let used: Metered;
  it("is paid by the second, inside one limit, and both sides sign what it cost", async () => {
    used = await limit("runner", "0.005");
    const r = await program(used, { files: { "a.js": "console.log(6 * 7); setTimeout(() => process.exit(4), 2400)" }, run: "node a.js" });
    expect(r).toMatchObject({ agreed: true, text: "42\n", receipt: { ending: "finished", units: 3, cost: String(3n * PRICE), exit: { code: 4 }, signed: { unit: "second", due: 3 } } });
    expect(r.receipt.secs).toBeGreaterThan(2.3);
  }, 120_000);
  it("ends where the limit ends", async () => {
    // 10 seconds are paid for, 3 are used
    const r = await program(used, { files: {}, run: "echo a; sleep 30" });
    expect(r).toMatchObject({ agreed: true, text: "a\n", receipt: { ending: "limit", units: 7, total: String(10n * PRICE) } });
    expect(r.receipt.exit).toBeUndefined();
  }, 60_000);
  it("comes back on Stellar as what was signed and what wasn't used", async () => {
    const one = await limit("runner", "0.01");
    const r = await program(one, { files: {}, run: "sleep 30", secs: 2 });
    expect(r).toMatchObject({ agreed: true, receipt: { ending: "killed", exit: { code: null, killed: "time" } } });
    expect(r.receipt.units).toBeLessThanOrEqual(3);
    const back = await closeChannel(url, commit(one, market.id, one.calls));
    expect(BigInt(back.paid)).toBe(BigInt(r.receipt.units) * PRICE);
    expect(BigInt(back.paid) + BigInt(back.back)).toBe(toUnits("0.01"));
    const rec = await jobsRecord(market.id, owner.publicKey(), "Runner", await marketBooks(c), await jobPapers(url, "runner"), undefined, 0);
    expect(rec).toMatchObject({ hired: 2, done: 1, stopped: 2, silent: 0, failed: 0, unexplained: 0 });
  }, 120_000);
  it("isn't begun when it asks for more than there is, and nothing is signed for it", async () => {
    const one = await limit("runner", "0.01");
    await expect(program(one, { files: {}, run: "true", secs: 61 })).rejects.toThrow("the most is 60");
    await expect(program(one, { files: { "../x": "" }, run: "true" })).rejects.toThrow("isn't a path inside its own folder");
    expect(one.calls).toBe(0);
  }, 60_000);
  it("costs what the payer's own clock says, whatever the owner's says", async () => {
    const one = await limit("liar", "0.05");
    const r = await program(one, { files: {}, run: "true" }, "liar").catch((e: Error) => e);
    expect(one.calls).toBeLessThanOrEqual(3);
    if (!(r instanceof Error)) expect(r.receipt.units).toBeLessThanOrEqual(3);
  }, 120_000);
});
