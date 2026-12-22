/**
 * Either side of 429.5 XLM, on the real network and through the same `submit`
 * every hire, swap and plan uses. A Friendbot wallet stores a file whose size is
 * tuned until the network's own price is just under what a normal transaction
 * can offer, then one it really charges more than that for, which only a fee
 * bump can pay. On the second, the reply to the send is thrown away after it
 * arrived, as when a phone drops off the network: it must still be paid once.
 * Costs about 900 test XLM, all of it from Friendbot.
 */
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { Keypair, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { beforeAll, expect, it } from "vitest";
import { FEE_LIMIT, PumasiError, connect, ensureFunded, spendable } from "../../src/index.js";

const p = connect(JSON.parse(readFileSync(new URL("../../../../deployments/testnet.json", import.meta.url), "utf8")));
const payer = Keypair.random();
const xlm = (n: bigint | string) => Number(n) / 1e7;
const LIMIT = xlm(FEE_LIMIT);
/** The simulated price holds about 15% that the network gives back. */
const CUSHION = 1.15;

// ---- the smallest file the network stores as contract code, and random bytes to make it dearer
const leb = (n: number) => {
  const o: number[] = [];
  do {
    o.push((n & 127) | (n > 127 ? 128 : 0));
    n >>>= 7;
  } while (n);
  return Buffer.from(o);
};
const section = (name: string, data: Buffer) => {
  const body = Buffer.concat([leb(name.length), Buffer.from(name), data]);
  return Buffer.concat([Buffer.from([0]), leb(body.length), body]);
};
const meta = Buffer.alloc(12);
meta.writeUInt32BE(23, 4); // built for protocol 23
const file = (bytes: number) => Operation.uploadContractWasm({ wasm: Buffer.concat([Buffer.from("0061736d01000000", "hex"), section("contractenvmetav0", meta), section("pad", randomBytes(bytes))]) });

/** A file that costs between `from` and `to` XLM at this minute's price. */
async function priced(from: number, to: number) {
  const cost = async (n: number) => xlm(await p.chain.cost(file(n), payer.publicKey()));
  let size = 20_000;
  for (let i = 0; i < 8; i++) {
    const [at, more] = [await cost(size), await cost(size + 2_000)];
    if (at >= from && at <= to) return { op: file(size), size, at };
    size = Math.max(10, Math.round(size + (((from + to) / 2 - at) / (more - at)) * 2_000));
  }
  throw new Error(`the price kept moving past ${from}-${to} XLM`);
}
const horizon = async (hash: string) => {
  const r = await fetch(`${p.chain.net.horizonUrl}/transactions/${hash}`);
  if (!r.ok) throw new Error(`Horizon: HTTP ${r.status}`);
  return (await r.json()) as any;
};
const at = async (k: Keypair) => ({ money: await spendable(p.chain.server, k.publicKey()), seq: BigInt((await p.chain.server.getAccount(k.publicKey())).sequenceNumber()) });

beforeAll(() => ensureFunded(p.chain, payer.publicKey()), 60_000);

it("just under: a normal transaction carries it", async () => {
  const { op, at: price } = await priced(LIMIT - 6, LIMIT - 2);
  const before = await at(payer);
  const r = await p.chain.submit(payer, op, { label: "store" });
  const [h, after] = [await horizon(r.hash), await at(payer)];
  console.log(`under: ${price.toFixed(2)} XLM asked, ${xlm(r.feeCharged!)} paid, ${r.hash}`);
  expect(h.successful).toBe(true);
  expect(h.fee_bump_transaction).toBeUndefined();
  expect(before.money - after.money).toBe(BigInt(r.feeCharged!));
  expect(after.seq).toBe(before.seq + 1n);
}, 180_000);

it("just over: a fee bump carries it, and a lost reply does not pay twice", async () => {
  const { op, at: price } = await priced((LIMIT + 3) * CUSHION, (LIMIT + 8) * CUSHION);
  const before = await at(payer);
  const send = p.chain.server.sendTransaction.bind(p.chain.server);
  const offered: string[] = [];
  p.chain.server.sendTransaction = async (t) => {
    const r = await send(t);
    offered.push(r.hash);
    if (offered.length === 1) throw new TypeError("fetch failed");
    return r;
  };
  const r = await p.chain.submit(payer, op, { label: "store" }).finally(() => (p.chain.server.sendTransaction = send));
  const [h, after] = [await horizon(r.hash), await at(payer)];
  console.log(`over: ${price.toFixed(2)} XLM asked, ${xlm(r.feeCharged!)} paid, ${r.hash}, inside it ${h.inner_transaction?.hash}`);
  expect(h.successful).toBe(true);
  expect(h.fee_bump_transaction.hash).toBe(r.hash);
  expect(h.inner_transaction.max_fee).toBe("0");
  expect(BigInt(r.feeCharged!)).toBeGreaterThan(FEE_LIMIT);
  expect(offered).toEqual([r.hash, r.hash]);
  expect(before.money - after.money).toBe(BigInt(r.feeCharged!));
  expect(after.seq).toBe(before.seq + 1n);
}, 180_000);

it("a wallet that can't pay it is told so, and nothing is sent", async () => {
  const poor = Keypair.random();
  const open = new TransactionBuilder(await p.chain.server.getAccount(payer.publicKey()), { fee: "10000", networkPassphrase: p.chain.net.passphrase })
    .addOperation(Operation.createAccount({ destination: poor.publicKey(), startingBalance: "100" }))
    .setTimeout(60)
    .build();
  open.sign(payer);
  await p.chain.send(open, "open a wallet", undefined, Date.now());
  const { op } = await priced(LIMIT + 2, LIMIT + 60);
  const before = await at(poor);
  const e = await p.chain.submit(poor, op, { label: "store" }).then(() => null, (x) => x);
  console.log(`poor: "${e?.message}"`);
  expect(e).toBeInstanceOf(PumasiError);
  expect(e.detail.stage).toBe("fee");
  expect(e.message).toMatch(/^store: the network asks 4\d\d XLM to store this right now and this wallet has 99\. Nothing was sent\.$/);
  expect(await at(poor)).toEqual(before);
}, 120_000);
