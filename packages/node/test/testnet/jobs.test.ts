/**
 * An agent's record on Stellar testnet: a new owner, a new person, real test USDC, and an agent that needs no model (it says
 * the text again, word by word). Nothing is stubbed. About a minute and a half.
 */
import type { AddressInfo } from "node:net";
import { Keypair } from "@stellar/stellar-sdk";
import { TESTNET, ask, buyUsdc, closeChannel, commit, commitPublicKeyHex, connect, ensureFunded, jobPapers, jobsRecord, marketBooks, nodeInfo, signReceipt, toUnits, trustUsdc, type JobPapers, type Payer } from "@jari/sdk";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Agent } from "../../src/agents.js";
import { Desk } from "../../src/desk.js";
import { Owner } from "../../src/owner.js";
import { serve } from "../../src/server.js";
import { deployment } from "../../src/start.js";
import { Weights } from "../../src/weights.js";

const c = connect(deployment());
const { chain, market } = c;
const [owner, me] = [Keypair.random(), Keypair.random()];
const PRICE = toUnits("0.0001");
const echo = (id: string, name: string): Agent => ({
  id, name, job: "Says it again", model: { id: "own", name: "Its own rule", runs: "computer" }, unitPrice: PRICE, hour: { price: toUnits("0.01"), calls: 5 }, week: { price: toUnits("0.1"), calls: 50 }, seats: 2, edits: false, placeholder: "", lane: "computer", maxChars: 1000, tools: [],
  here: () => true,
  state: () => ({ state: "online" }),
  async *run(text) {
    if (text === "break") throw new Error("It broke");
    for (const w of text.split(" ")) yield { type: "text", delta: `${w} ` };
  },
});
const agents = [echo("echo", "Echo"), echo("other", "Other")];
let desk: Desk;
let server: ReturnType<typeof serve>;
let url: string;
const TEXT = "one two three four five six seven eight nine ten eleven twelve";

type Metered = Extract<Payer, { channel: string }>;
async function limit(agent: string): Promise<Metered> {
  const commitKey = Keypair.random();
  const tx = await market.openChannel(me, { payee: owner.publicKey(), token: TESTNET.usdc.sac, deposit: toUnits("0.01"), commitKey: commitPublicKeyHex(commitKey), plan: BigInt(desk.owner.plans(agent).hour!), pricePerCall: PRICE, refundWait: 3600n });
  return { channel: String(tx.returnValue), commitKey, unitPrice: PRICE, calls: 0 };
}
const say = async (payer: Metered, text = TEXT, agent = "echo") => {
  const r = await ask({ url, info: await nodeInfo(url), agent, text, payer }).done;
  payer.calls = r.signed!.calls;
  return r;
};
const record = async (papers?: JobPapers, name = "Echo") => jobsRecord(market.id, owner.publicKey(), name, await marketBooks(c), papers ?? (await jobPapers(url, "echo")), undefined, 0);
const close = (p: Metered, never = false) => closeChannel(url, commit(p, market.id, p.calls), never ? { commitKey: p.commitKey, market: market.id } : undefined);

beforeAll(async () => {
  await Promise.all([owner, me].map((k) => ensureFunded(chain, k.publicKey())));
  await Promise.all([trustUsdc(chain, owner), buyUsdc(chain, me, toUnits("5"))]);
  const o = new Owner(c, owner, { name: "Test owner", endpoint: "", runByTeam: false, say: () => {} });
  await o.open();
  desk = new Desk(c, o, agents, () => {});
  server = serve(desk, new Weights());
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  for (const a of agents) await o.sell(a);
}, 240_000);
afterAll(async () => {
  await desk?.leave();
  server?.close();
  await desk?.owner.home.leave().catch(() => {});
});

describe("the record of an agent that does jobs", () => {
  let used: Metered;
  it("has a receipt for a job, signed by both, that says nothing of what was asked", async () => {
    used = await limit("echo");
    const r = await say(used);
    expect(r).toMatchObject({ agreed: true, receipt: { ending: "finished", words: 12, units: 2 } });
    const papers = await jobPapers(url, "echo");
    expect(papers.receipts).toHaveLength(1);
    expect(papers.receipts[0]).toMatchObject({ job: r.receipt.job, due: 2, units: 2, total: String(2n * PRICE), seen: { by: used.commitKey.publicKey() } });
    const said = JSON.stringify(papers);
    for (const secret of ["eleven", r.receipt.questionHash, r.receipt.answerHash, r.receipt.blind!]) expect(said).not.toContain(secret);
    expect(await record()).toMatchObject({ hired: 1, payers: 0, paid: 0n, done: 1, both: 1, silent: 0, unexplained: 0 });
  }, 120_000);

  it("says when the agent failed, and when it turned somebody away: once, however often they try", async () => {
    await expect(say(used, "break")).rejects.toThrow("It broke");
    desk.switch("echo", false);
    for (let i = 0; i < 3; i++) await expect(say(used)).rejects.toThrow("Its owner switched it off");
    desk.switch("echo", true);
    expect(await record()).toMatchObject({ done: 1, failed: 1, refused: 1 });
  }, 60_000);

  it("won't take a limit that was set for another agent", async () => {
    await expect(say(used, TEXT, "other")).rejects.toThrow("That limit was set for Echo. Set one for Other.");
  });

  it("takes no signature from somebody who didn't pay", async () => {
    const [r] = (await jobPapers(url, "echo")).receipts.filter((x) => !x.seen);
    const post = (k: Keypair) => fetch(`${url}/jobs/seen`, { method: "POST", body: JSON.stringify({ job: r.job, by: k.publicKey(), sig: signReceipt(k, market.id, r) }) }).then((x) => x.status);
    expect(await post(me)).toBe(401);
  });

  it("gives a limit nobody used back at once, and doesn't hold it against the agent", async () => {
    const [idle, quiet] = [await limit("echo"), await limit("echo")];
    expect(await close(idle, true)).toMatchObject({ paid: "0", back: String(toUnits("0.01")) });
    await close(quiet);
    expect(await record()).toMatchObject({ hired: 3, silent: 1 });
  }, 120_000);

  it("an owner who keeps the receipts back looks worse, not better", async () => {
    expect(await close(used)).toMatchObject({ paid: String(2n * PRICE) });
    expect(await record()).toMatchObject({ paid: 2n * PRICE, unexplained: 0, silent: 1 });
    const papers = await jobPapers(url, "echo");
    expect(await record({ ...papers, receipts: [] })).toMatchObject({ done: 0, unexplained: 1, silent: 1 });
    expect(await record({ ...papers, receipts: papers.receipts.map((r) => ({ ...r, ending: "finished" as const })) })).toMatchObject({ done: 1, failed: 0, refused: 0 });
  }, 60_000);
});
