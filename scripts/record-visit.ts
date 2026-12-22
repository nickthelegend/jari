/**
 * pnpm record:visit: what each step costs a new visitor, from real transactions on Stellar testnet.
 *
 * Three wallets that have never been here rent a trading agent, split one three ways, cancel it and take their shares. For
 * every step it keeps the transaction, what the network charged, how much of that was rent, and the storage price at that
 * moment. A trading agent's own last call is read the same way. packages/sdk/test/unit/visitor.test.ts scales these to
 * dearer days and checks the table in TESTING.md against them.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { Keypair, rpc } from "@stellar/stellar-sdk";
import { buyUsdc, connect, ensureFunded, nodeInfo, readCalls, toUnits, type Submitted } from "../packages/sdk/src/index.ts";
import { ROOT } from "./lib.ts";
import { storagePrice } from "./storage-price.ts";

const url = (process.env.JARI_NODE_URL ?? "http://localhost:8790").replace(/\/$/, "");
const c = connect(JSON.parse(readFileSync(`${ROOT}deployments/testnet.json`, "utf8")));
if (!c.split || !c.record) throw new Error("this deployment has no split or no record contract");
const { split, market, record } = c;

interface Step {
  hash: string;
  at: string;
  /** Test XLM for 1 KB for 30 days, just before it. */
  kb30: number;
  /** In stroops: all of it, and the part that was rent. */
  charged: number;
  rent: number;
}
const steps: Record<string, Step> = {};
async function charge(hash: string, kb30: number): Promise<Step> {
  const t = await c.chain.server.getTransaction(hash);
  if (t.status !== rpc.Api.GetTransactionStatus.SUCCESS) throw new Error(`${hash} is ${t.status}`);
  const meta = (t.resultMetaXdr as any).value ?? t.resultMetaXdr;
  const ext = meta.sorobanMeta?.ext?.value;
  return { hash, at: new Date(Number(t.createdAt) * 1000).toISOString(), kb30: Math.round(kb30 * 1000) / 1000, charged: Number((t.resultXdr as any).feeCharged), rent: Number(ext?.rentFeeCharged ?? 0) };
}
async function step<T>(name: string, job: () => Promise<Submitted<T>>): Promise<T> {
  const { kb30 } = await storagePrice(c.chain.server);
  const tx = await job();
  const s = (steps[name] = await charge(tx.hash, kb30));
  console.log(`${name.padEnd(16)} ${(s.charged / 1e7).toFixed(4).padStart(10)} XLM, rent ${(s.rent / 1e7).toFixed(4)}  ${tx.hash}`);
  return tx.returnValue;
}

const info = await nodeInfo(url);
const hourOf = (id: string) => BigInt(info.agents.find((a) => a.id === id)!.plans.find((p) => p.every === "hour")!.id);
const [ana, ben, cy] = [Keypair.random(), Keypair.random(), Keypair.random()];
await Promise.all([ana, ben, cy].map((k) => ensureFunded(c.chain, k.publicKey())));
await step("usdc", () => buyUsdc(c.chain, ana, toUnits(1)));
await Promise.all([ben, cy].map((k) => buyUsdc(c.chain, k, toUnits(1))));

await step("rent", () => market.subscribe(ana, hourOf("snapback"), 1));
const id = await step("start", () => split.start(ana, { plan: hourOf("trend"), periods: 1, seats: 3, until: Math.floor(Date.now() / 1000) + 3600 }));
await step("join", () => split.join(ben, id));
await step("join last", () => split.join(cy, id));
await split.vote(ana, id);
await step("cancel", () => split.vote(ben, id));
await step("take", () => split.take(ana, id));
for (const k of [ben, cy]) await split.take(k, id);

// the last call an agent opened: what it paid to seal it, and to open it
const { kb30 } = await storagePrice(c.chain.server);
const snapback = { contract: record.id, owner: info.owner, n: info.agents.find((a) => a.id === "snapback")!.trades!.record!.n };
const last = (await readCalls(c.chain, snapback)).calls.find((x) => x.closeTx)!;
for (const [name, hash] of [["commit", last.commitTx], ["reveal", last.closeTx!]] as const) {
  const s = (steps[name] = await charge(hash, kb30));
  if (s.rent) throw new Error(`${name} paid rent, so its price at ${s.at} is needed and not today's`);
  console.log(`${name.padEnd(16)} ${(s.charged / 1e7).toFixed(4).padStart(10)} XLM, no rent  ${hash}`);
}
const file = `${ROOT}packages/sdk/test/fixtures/visitor-walk.json`;
writeFileSync(file, `${JSON.stringify({ recorded: new Date().toISOString(), split: String(id), steps }, null, 2)}\n`);
console.log(`saved ${file.slice(ROOT.length)}`);
