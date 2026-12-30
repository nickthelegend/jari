/** What a payment for one call meets before Stellar is asked. The rest is on testnet: test/testnet/sales.test.ts. */
import { mkdtempSync, writeFileSync, mkdirSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Account, Address, Keypair, Networks, Operation, StrKey, TransactionBuilder, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { decodePaymentRequiredHeader, encodePaymentSignatureHeader } from "@x402/core/http";
import type { PaymentRequirements } from "@x402/core/types";
import { TESTNET, X402_NETWORK, connect, type CallMessage } from "@jari/sdk";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Calls, Gate, limits, parseAgent, type Agent, type Desk, type Owner } from "../../src/index.js";
import { Sales, type Sale } from "../../src/sales.js";
import { serve } from "../../src/server.js";
import { deployment } from "../../src/start.js";
import type { Weights } from "../../src/weights.js";

const c = connect(deployment());
const [owner, buyer] = [Keypair.random().publicKey(), Keypair.random().publicKey()];
const contract = StrKey.encodeContract(Buffer.alloc(32, 7));
const now = () => Math.floor(Date.now() / 1000);
const call = (index: number, endsIn: number, agent = "trend", n = 0): CallMessage => ({
  v: 1, agent, record: { contract, owner, n }, index, coin: "SOL", up: false, salt: "5a".repeat(32), hash: `${index}${n}`.padEnd(64, "b"), size: "20000000000",
  committedAt: now() - 60, startsAt: now(), endsAt: now() + endsIn, openBy: now() + endsIn + 10_800, commitTx: "cd".repeat(32), ledger: 6_400_000, why: "SOL fell",
});
const file = (id: string, one = "call: 0.05\n") => parseAgent(`---\nkind: trades\nname: ${id[0].toUpperCase()}${id.slice(1)}\njob: Calls\nevery: 120 min from 00:01\nhold: 120 min\nhour: 0.10\nweek: 2.00\n${one}---\nIt calls.`, id, "AGENT.md");
const agent = (id: string, one?: string) => ({ ...file(id, one), here: () => true }) as unknown as Agent;

/** A transfer of USDC as x402 sends it. Nobody has signed it, which is only looked at after everything here. */
function payment(accepted: PaymentRequirements, over: { amount?: string; nonce?: bigint; who?: string } = {}) {
  const who = over.who ?? buyer;
  const args = [nativeToScVal(who, { type: "address" }), nativeToScVal(accepted.payTo, { type: "address" }), nativeToScVal(over.amount ?? accepted.amount, { type: "i128" })];
  const invocation = new xdr.SorobanAuthorizedInvocation({
    function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(new xdr.InvokeContractArgs({ contractAddress: new Address(accepted.asset).toScAddress(), functionName: "transfer", args })),
    subInvocations: [],
  });
  const credentials = xdr.SorobanCredentials.sorobanCredentialsAddress(new xdr.SorobanAddressCredentials({ address: new Address(who).toScAddress(), nonce: over.nonce ?? 1n, signatureExpirationLedger: 1, signature: xdr.ScVal.scvVoid() }));
  const tx = new TransactionBuilder(new Account(Keypair.random().publicKey(), "0"), { fee: "100", networkPassphrase: Networks.TESTNET })
    .addOperation(Operation.invokeContractFunction({ contract: accepted.asset, function: "transfer", args, auth: [new xdr.SorobanAuthorizationEntry({ credentials, rootInvocation: invocation })] }))
    .setTimeout(60)
    .build();
  return encodePaymentSignatureHeader({ x402Version: 2, accepted, payload: { transaction: tx.toXDR() } });
}

