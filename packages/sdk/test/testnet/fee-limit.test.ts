/**
 * Either side of 429.4967295 XLM, the most a normal transaction can offer, to the stroop and on the real network. The step
 * itself is an ordinary one that keeps nothing new on the ledger, so its price doesn't follow storage: what it *offers* is
 * at the limit. The network takes the whole offer first, charges what the step costs, and gives back the rest. So this runs
 * on a cheap day and on a dear one. On the second, the reply to the send is thrown away after it arrived, as when a phone
 * drops off the network: it must still be paid once. And a wallet that has less than the offer gets more from the faucet first.
 */
import { readFileSync } from "node:fs";
import { BASE_FEE, Keypair, Operation, TransactionBuilder, rpc } from "@stellar/stellar-sdk";
import { beforeAll, expect, it } from "vitest";
import { FEE_LIMIT, TESTNET, connect, ensureFunded, horizonTx, payWith, spendable, sv, topUpsUsed } from "../../src/index.js";

const p = connect(JSON.parse(readFileSync(new URL("../../../../deployments/testnet.json", import.meta.url), "utf8")));
const payer = Keypair.random();
const xlm = (n: bigint | string) => Number(n) / 1e7;
/** One stroop to itself, through the token contract. */
const step = (k: Keypair) => p.chain.call(TESTNET.xlm, "transfer", [sv.address(k.publicKey()), sv.address(k.publicKey()), sv.i128(1n)]);
/** Far more on top than fits: `submit` then offers all that a normal transaction can carry, and not a stroop more. */
const ALL = 25_000n;
/** Horizon can be a ledger behind. */
const horizon = async (hash: string) => {
  for (let i = 0; i < 20; i++) {
    const h = await horizonTx(hash);
    if (h) return h as any;
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`Horizon doesn't have ${hash}`);
};
const at = async (k: Keypair) => ({ money: await spendable(p.chain.server, k.publicKey()), seq: BigInt((await p.chain.server.getAccount(k.publicKey())).sequenceNumber()) });

beforeAll(() => ensureFunded(p.chain, payer.publicKey()), 60_000);

it("at the limit: a normal transaction carries it", async () => {
  const [price, before] = [await p.chain.cost(step(payer), payer.publicKey()), await at(payer)];
  const r = await p.chain.submit(payer, step(payer), { label: "transfer", feeMargin: ALL });
  const [h, after] = [await horizon(r.hash), await at(payer)];
  console.log(`at: ${xlm(price)} XLM asked, ${xlm(h.max_fee)} offered, ${xlm(r.feeCharged!)} paid, ${r.hash}`);
  expect(h.successful).toBe(true);
  expect(h.fee_bump_transaction).toBeUndefined();
  expect(BigInt(h.max_fee)).toBe(FEE_LIMIT);
  expect(before.money - after.money).toBe(BigInt(r.feeCharged!));
  expect(after.seq).toBe(before.seq + 1n);
}, 120_000);

it("one stroop over: a fee bump carries it, and a lost reply does not pay twice", async () => {
  const before = await at(payer);
  const tx = new TransactionBuilder(await p.chain.server.getAccount(payer.publicKey()), { fee: BASE_FEE, networkPassphrase: p.chain.net.passphrase }).addOperation(step(payer)).setTimeout(120).build();
  const sim = await p.chain.server.simulateTransaction(tx);
  if (!rpc.Api.isSimulationSuccess(sim)) throw new Error("the network refused the step");
  const send = p.chain.server.sendTransaction.bind(p.chain.server);
  const offered: string[] = [];
  p.chain.server.sendTransaction = async (t) => {
    const r = await send(t);
    offered.push(r.hash);
    if (offered.length === 1) throw new TypeError("fetch failed");
    return r;
  };
  const over = Number(FEE_LIMIT) - Number(BASE_FEE) + 1;
  const r = await p.chain.send(payWith(payer, tx, sim, over), "transfer", undefined, Date.now()).finally(() => (p.chain.server.sendTransaction = send));
  const [h, after] = [await horizon(r.hash), await at(payer)];
  console.log(`over: ${xlm(h.max_fee)} XLM offered, ${xlm(r.feeCharged!)} paid, ${r.hash}, inside it ${h.inner_transaction?.hash}`);
  expect(h.successful).toBe(true);
  expect(h.fee_bump_transaction.hash).toBe(r.hash);
  expect(h.inner_transaction.max_fee).toBe("0");
  expect(BigInt(h.max_fee)).toBeGreaterThan(FEE_LIMIT);
  expect(offered).toEqual([r.hash, r.hash]);
  expect(before.money - after.money).toBe(BigInt(r.feeCharged!));
  expect(after.seq).toBe(before.seq + 1n);
}, 120_000);

it("a wallet with 99 XLM that has to offer more gets one top-up first, and then pays", async () => {
  const poor = Keypair.random();
  const open = new TransactionBuilder(await p.chain.server.getAccount(payer.publicKey()), { fee: "10000", networkPassphrase: p.chain.net.passphrase })
    .addOperation(Operation.createAccount({ destination: poor.publicKey(), startingBalance: "100" }))
    .setTimeout(60)
    .build();
  open.sign(payer);
  await p.chain.send(open, "open a wallet", undefined, Date.now());
  expect(xlm((await at(poor)).money)).toBeLessThan(100);
  const told: string[] = [];
  p.chain.onTopUp = (i, of) => told.push(`${i} of ${of}`);
  const r = await p.chain.submit(poor, step(poor), { label: "transfer", feeMargin: ALL });
  const h = await horizon(r.hash);
  console.log(`poor: ${xlm(h.max_fee)} XLM offered by ${poor.publicKey()} after ${told.length} top-up, ${xlm(r.feeCharged!)} paid, ${r.hash}`);
  expect(told).toEqual(["1 of 1"]);
  expect(await topUpsUsed(poor.publicKey())).toBe(1);
  expect(h.successful).toBe(true);
  expect(BigInt(h.max_fee)).toBe(FEE_LIMIT);
}, 180_000);
