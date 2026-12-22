/**
 * Pay testnet storage rent for the six contracts from outside, without redeploying.
 *
 * Every write tops up the contract's instance and code to 30 days once under 7 are left. When testnet
 * rent spikes, that one top-up can cost more than a normal transaction can offer (429 XLM), and it lands on
 * whoever writes first.
 * This keeps the entries far enough from the 7 day line, in steps that each stay under 400 XLM.
 *
 *   pnpm extend:storage                       print expiry dates and today's cost, send nothing
 *   pnpm extend:storage --send                pay it
 *   ... --until 2027-01-24T19:36Z             when the first automatic top-up may happen (default)
 *
 * The payer is a throwaway testnet account made for this: its key lives in .pumasi/ (gitignored) and is
 * never printed. Friendbot funds it. At most three are ever made.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { Address, Keypair, Operation, SorobanDataBuilder, TransactionBuilder, rpc, xdr } from "@stellar/stellar-sdk";
import { ROOT, readDeployment } from "./lib.ts";

const DAY = 17_280; // ledgers of 5 s
const TOP_UP_AT = 7 * DAY; // BUMP_AT in packages/contracts/common
const STEP_MAX = 400; // XLM one transaction may pay
const HEADROOM = 1.15; // the price can move between the simulation and the ledger; what isn't used comes back
const MAX_PAYERS = 3;
const KEYS = `${ROOT}.pumasi/extend-storage.secret`;
const LOG = `${ROOT}.pumasi/extend-storage.jsonl`;
/** XLM for one more day of each code entry on 22 Dec 2026, 10:27 UTC. Sending stops at three times this. */
const BASE: Record<string, number> = { escrow: 151.4, budget: 61.4, registry: 49.3, referee: 90.9, intents: 142.7, market: 109.6 };

const arg = (n: string) => (process.argv.includes(n) ? process.argv[process.argv.indexOf(n) + 1] : undefined);
const send = process.argv.includes("--send");
const until = new Date(arg("--until") ?? "2027-01-24T19:36:00Z");
if (Number.isNaN(until.getTime())) throw new Error("--until needs a date, like 2027-01-24T19:36Z");

const d = readDeployment() as any;
const server = new rpc.Server(d.rpc);
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const day = (t: Date) => t.toISOString().slice(0, 16).replace("T", " ");
const at = (ledger: number, now: number) => new Date(Date.now() + (ledger - now) * 5000);

const contracts: { name: string; id: string; wasm: string }[] = [
  ["escrow", d.contracts.escrow],
  ["budget", d.contracts.budgets.ava],
  ["registry", d.contracts.registry],
  ["referee", d.contracts.referee],
  ["intents", d.contracts.intents],
  ["market", d.contracts.market],
].map(([name, c]: any) => ({ name, id: c.contract, wasm: c.wasmHash }));

const keysOf = (c: { id: string; wasm: string }) => [
  xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({ contract: new Address(c.id).toScAddress(), key: xdr.ScVal.scvLedgerKeyContractInstance(), durability: xdr.ContractDataDurability.persistent })),
  xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: Buffer.from(c.wasm, "hex") })),
];

async function expiry(c: { name: string; id: string; wasm: string }) {
  const res = await server.getLedgerEntries(...keysOf(c));
  const of = (type: string) => (res.entries as any[]).find((e) => e.val.type === type)?.liveUntilLedgerSeq as number | undefined;
  const instance = of("contractData");
  const code = of("contractCode");
  if (!instance || !code) throw new Error(`${c.name}: testnet returned no expiry for its ${instance ? "code" : "instance"}`);
  return { instance, code, first: Math.min(instance, code), now: res.latestLedger };
}

/** Simulated XLM for making both entries live `extendTo` ledgers from now, and the transaction to do it. */
async function simulate(c: { name: string; id: string; wasm: string }, extendTo: number, source: string) {
  const build = (fee: string, data: xdr.SorobanTransactionData | SorobanDataBuilder, account: any) =>
    new TransactionBuilder(account, { fee, networkPassphrase: d.passphrase })
      .addOperation(Operation.extendFootprintTtl({ extendTo }))
      .setSorobanData(data instanceof SorobanDataBuilder ? data.build() : data)
      .setTimeout(60)
      .build();
  const sim = await server.simulateTransaction(build("100", new SorobanDataBuilder().setReadOnly(keysOf(c)), await server.getAccount(source)));
  if (rpc.Api.isSimulationError(sim)) throw new Error(`${c.name}: simulation failed: ${sim.error}`);
  const cost = Number(sim.minResourceFee) / 1e7;
  return {
    cost,
    async tx() {
      const resource = BigInt(Math.ceil(Number(sim.minResourceFee) * HEADROOM));
      // the builder adds the resource fee in the footprint data to this inclusion fee
      return build("1000", sim.transactionData.setResourceFee(resource.toString()), await server.getAccount(source));
    },
  };
}