describe("one call on sale", () => {
  let dir: string;
  let url: string;
  let calls: Calls;
  let sales: Sales;
  let off: string | null;
  let server: ReturnType<typeof serve>;
  const agents = [agent("trend"), agent("snapback"), agent("quiet", "")];
  const make = () => new Sales(c, { address: owner, o: { endpoint: "https://a.example/" }, alone: () => Promise.reject(new Error("nothing may be sent here")) } as unknown as Owner, calls, () => (off ? { state: "offline", reason: off } : { state: "online" }), () => {});
  const get = async (id: string, header?: string) => {
    const res = await fetch(`${url}/calls/next/${id}`, { headers: header ? { "payment-signature": header } : {} });
    const need = res.headers.get("payment-required");
    return { status: res.status, need: need ? decodePaymentRequiredHeader(need) : null, headers: res.headers, ...((await res.json()) as { code: string; error: string }) };
  };
  beforeEach(async () => {
    process.env.JARI_LOCAL_DIR = dir = mkdtempSync(join(tmpdir(), "jari-sales-"));
    off = null;
    calls = new Calls(owner, async () => null);
    await calls.take(call(16, -10));
    await calls.take(call(17, 7200));
    sales = make();
    server = serve({ agents, calls, get sales() { return sales; }, say: () => {} } as unknown as Desk, {} as Weights, new Gate({ ...limits(), buys: 2 }));
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterEach(() => (server.closeAllConnections(), server.close()));

  it("a browser or a program reads the price, and what everybody can see of the call", async () => {
    const r = await get("trend");
    expect(r).toMatchObject({ status: 402, code: "payment_required", error: expect.stringContaining("Trend's call 17 costs 0.05 test USDC") });
    expect(r.need).toMatchObject({ x402Version: 2, resource: { url: "https://a.example/calls/next/trend" }, accepts: [{ scheme: "exact", network: X402_NETWORK, asset: TESTNET.usdc.sac, amount: "500000", payTo: owner, extra: { agent: "trend", call: 17 } }] });
    expect(JSON.stringify(r)).not.toMatch(/SOL|5a5a|"up"|false/);
    expect(r.headers.get("access-control-expose-headers")).toBe("payment-required, payment-response");
    const pre = await fetch(`${url}/calls/next/trend`, { method: "OPTIONS" });
    expect(pre.headers.get("access-control-allow-headers")).toContain("payment-signature");
  });

  it("asks for no money when there is nothing to sell", async () => {
    expect(await get("snapback")).toMatchObject({ status: 409, code: "no_call", need: null });
    expect(await get("quiet")).toMatchObject({ status: 404, code: "not_sold", need: null });
    expect(await get("nobody")).toMatchObject({ status: 404, code: "no_agent", need: null });
    off = "Its trading program is off";
    expect(await get("trend")).toMatchObject({ status: 503, code: "offline", need: null });
  });

  it("a payment is for one agent, one call and one price, and a wrong one says what is right", async () => {
    await calls.take(call(3, 7200, "snapback", 1));
    const [t] = (await get("trend")).need!.accepts;
    const [s] = (await get("snapback")).need!.accepts;
    expect(await get("trend", payment(s))).toMatchObject({ status: 402, code: "wrong_call", need: { accepts: [t] }, error: "That payment is for another agent. Nothing was paid." });
    expect(await get("trend", payment({ ...t, extra: { ...t.extra, call: 16 } }))).toMatchObject({ status: 410, code: "too_late", need: null, error: "Call 16 is over. Nothing was paid." });
    expect(await get("trend", payment({ ...t, amount: "1" }))).toMatchObject({ status: 402, code: "wrong_terms", need: { accepts: [t] } });
    expect(await get("trend", payment(t, { amount: "499999" }))).toMatchObject({ status: 402, code: "wrong_amount", error: "That pays 0.0499999 test USDC, and the call costs 0.05. Nothing was paid." });
    expect(await get("trend", payment({ ...t, payTo: buyer }))).toMatchObject({ status: 402, code: "wrong_terms" });
    expect(await get("trend", payment(t, { who: contract }))).toMatchObject({ status: 402, code: "wrong_payer" });
    for (const junk of ["x", Buffer.from("{}").toString("base64"), encodePaymentSignatureHeader({ x402Version: 2, accepted: t, payload: {} })]) expect(await get("trend", junk)).toMatchObject({ status: 400, code: "bad_payment" });
  });

  const sale = (over: Partial<Sale> = {}): Sale => ({ agent: "trend", call: 17, endsAt: now() + 7200, who: buyer, amount: "500000", nonce: "1", at: new Date().toISOString(), state: "paid", tx: { hash: "ee".repeat(32), until: now() }, ...over });
  const restart = (...book: Sale[]) => {
    mkdirSync(join(dir, "node"), { recursive: true });
    writeFileSync(join(dir, "node/sales.json"), JSON.stringify(book));
    sales = make();
  };
  it("after a restart it still knows every payment: none works twice, and nobody buys a call twice", async () => {
    restart(sale({ got: true }));
    const [t] = (await get("trend")).need!.accepts;
    expect(await get("trend", payment(t, { nonce: 1n }))).toMatchObject({ status: 409, code: "used", need: null });
    expect(await get("trend", payment(t, { nonce: 2n }))).toMatchObject({ status: 409, code: "bought", need: null });
    expect(sales.sold).toMatchObject([{ agent: "trend", call: 17, amount: "500000" }]);
  });

  it("only whoever paid reads it again, and not after the money went back", async () => {
    restart(sale(), sale({ call: 16, endsAt: now() - 10 }), sale({ call: 15, endsAt: now() - 10, state: "returned" }));
    expect((await sales.again(agents[0], 17, buyer)).index).toBe(17);
    await expect(sales.again(agents[0], 17, owner)).rejects.toMatchObject({ code: "not_bought" });
    await expect(sales.again(agents[1], 17, buyer)).rejects.toMatchObject({ code: "not_bought" });
    for (const n of [16, 15]) await expect(sales.again(agents[0], n, buyer)).rejects.toMatchObject({ code: "returned" });
  });

  it("sends money back for a call that ended before its buyer got it, and for no other", async () => {
    restart(sale(), sale({ call: 16, endsAt: now() - 10, got: true }), sale({ call: 15, endsAt: now() - 10 }), sale({ call: 14, state: "returning" }), sale({ call: 13, state: "returned" }), sale({ call: 12, state: "paying" }));
    const jobs: string[] = [];
    await sales.tick(async (what) => void jobs.push(what));
    expect(jobs).toEqual([`send back the money for call 15 of trend to ${buyer}`, `send back the money for call 14 of trend to ${buyer}`, "look for the payment for call 12 of trend"]);
  });

  it("strangers can't make the owner check payments without end", () => {
    const g = new Gate({ ...limits(), buys: 2 });
    g.buy("a");
    g.buy("a");
    expect(() => g.buy("a")).toThrow("Too many payments. Nothing was paid.");
    g.buy("b");
  });

  it("the price is a setting of the agent, and has to be money", () => {
    expect(file("trend").trades).toEqual({ every: 7200, from: 60, hold: 7200, one: "500000" });
    expect(file("trend", "").trades).not.toHaveProperty("one");
    expect(() => file("trend", "call: 0\n")).toThrow("call is an amount of USDC");
  });
});
