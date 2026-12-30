/**
 * One sealed call sold over x402, on Stellar testnet: a new owner with a real call in the live record contract, and buyers who
 * pay with real test USDC. The first one uses x402's own client, so anybody's agent can do the same. Nothing is stubbed.
 *
 * About two minutes. `RUN_LONG=1` also waits 35 minutes for the call to end: then nobody can pay for it any more, and a buyer
 * who paid and never got it has the money back.
 */
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import { request } from "node:http";
import { resolve } from "node:path";
import { Keypair } from "@stellar/stellar-sdk";
import { X402_NETWORK, RECORD, TESTNET, buyUsdc, callPath, checkCall, connect, ensureFunded, horizonTx, readAgent, sealOf, seeCalls, toUnits, tokenBalance, trustUsdc, type CallMessage, type CallOnSale, type SoldCall } from "@jari/sdk";
import { x402Client, wrapFetchWithPayment } from "@x402/fetch";
import { decodePaymentRequiredHeader, decodePaymentResponseHeader, encodePaymentSignatureHeader } from "@x402/core/http";
import type { PaymentRequired, PaymentRequirements } from "@x402/core/types";
import { createEd25519Signer } from "@x402/stellar";
import { ExactStellarScheme } from "@x402/stellar/exact/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { findAgents, makeAgent } from "../../src/agents.js";
import { Calls } from "../../src/calls.js";
import { Claude, Spend } from "../../src/claude.js";
import { Desk } from "../../src/desk.js";
import { REPO, localDir, readJson } from "../../src/files.js";
import { occupy } from "../../src/home.js";
import { LocalModel } from "../../src/local-model.js";
import { Owner } from "../../src/owner.js";
import { Proofreader } from "../../src/proofread.js";
import type { Sale } from "../../src/sales.js";
import { serve } from "../../src/server.js";
import { deployment } from "../../src/start.js";
import { Weights } from "../../src/weights.js";

const c = connect(deployment());
const [chain, record] = [c.chain, c.record!];
const [owner, signer, buyer, cutOff, stranger] = Array.from({ length: 5 }, () => Keypair.random());
const ref = { contract: record.id, owner: owner.publicKey(), n: 0 };
const PRICE = toUnits("0.05");
const weights = new Weights();
const local = new LocalModel(weights);
let desk: Desk;
let calls: Calls;
let url: string;
let server: ReturnType<typeof serve>;
let m: CallMessage;

const usdc = (k: Keypair) => tokenBalance(chain, TESTNET.usdc.sac, k.publicKey());
const scheme = (k: Keypair) => new ExactStellarScheme(createEd25519Signer(k.secret(), X402_NETWORK), { url: chain.net.rpcUrl });
const next = (agent = "trend") => `${url}${callPath(agent)}`;
const terms = async (agent = "trend"): Promise<PaymentRequired> => decodePaymentRequiredHeader((await fetch(next(agent))).headers.get("payment-required")!);
/** A payment as x402's client makes it. `sign` and `claim` change what is signed, and what the payment says it accepts. */
async function pay(k: Keypair, sign: Partial<PaymentRequirements> = {}, claim: Partial<PaymentRequirements> = {}, agent = "trend") {
  const need = await terms(agent);
  const [t] = need.accepts;
  return encodePaymentSignatureHeader({ ...(await scheme(k).createPaymentPayload(2, { ...t, ...sign })), accepted: { ...t, ...claim } });
}
const send = async (payment: string, agent = "trend") => {
  const res = await fetch(next(agent), { headers: { "payment-signature": payment } });
  return { status: res.status, body: (await res.json()) as { error: string; code: string } };
};
const book = () => readJson<Sale[]>(resolve(localDir(), "node/sales.json")) ?? [];
const say: string[] = [];
/** Ends the marks that say the agents' programs run. */
let leave: (() => void)[] = [];

