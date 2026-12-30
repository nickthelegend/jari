/**
 * Live: an agent hires two others and pays them out of its own budget contract on Stellar. A new owner on this computer has
 * the Foreman, two agents that need no model, and a Runner that the Foreman must not touch. The Foreman's model is a script,
 * so this costs no AI money; what it decides is what a model would write. Real test USDC, about two minutes.
 */
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { homedir } from "node:os";
import { join } from "node:path";
import { Keypair } from "@stellar/stellar-sdk";
import { connect, ensureFunded, hiresOf, toUnits, trustUsdc, type HireTree } from "@jari/sdk";
import { Claude, Desk, Owner, REPO, Runner, Spend, Weights, deployment, findAgents, makeAgent, serve, type Agent, type RunEvent } from "@jari/node";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Buyer } from "../../src/buyer.js";
import { Purse } from "../../src/hirer.js";

const own = mkdtempSync(join(homedir(), ".jari-test-"));
process.env.JARI_LOCAL_DIR = own;
const c = connect(deployment());
const owner = Keypair.random();

/** Calls the Foreman's tool with this, and then says what came back. */
class Script extends Claude {
  next: object = {};
  system = "";
  override get ready() {
    return true;
  }
  override async *run(...[, system, tools, , , job]: Parameters<Claude["run"]>): AsyncGenerator<RunEvent> {
    this.system = system;
    yield { type: "text", delta: "Two parts, both at once." };
    const came = await tools[0].run(JSON.stringify(this.next), job).catch((e: Error) => `refused: ${e.message}`);
    if (!job.signal.aborted) yield { type: "text", delta: ` ${came as string}` };
  }
}
const claude = new Script(new Spend(join(own, "spend.json"), 2));
const plain = (id: string, name: string, ms: number, answer: (text: string) => string): Agent => ({
  id, name, job: `${name} says it back`, edits: false, model: { id: "own", name: "Its own rule", runs: "computer" }, unitPrice: toUnits("0.0001"), hour: { price: toUnits("0.01"), calls: 5 }, week: { price: toUnits("0.1"), calls: 50 }, seats: 2, placeholder: "", lane: "api", maxChars: 8000, tools: [],
  here: () => true,
  state: () => ({ state: "online" }),
  async *run(text, signal) {
    for (const w of answer(text).split(/(?<=\s)/)) {
      if (signal.aborted) return;
      yield { type: "text", delta: w };
      if (ms) await new Promise((r) => setTimeout(r, ms));
    }
  },
});
const file = (id: string) => findAgents([join(REPO, "agents", id)])[0];
const purses: Purse[] = [];
const engines = { claude, runner: new Runner(null, false), hirer: { purse: (id: string) => (purses.push(new Purse(c, id)), purses.at(-1)!), owner: () => owner.publicKey() } } as unknown as Parameters<typeof makeAgent>[1];
const foreman = makeAgent(file("foreman"), engines);
const agents = [foreman, makeAgent(file("runner"), engines), plain("loud", "Loud", 0, (t) => t.toUpperCase()), plain("slow", "Slow", 200, () => "word ".repeat(400))];
let desk: Desk;
let server: ReturnType<typeof serve>;
let here: string;
let person: Buyer;
const id = (name: string) => `${name}@${owner.publicKey().slice(0, 6)}`;
/** The person's side: a limit, a question, and the money back. */
async function ask(goal: string, ms = 120_000) {
  const all = await person.list();
  const a = all.find((x) => x.owner === owner.publicKey() && x.card.id === "foreman")!;
  await person.setLimit(a.id, "0.30");
  const run = await person.ask(a.id, goal);
  const r = await person.read(run, ms);
  return { run, a, r };
}
const last = async () => (await hiresOf(here))[0];

beforeAll(async () => {
  await ensureFunded(c.chain, owner.publicKey());
  await trustUsdc(c.chain, owner);
  const o = new Owner(c, owner, { name: "Test owner", endpoint: "", runByTeam: false, say: () => {} });
  await o.open();
  desk = new Desk(c, o, agents, () => {});
  server = serve(desk, new Weights());
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  here = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  person = new Buyer(c, join(own, "person"), () => here);
  await Promise.all([foreman.open!(here, () => {}), person.connect("1.00", () => {})]);
}, 240_000);
afterAll(async () => {
  await desk?.leave();
  server?.closeAllConnections();
  server?.close();
  await desk?.owner.home.leave().catch(() => {});
  rmSync(own, { recursive: true, force: true });
}, 120_000);

