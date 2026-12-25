/**
 * Live testnet tests: real RPC, Horizon and the deployed contracts. One test
 * sends a real transaction (a 1-stroop budget top-up signed through a V2 auth
 * entry) from new throwaway wallets, so nobody needs a key of ours.
 */
import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { Keypair, rpc } from "@stellar/stellar-sdk";
import {
  JariError,
  Role,
  TESTNET,
  buyUsdc,
  commitmentMessage,
  connect,
  ensureFunded,
  horizonTx,
  readEvents,
  spendCalls,
  strictSendQuote,
  toUnits,
  tokenBalance,
  sv,
  type Deployment,
} from "../../src/index.js";

const dep: Deployment = JSON.parse(readFileSync(new URL("../../../../deployments/testnet.json", import.meta.url), "utf8"));
const p = connect(dep);
describe("deployed contracts answer with typed records", () => {
  it("registry lists Hana and Dul as team-run solvers", async () => {
    const list = await p.registry.list(Role.Solver);
    expect(list).toEqual(expect.arrayContaining([dep.accounts.hana, dep.accounts.dul]));
    const hana = await p.registry.get(dep.accounts.hana, Role.Solver);
    expect(hana).toMatchObject({ name: "Hana", runByTeam: true, role: 1 });
    for (const c of [dep.contracts.escrow, dep.contracts.intents, dep.contracts.market]) expect(await p.registry.isReporter(c.contract)).toBe(true);
  });
  it("intents is wired to Soroswap's router and Blend's pool factory", async () => {
    expect(await p.intents.router()).toBe(TESTNET.soroswap.router);
    expect(await p.intents.blendFactory()).toBe(TESTNET.blend.poolFactory);
    expect(await p.intents.registry()).toBe(dep.contracts.registry.contract);
  });
  it("the hero intent #0 is settled and its receipt adds up", async () => {
    const i = await p.intents.intent(0);
    const r = (await p.intents.receipt(0))!;
    expect(i.status).toBe("Settled");
    expect(r.reference).toBe(r.quote > r.signedMin ? r.quote : r.signedMin);
    expect(r.solverOut).toBe(((r.delivered - r.reference) * BigInt(i.solverBps)) / 10_000n);
    expect(r.userOut + r.solverOut).toBe(r.delivered);
    const bids = await p.intents.bids(0);
    expect(bids.length).toBe(2);
    expect(bids[1].promisedOut).toBe(i.bestOut);
  });
  it("budget status decodes caps for every kind", async () => {
    const s = await p.budget().status();
    expect(s.agent).toBe(dep.accounts.ava);
    // budget v2 (deployments/testnet.json budgets.ava) was deployed with scripts/budgets.ts demoCaps()
    expect(s.caps.perKind).toMatchObject({ job: toUnits("4"), swap: toUnits("5"), channel: toUnits("2"), sub: toUnits("1"), task: toUnits("1"), buy: toUnits("1") });
    expect(s.caps.perDay).toBe(toUnits("20"));
    expect(s.caps.perProviderDay).toBe(toUnits("8"));
  });
  it("market builds the same commitment bytes as the SDK", async () => {
    const onChain = await p.market.commitmentMessage(7n, 1_234_567n, 3);
    expect(onChain.toString("hex")).toBe(commitmentMessage(p.market.id, 7n, 1_234_567n, 3).toString("hex"));
  });
});

describe("errors come back named", () => {
  it("an over-cap swap spend is refused in simulation as budget.CapPerKind", async () => {
    const call = spendCalls.postSwap(p.budget().id, p.intents, {
      tokenIn: dep.tokens.usdc,
      tokenOut: dep.tokens.xlm,
      // over the swap cap (5) but under the per-day (20) and per-counterparty (8) caps, so CapPerKind is the check that fires
      amountIn: toUnits("6"),
      signedMin: 1n,
      quoteHash: "00".repeat(32),
      refPath: [dep.tokens.usdc, dep.tokens.xlm],
      solverBps: 3000,
      bidLedgers: 10,
      fillLedgers: 10,
    });
    const sim = await p.chain.simulate(dep.accounts.ava, p.budget().spendOp(call));
    expect(rpc.Api.isSimulationError(sim)).toBe(true);
    const e = p.chain.simError(sim as rpc.Api.SimulateTransactionErrorResponse, "spend", p.budget().id);
    expect(e).toBeInstanceOf(JariError);
    expect(e.detail).toMatchObject({ kind: "budget", name: "CapPerKind", code: 4 });
  });
  it("a bid on the settled hero intent is refused as intents.NotOpen", async () => {
    const sim = await p.chain.simulate(dep.accounts.user2, p.intents.bidOp(dep.accounts.user2, 0n, 1n));
    const e = p.chain.simError(sim as rpc.Api.SimulateTransactionErrorResponse, "bid", p.intents.id);
    expect(e.detail.name).toBe("NotOpen");
  });
});

describe("Horizon", () => {
  it("strict-send quote: best path, raw body and its sha256", async () => {
    const q = await strictSendQuote({ code: TESTNET.usdc.code, issuer: TESTNET.usdc.issuer }, toUnits("1"), "native");
    expect(q.destAmount).toBeGreaterThan(0n);
    expect(q.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.parse(q.raw)._embedded.records.length).toBe(q.paths);
  });
});

describe("a real transaction signed through a V2 auth entry", () => {
  const [sender, owner] = [Keypair.random(), Keypair.random()];
  let funded: { hash: string; ledger: number } | undefined;
  beforeAll(async () => {
    await Promise.all([sender, owner].map((k) => ensureFunded(p.chain, k.publicKey())));
    await buyUsdc(p.chain, owner, toUnits(1));
  }, 90_000);
  it("somebody else sends budget.fund(from = owner, 1 stroop); the owner signs only the auth entry", async () => {
    const before = await tokenBalance(p.chain, dep.tokens.usdc, p.budget().id);
    const r = await p.chain.submit(sender, p.budget().op("fund", [ownerAddr(owner), amount(1n)]), { signers: [owner], label: "fund" });
    expect(r.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(await tokenBalance(p.chain, dep.tokens.usdc, p.budget().id)).toBe(before + 1n);
    let h = await horizonTx(r.hash);
    for (let i = 0; !h && i < 20; i++) h = await new Promise((next) => setTimeout(next, 1000)).then(() => horizonTx(r.hash)); // it can be a ledger behind
    expect(h?.successful).toBe(true);
    expect(h?.ledger).toBe(r.ledger);
    funded = r;
  }, 90_000);
  // the public server forgets an event after a week, so this reads the one that the payment above has just made
  it("readEvents finds the event of that payment and decodes it", async () => {
    const { hash, ledger } = funded!;
    const paid = async () => (await readEvents(p.chain, [p.budget().id], ledger, { names: ["budget.fund"] })).filter((e) => e.txHash === hash);
    let evs = await paid();
    for (let i = 0; !evs.length && i < 20; i++) evs = await new Promise((next) => setTimeout(next, 1000)).then(paid);
    expect(evs).toHaveLength(1);
    expect(evs[0]).toMatchObject({ name: "budget.fund", contract: p.budget().id, ledger, fields: { from: owner.publicKey(), amount: 1n } });
  }, 60_000);
  it("without the owner's signature it fails loudly before sending", async () => {
    await expect(p.chain.submit(sender, p.budget().op("fund", [ownerAddr(owner), amount(1n)]), { label: "fund" })).rejects.toThrow(`needs a signature from ${owner.publicKey()}`);
  });
});

const ownerAddr = (k: Keypair) => sv.address(k.publicKey());
const amount = (n: bigint) => sv.i128(n);