const spare = async (pk: string) => {
  const e: any = (await server.getLedgerEntries(xdr.LedgerKey.account(new xdr.LedgerKeyAccount({ accountId: Keypair.fromPublicKey(pk).xdrAccountId() })))).entries[0];
  return e ? Number(e.val.account.balance) / 1e7 - 5 : 0;
};

/** A payer with at least `need` XLM: an existing one, or a new one from Friendbot. */
async function payer(need: number): Promise<Keypair> {
  const all = existsSync(KEYS) ? readFileSync(KEYS, "utf8").split("\n").filter(Boolean).map((s) => Keypair.fromSecret(s)) : [];
  for (const k of all) if ((await spare(k.publicKey())) >= need) return k;
  if (all.length >= MAX_PAYERS) throw new Error(`all ${MAX_PAYERS} payers are spent; stopped here`);
  const k = Keypair.random();
  mkdirSync(`${ROOT}.pumasi`, { recursive: true });
  if (!existsSync(KEYS)) writeFileSync(KEYS, "", { mode: 0o600 });
  appendFileSync(KEYS, k.secret() + "\n");
  const res = await fetch(`${d.friendbot ?? "https://friendbot.stellar.org"}?addr=${k.publicKey()}`);
  if (!res.ok) throw new Error(`Friendbot: HTTP ${res.status}`);
  for (let i = 0; i < 15 && (await spare(k.publicKey())) < need; i++) await wait(1000);
  console.log(`payer ${all.length + 1} of ${MAX_PAYERS}: ${k.publicKey()}`);
  return k;
}

const plan = [];
let total = 0;
for (const c of contracts) {
  const e = await expiry(c);
  const goal = e.now + Math.ceil((until.getTime() - Date.now()) / 5000) + TOP_UP_AT; // the entry must live this long
  const missing = goal - e.first;
  const cost = missing > 0 ? (await simulate(c, goal - e.now, d.accounts.deployer)).cost : 0;
  total += cost;
  plan.push({ c, goal });
  console.log(`${c.name.padEnd(9)} expires ${day(at(e.first, e.now))}  first top-up ${day(at(e.first - TOP_UP_AT, e.now))}  ${missing > 0 ? `+${(missing / DAY).toFixed(1)} days: ${cost.toFixed(2)} XLM` : "far enough"}`);
}
console.log(`${total.toFixed(2)} XLM in all, to move the first top-up to ${day(until)} UTC`);
if (!send) {
  console.log("Nothing sent. Add --send to pay it.");
  process.exit(0);
}

for (const { c, goal } of plan) {
  let spent = 0;
  for (;;) {
    const e = await expiry(c);
    const missing = goal - e.first;
    if (missing < 60) break; // within five minutes
    const probe = await simulate(c, e.first - e.now + DAY, d.accounts.deployer);
    if (probe.cost > 3 * BASE[c.name]!) throw new Error(`${c.name}: a day now costs ${probe.cost.toFixed(1)} XLM, over three times the 22 Dec price (${BASE[c.name]}); stopped here`);
    const step = Math.min(missing, Math.floor((DAY * STEP_MAX * 0.97) / HEADROOM / probe.cost));
    const from = await payer(STEP_MAX);
    const s = await simulate(c, e.first - e.now + step, from.publicKey());
    if (s.cost * HEADROOM > STEP_MAX) continue; // the price rose in between: size the step again
    const before = await spare(from.publicKey());
    const tx = await s.tx();
    tx.sign(from);
    console.log(`${c.name}: +${(step / DAY).toFixed(2)} days, simulated ${s.cost.toFixed(2)} XLM, may pay up to ${(Number(tx.fee) / 1e7).toFixed(2)}`);
    const sent = await server.sendTransaction(tx);
    if (sent.status !== "PENDING") {
      if (sent.status === "TRY_AGAIN_LATER") { await wait(5000); continue; }
      throw new Error(`${c.name}: testnet refused ${sent.hash}: ${sent.status}`);
    }
    const res = await server.pollTransaction(sent.hash, { attempts: 60, sleepStrategy: () => 1000 });
    if (res.status !== "SUCCESS") throw new Error(`${c.name}: ${sent.hash} ended ${res.status}`);
    const paid = before - (await spare(from.publicKey()));
    spent += paid;
    appendFileSync(LOG, JSON.stringify({ contract: c.name, hash: sent.hash, ledger: res.ledger, days: step / DAY, xlm: paid, payer: from.publicKey(), at: new Date().toISOString() }) + "\n");
    console.log(`  paid ${paid.toFixed(2)} XLM  ${sent.hash}`);
  }
  const e = await expiry(c);
  console.log(`${c.name} done: ${spent.toFixed(2)} XLM. Code runs out ${day(at(e.code, e.now))}, instance ${day(at(e.instance, e.now))}, first top-up ${day(at(e.first - TOP_UP_AT, e.now))} UTC`);
}