describe("the Foreman, on testnet", () => {
  let names: { loud: string; slow: string };
  it("has a budget contract with its owner's money in it, and says so on its card", async () => {
    const card = (await person.list()).find((x) => x.owner === owner.publicKey() && x.card.id === "foreman")!.card;
    expect(card).toMatchObject({ state: "online", hires: { spends: String(toUnits("0.20")) } });
    expect(purses[0].budget!.left).toBe(toUnits("5"));
    const all = await person.list();
    const known = (n: string) => (all.some((a) => a.id === id(n)) ? id(n) : n);
    names = { loud: known("loud"), slow: known("slow") };
  }, 60_000);

  it("hires two at once, answers from what they wrote, and the tree is what the ledger says", async () => {
    claude.next = { hires: [{ name: "first", agent: names.loud, task: "one two three" }, { name: "second", agent: names.loud, task: "Say it louder", reads: ["first"] }] };
    const { r } = await ask("My secret goal");
    expect(r).toMatchObject({ state: "finished" });
    const text = (r as { text: string }).text;
    expect(text).toContain("My hiring budget covers up to 0.2 USDC. Hiring Loud, Loud.");
    expect(text).toContain("ONE TWO THREE");
    expect(text).toContain("SAY IT LOUDER");
    // nobody who runs programs or hires others is on the list that the model gets
    expect(claude.system).toContain(`"agent":"${names.loud}"`);
    expect(claude.system).not.toMatch(/"name":"(Runner|Foreman)","job":"[^"]*","model":"[^"]*","usdc_per_100_words"/);

    const tree: HireTree = await last();
    expect(tree).toMatchObject({ agent: "foreman", owner: owner.publicKey(), budget: purses[0].budget!.contract, limit_usdc: "0.2", state: "finished" });
    expect(JSON.stringify(tree)).not.toMatch(/first|second|secret/);
    let paid = 0n;
    expect(tree.hires).toHaveLength(2);
    for (const h of tree.hires) {
      const ch = await c.market.channel(BigInt(h.channel!));
      expect(ch).toMatchObject({ status: "Closed", payer: tree.budget, payee: owner.publicKey(), settled: toUnits(h.paid_usdc!), refunded: toUnits(h.back_usdc!) });
      expect(ch.settled).toBeGreaterThan(0n);
      paid += ch.settled;
    }
    expect(toUnits(tree.paid_usdc)).toBe(paid);
    // the root: the person's own channel, and a receipt with the same number
    expect((await c.market.channel(BigInt((tree.pay as { channel: string }).channel))).payer).toBe((await person.status()).budget);
    const receipts = (await (await fetch(`${here}/jobs/foreman`)).json()) as { receipts: { job: string }[] };
    expect(receipts.receipts.map((x) => x.job)).toContain(tree.id);
    await expect.poll(() => purses[0].budget!.left, { timeout: 20_000 }).toBe(toUnits("5") - paid);
    // the goal and the answers are gone from this computer
    expect(existsSync(join(own, "hirer/foreman/work")) ? readdirSync(join(own, "hirer/foreman/work")) : []).toEqual([]);
  }, 180_000);

  it("can't hire a Runner on its own computer, itself, or more than there is money for", async () => {
    for (const agent of ["runner", "foreman", id("runner"), id("foreman")]) await expect(purses[0].check([{ name: "x", agent, task: "x" }], toUnits("0.2"))).rejects.toThrow("can't be hired");
    await expect(purses[0].check([{ name: "x", agent: names.loud, task: "x" }], 0n)).rejects.toThrow("costs at least");
    await expect(purses[0].check([{ name: "x", agent: names.loud, task: "x", text: true }], toUnits("0.2"))).rejects.toThrow("needs a \"task\"");
  }, 60_000);

  it("stops with the person: the hired one stops too, is paid for its words, and the rest is back", async () => {
    claude.next = { hires: [{ name: "long", agent: names.slow, task: "go on" }] };
    const { run } = await ask("Something long", 1);
    for (const end = Date.now() + 60_000; (await last())?.hires[0]?.state !== "working" && Date.now() < end; ) await new Promise((r) => setTimeout(r, 300));
    await new Promise((r) => setTimeout(r, 3000));
    expect(await person.stop(run)).toMatchObject({ state: "stopped" });
    await expect.poll(async () => (await last()).hires[0].settle_tx, { timeout: 60_000, interval: 1000 }).toMatch(/^[0-9a-f]{64}$/);
    const tree = await last();
    expect(tree).toMatchObject({ state: "stopped", hires: [{ state: "stopped" }] });
    const h = tree.hires[0];
    expect(toUnits(h.paid_usdc!)).toBeGreaterThan(0n);
    expect(toUnits(h.paid_usdc!)).toBeLessThan(toUnits("0.004"));
    expect(toUnits(h.paid_usdc!) + toUnits(h.back_usdc!)).toBe(toUnits("0.2"));
  }, 180_000);
});