beforeAll(async () => {
  await Promise.all([owner, signer, buyer, cutOff, stranger].map((k) => ensureFunded(chain, k.publicKey())));
  await Promise.all([trustUsdc(chain, owner), ...[buyer, cutOff].map((k) => buyUsdc(chain, k, toUnits("5")))]);
  leave = await Promise.all(["trend", "snapback"].map((n) => occupy(resolve(localDir(), "trader", n))));
  const engines = { local, proof: new Proofreader(local), claude: new Claude(new Spend(resolve(localDir(), "node/spend.json"))) };
  const agents = findAgents([resolve(REPO, "agents/trend"), resolve(REPO, "agents/snapback")]).map((f) => makeAgent(f, engines));
  calls = new Calls(owner.publicKey(), (x) => checkCall(chain, x));
  const seller = new Owner(c, owner, { name: "Test owner", endpoint: "http://localhost", runByTeam: false, say: () => {} });
  seller.setup = null;
  desk = new Desk(c, seller, agents, (h) => void say.push(`${h.text}${h.tx ? `  ${TESTNET.explorer}/tx/${h.tx}` : ""}`), undefined, calls);
  server = serve(desk, weights);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  await record.open(signer, owner, { n: 0, signer: signer.publicKey(), name: "trend" });
}, 240_000);
afterAll(() => {
  if (say.length) console.log(say.join("\n"));
  leave.forEach((f) => f());
  server?.closeAllConnections();
  server?.close();
});

