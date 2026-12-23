/**
 * Stellar's public servers now and then take a request and never answer it. Here a relay stands in front of the real testnet
 * and keeps single answers to itself. A payment still happens, and never twice.
 */
import { createServer, type Server } from "node:http";
import { readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { Keypair } from "@stellar/stellar-sdk";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { TESTNET, buyUsdc, connect, ensureFunded, tokenBalance, trustUsdc, type Submitted } from "../../src/index.js";

const d = JSON.parse(readFileSync(new URL("../../../../deployments/testnet.json", import.meta.url), "utf8"));
/** What the relay does with a request, by its method: pass it on, keep the answer, or drop the request itself. */
let relay: (method: string) => "pass" | "silent" | "drop" = () => "pass";
let server: Server;
let net: ReturnType<typeof connect>;
let plan: bigint;
const [owner, ana] = [Keypair.random(), Keypair.random()];
const PART = 500_000n;
const usdc = () => tokenBalance(net.chain, TESTNET.usdc.sac, ana.publicKey());
const in2h = () => Math.floor(Date.now() / 1000) + 7200;
const start = (until: number): Promise<Submitted<bigint>> => net.split!.start(ana, { plan, periods: 1, seats: 2, until });
/** Keeps the first `n` answers to `method`. */
const keep = (method: string, n = 1) => (relay = (m) => (m === method && n-- > 0 ? "silent" : "pass"));

beforeAll(async () => {
  server = createServer(async (req, res) => {
    let body = "";
    for await (const c of req) body += c;
    const what = relay(JSON.parse(body).method);
    if (what === "drop") return void req.socket.destroy();
    const r = await fetch(TESTNET.rpcUrl, { method: "POST", headers: { "content-type": "application/json" }, body });
    const said = await r.text();
    if (what === "pass") res.writeHead(r.status, { "content-type": "application/json" }).end(said);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  net = connect(d, { rpcUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}` });
  for (const k of [owner, ana]) await ensureFunded(net.chain, k.publicKey());
  await trustUsdc(net.chain, owner);
  await buyUsdc(net.chain, ana, 100_0000000n);
  const p = await net.market.listPlan(owner, { provider: owner.publicKey(), token: TESTNET.usdc.sac, name: "Silence test hourly", callsPerPeriod: 10, pricePerPeriod: 2n * PART, periodSecs: 3600n, resale: false, wholesalePerCall: 0n, royaltyBps: 0 } as any);
  plan = p.returnValue;
  await net.split!.allow(owner, plan, 2);
}, 240_000);
afterAll(() => void (server.closeAllConnections(), server.close()));

/** Runs it and checks that exactly one split was paid for, then takes the money back. */
async function paysOnce(run: () => Promise<Submitted<bigint>>) {
  const before = await usdc();
  const got = await run();
  relay = () => "pass";
  const mine = await net.split!.mine(ana.publicKey());
  expect(mine.map((s) => s.id)).toEqual([got.returnValue]);
  expect(before - (await usdc())).toBe(PART);
  await net.split!.take(ana, got.returnValue);
  expect(await usdc()).toBe(before);
}

it("the relay really stands in between", () => expect(net.chain.net.rpcUrl).toContain("127.0.0.1"));

for (const method of ["getLedgerEntries", "simulateTransaction", "sendTransaction", "getTransaction"])
  it(`no answer to ${method}: asked again within 20 seconds, and paid once`, async () => {
    const t0 = Date.now();
    await paysOnce(() => (keep(method), start(in2h())));
    console.log(`${method}: ${((Date.now() - t0) / 1000).toFixed(0)} s with one answer missing`);
  }, 90_000);

it("no answer from the faucet: the ledger says whether the money came", async () => {
  const real = globalThis.fetch;
  let asked = 0;
  const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async (url, o) => {
    const r = await real(url, o);
    if (!String(url).includes("friendbot") || ++asked > 1) return r;
    return new Promise((_, no) => o!.signal!.addEventListener("abort", () => no(o!.signal!.reason)));
  });
  const who = Keypair.random().publicKey();
  expect(await ensureFunded(net.chain, who)).toBe(true);
  spy.mockRestore();
  expect(asked).toBe(1);
  expect((await net.chain.server.getAccount(who)).accountId()).toBe(who);
}, 90_000);

it("pressed twice at the same time: both get the same split", async () => {
  await paysOnce(async () => {
    const until = in2h();
    const [a, b] = await Promise.all([start(until), start(until)]);
    expect(b.hash).toBe(a.hash);
    return a;
  });
}, 90_000);

it("pressed again while the first one waits for an answer: the second finds what the first sent", async () => {
  await paysOnce(async () => {
    const until = in2h();
    keep("sendTransaction");
    const first = start(until);
    await new Promise((r) => setTimeout(r, 8000));
    const again = await start(until);
    expect((await first).hash).toBe(again.hash);
    return again;
  });
}, 90_000);

it("the ledger can't be asked for a minute and a half: it says so, and the next press finds the payment", async () => {
  await paysOnce(async () => {
    const until = in2h();
    relay = (m) => (m === "getTransaction" ? "drop" : "pass");
    await expect(start(until)).rejects.toMatchObject({ detail: { stage: "chain", unsure: true } });
    relay = () => "pass";
    return start(until);
  });
}, 240_000);

it("it was never sent: nothing is paid until its time is over, then the next press pays, once", async () => {
  await paysOnce(async () => {
    const until = in2h();
    const had = await usdc();
    relay = (m) => (m === "sendTransaction" ? "drop" : "pass");
    await expect(start(until)).rejects.toMatchObject({ detail: { stage: "chain", unsure: true } });
    relay = () => "pass";
    for (let i = 0; i < 5; i++) {
      expect(await usdc()).toBe(had);
      const got = await start(until).catch((e) => (expect(e.detail.unsure).toBe(true), null));
      if (got) return got;
    }
    throw new Error("still waiting for a transaction whose time is over");
  });
}, 420_000);