describe("one call over x402", () => {
  it("there is nothing to pay for before a call is sealed", async () => {
    const res = await fetch(next());
    expect([res.status, res.headers.get("payment-required")]).toEqual([409, null]);
    expect(await res.json()).toMatchObject({ code: "no_call" });
  });

  it("says what a sealed call costs, and nothing of what it says", async () => {
    const s = { coin: "BTC", up: true, salt: randomBytes(32).toString("hex") } as const;
    const hash = sealOf({ ...ref, index: 0, ...s });
    const tx = await record.commit(signer, { owner: ref.owner, n: 0, index: 0, seal: hash, size: RECORD.account / 10n, hold: 1800 });
    const on = (await readAgent(chain, ref))!.open[0];
    m = { v: 1, agent: "trend", record: ref, index: 0, ...s, hash, size: String(on.size), committedAt: Math.floor(Date.now() / 1000), startsAt: on.startsAt, endsAt: on.endsAt, openBy: on.openBy, commitTx: tx.hash, ledger: tx.ledger!, why: "the reason" };
    expect(await calls.take(m)).toBe(true);

    const res = await fetch(next());
    const [text, need] = [await res.text(), await terms()];
    expect(res.status).toBe(402);
    expect(need.accepts).toEqual([{ scheme: "exact", network: X402_NETWORK, asset: TESTNET.usdc.sac, amount: String(PRICE), payTo: owner.publicKey(), maxTimeoutSeconds: 60, extra: { areFeesSponsored: true, agent: "trend", call: 0, seal: hash, size: m.size, startsAt: m.startsAt, endsAt: m.endsAt } satisfies CallOnSale }]);
    for (const secret of [s.salt, "BTC", "the reason", '"up"']) expect(text + JSON.stringify(need)).not.toContain(secret);
  }, 60_000);

  it("refuses, before anything moves: too little, for another agent, for another call, to somebody else, or no payment at all", async () => {
    const had = await usdc(buyer);
    const extra = (await terms()).accepts[0].extra as unknown as CallOnSale;
    const less = { amount: String(PRICE / 2n) };
    expect(await send(await pay(buyer, less))).toMatchObject({ status: 402, body: { code: "wrong_amount" } });
    expect(await send(await pay(buyer, less, less))).toMatchObject({ status: 402, body: { code: "wrong_terms" } });
    // snapback is the same owner's, at the same price, and has nothing sealed
    expect(await send(await pay(buyer), "snapback")).toMatchObject({ status: 409, body: { code: "no_call" } });
    expect(await send(await pay(buyer, {}, { extra: { ...extra, agent: "snapback" } }))).toMatchObject({ status: 402, body: { code: "wrong_call" } });
    expect(await send(await pay(buyer, {}, { extra: { ...extra, call: 1 } }))).toMatchObject({ status: 404, body: { code: "no_call" } });
    expect(await send(await pay(buyer, { payTo: cutOff.publicKey() }))).toMatchObject({ status: 402, body: { code: "bad_payment" } });
    expect(await send("bm8gcGF5bWVudA==")).toMatchObject({ status: 400, body: { code: "bad_payment" } });
    expect(await usdc(buyer)).toBe(had);
    expect(book()).toEqual([]);
  }, 180_000);

  let used: string;
  it("x402's own client pays, and gets that call before it is opened", async () => {
    const [had, before] = [await usdc(buyer), await usdc(owner)];
    const paying: typeof fetch = (i, o) => {
      used ??= new Request(i as Request, o).headers.get("payment-signature") ?? undefined!;
      return fetch(i, o);
    };
    const res = await wrapFetchWithPayment(paying, new x402Client().register(X402_NETWORK, scheme(buyer)))(next());
    const got = (await res.json()) as SoldCall;
    expect(res.status).toBe(200);
    expect(got).toEqual({ call: m, paid: String(PRICE), tx: expect.stringMatching(/^[0-9a-f]{64}$/) });
    expect(await checkCall(chain, got.call)).toBeNull();
    expect(decodePaymentResponseHeader(res.headers.get("payment-response")!)).toMatchObject({ success: true, transaction: got.tx, payer: buyer.publicKey() });
    expect([had - (await usdc(buyer)), (await usdc(owner)) - before]).toEqual([PRICE, PRICE]);
    expect(await horizonTx(got.tx)).toMatchObject({ successful: true });
    expect((await desk.view()).sold).toMatchObject([{ agent: "trend", call: 0, amount: String(PRICE), hash: got.tx }]);
  }, 120_000);

  it("the same payment again, and a second one from the same wallet, cost nothing and show nothing", async () => {
    const had = await usdc(buyer);
    expect(used).toBeTruthy();
    expect(await send(used)).toEqual({ status: 409, body: { code: "used", error: expect.any(String) } });
    expect(await send(await pay(buyer))).toEqual({ status: 409, body: { code: "bought", error: expect.any(String) } });
    expect(await usdc(buyer)).toBe(had);
  }, 60_000);

  const again = (key: Keypair, who = key) => seeCalls({ url, info: { owner: owner.publicKey(), market: c.market.id }, agent: "trend", key, one: { who: who.publicKey(), call: 0 } });
  it("whoever bought it can read it again with a signature, and nobody else", async () => {
    expect((await again(buyer)).calls).toEqual([m]);
    await expect(again(stranger)).rejects.toMatchObject({ code: "not_bought" });
    await expect(again(stranger, buyer)).rejects.toMatchObject({ code: "bad_signature" });
  });

  it("two payments of one wallet at the same time: one is taken", async () => {
    const had = await usdc(cutOff);
    const two = await Promise.all([await pay(cutOff), await pay(cutOff)].map(cut));
    await expect.poll(() => book().find((s) => s.who === cutOff.publicKey())?.state, { timeout: 60_000 }).toBe("paid");
    expect(two).toEqual(["cut", "cut"]);
    expect(had - (await usdc(cutOff))).toBe(PRICE);
    expect(book().filter((s) => s.who === cutOff.publicKey())).toMatchObject([{ state: "paid" }]);
    expect(book().find((s) => s.who === cutOff.publicKey())!.got).toBeUndefined();
  }, 120_000);

  it.runIf(process.env.RUN_LONG)("after its end nobody can pay for it, and the buyer whose line was cut has the money back", async () => {
    const late = await pay(stranger, {}, {}).catch(() => null); // no USDC: it can't even sign one
    expect(late).toBeNull();
    const last = await pay(buyer);
    const had = await usdc(cutOff);
    while (Date.now() / 1000 < m.endsAt + 2) await new Promise((r) => setTimeout(r, 5_000));
    expect(await send(last)).toMatchObject({ status: 410, body: { code: "too_late" } });
    expect((await fetch(next())).status).toBe(409);
    await expect(again(cutOff)).rejects.toMatchObject({ code: "returned" });
    await desk.sales!.tick((_, job) => job().then(() => {}));
    expect((await usdc(cutOff)) - had).toBe(PRICE);
    expect(book().find((s) => s.who === cutOff.publicKey())).toMatchObject({ state: "returned", back: { hash: expect.any(String) } });
    await desk.sales!.tick((_, job) => job().then(() => {}));
    expect((await usdc(cutOff)) - had).toBe(PRICE);
    // the one who got it keeps it, and paid for it
    expect((await again(buyer)).calls).toEqual([m]);
  }, 45 * 60_000);
});

/** Sends a payment and hangs up as soon as it has left. */
function cut(payment: string): Promise<string> {
  return new Promise((done, no) => {
    const req = request(next(), { headers: { "payment-signature": payment } });
    req.on("error", () => done("cut"));
    req.on("response", () => no(new Error("it was answered before the line was cut")));
    req.end(() => setTimeout(() => (req.destroy(), done("cut")), 300));
  });
}
