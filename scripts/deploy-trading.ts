/**
 * Puts the record contract (with the trading agents' records), the split, the bond, the gain or the court contract on testnet, and
 * pays for all of its storage to a date. A throwaway account made here pays; Friendbot funds it. No contract of them has an owner, so that
 * account can do nothing with them later. Run it again after a failure: it goes on where it stopped.
 *
 *   npx tsx scripts/deploy-trading.ts record --wasm <file> --sha256 <its hash> --data <the owner's data folder> --owner <its address>
 *   npx tsx scripts/deploy-trading.ts split|bond|gain|court --wasm <file> --sha256 <its hash>
 *       [--until 2027-01-31T23:59Z] [--most 25000] [--send]
 *
 * Without --send it only says what it would cost.
 */
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { Address, Keypair, Operation } from "@stellar/stellar-sdk";
import { REFLECTOR_TESTNET, RecordClient, TESTNET, connect, contractKeys, ensureFunded, keep, keptUntil, sv, type DeployedContract } from "../packages/sdk/dist/index.js";
import { AGENTS, Prices, Store, Trader, ownerOf } from "../packages/trader/dist/index.js";
import { isHome } from "../packages/node/dist/home.js";
import { DEPLOYMENTS, ROOT, readDeployment, writeJson } from "./lib.ts";

const arg = (n: string) => (process.argv.includes(n) ? process.argv[process.argv.indexOf(n) + 1] : undefined);
const need = (n: string) => arg(n) ?? fail(`${n} is missing`);
const fail = (why: string): never => {
  console.error(why);
  process.exit(1);
};
const send = process.argv.includes("--send");
const most = Number(arg("--most") ?? 25_000);
const until = new Date(arg("--until") ?? "2027-01-31T23:59:00Z");
const name = (["record", "split", "bond", "gain", "court"] as const).find((x) => x === process.argv[2]) ?? fail("say which: record, split, bond, gain or court");
const wasm = readFileSync(need("--wasm"));
const wasmHash = createHash("sha256").update(wasm).digest("hex");
if (wasmHash !== need("--sha256")) fail(`the file's sha256 is ${wasmHash}`);

const d = readDeployment();
const { chain } = connect(d);
chain.onTopUp = (i, of) => console.log(`  more test XLM, ${i} of ${of}`);
const xlm = (stroops: bigint) => Number(stroops) / 1e7;
/** Half a day more than asked: ledgers don't close at exactly five seconds. */
const days = () => (until.getTime() - Date.now()) / 86_400_000 + 0.5;

const upload = Operation.uploadContractWasm({ wasm });
const live = d.contracts[name]?.wasmHash === wasmHash;
/** What each contract is told once, when it is made. */
const uses = {
  record: () => [REFLECTOR_TESTNET],
  split: () => [d.contracts.market.contract],
  bond: () => [d.contracts.record!.contract, d.contracts.market.contract],
  gain: () => [d.contracts.record!.contract, d.contracts.bond!.contract, REFLECTOR_TESTNET, TESTNET.usdc.sac],
  court: () => [TESTNET.usdc.sac],
}[name]();
if (!live) {
  const now = xlm(await chain.cost(upload));
  const total = (now / 7) * days(); // the first seven days are in the price of the upload
  console.log(`${wasm.length} bytes: ${now.toFixed(0)} XLM to upload, about ${total.toFixed(0)} XLM to ${until.toISOString().slice(0, 10)}`);
  if (total * 1.05 > most) fail(`that is more than ${most} XLM, so nothing was sent`);
}
if (!send) process.exit(0);

const keyFile = `${ROOT}.jari/deploy-record.secret`;
if (!existsSync(keyFile)) {
  mkdirSync(`${ROOT}.jari`, { recursive: true, mode: 0o700 });
  writeFileSync(keyFile, Keypair.random().secret(), { mode: 0o600 });
}
const payer = Keypair.fromSecret(readFileSync(keyFile, "utf8").trim());
await ensureFunded(chain, payer.publicKey());
let paid = 0;
const onCost = (stroops: bigint) => {
  if (paid + xlm(stroops) > most) throw new Error(`the next step costs ${xlm(stroops).toFixed(0)} XLM, and ${paid.toFixed(0)} of ${most} are spent`);
};
const did = (label: string, r: { hash: string; ledger: number; feeCharged?: string }) => {
  paid += Number(r.feeCharged) / 1e7;
  console.log(`${label}: ${(Number(r.feeCharged) / 1e7).toFixed(2)} XLM  tx ${r.hash}`);
  d.setup.push({ label, hash: r.hash, ledger: r.ledger });
  writeJson(DEPLOYMENTS, d);
};

if (!live) {
  const up = await chain.submit(payer, upload, { label: `${name}: upload`, onCost });
  did(`${name}: upload wasm`, up);
  const create = Operation.createCustomContract({ address: new Address(payer.publicKey()), wasmHash: Buffer.from(wasmHash, "hex"), salt: randomBytes(32), constructorArgs: uses.map((u) => sv.address(u)) });
  const dep = await chain.submit(payer, create, { label: `${name}: deploy`, onCost });
  const made: DeployedContract = {
    contract: Address.fromScVal(dep.returnValue).toString(), wasmHash, uploadTx: up.hash, uploadLedger: up.ledger, deployTx: dep.hash, deployLedger: dep.ledger,
    deployedAt: new Date().toISOString(),
  };
  if (name === "record") d.contracts.record = { ...made, feed: uses[0] };
  else d.contracts[name] = made;
  did(`${name}: deploy`, dep);
}
const contract = d.contracts[name]!.contract;
console.log(`${name} contract ${contract}, using ${uses.join(" and ")}`);

const keys = contractKeys(contract, wasmHash);
const names = ["the contract", "its code"];
if (name === "record") {
  const data = resolve(need("--data"));
  const owner = ownerOf(data);
  if (owner.publicKey() !== need("--owner")) fail(`the wallet in ${data} is ${owner.publicKey()}`);
  const record = new RecordClient(chain, contract);
  const home = () => isHome(chain, owner.publicKey(), data);
  for (const agent of AGENTS.filter((a) => !a.stake)) {
    const t = new Trader(agent, { record, prices: new Prices(chain, REFLECTOR_TESTNET), store: new Store(resolve(data, "trader", agent.name)), owner: owner.publicKey(), isHome: home, say: (text, tx) => console.log(`${agent.name}: ${text}${tx ? `  tx ${tx}` : ""}`) });
    if (!(await home())) fail("the owner's wallet runs somewhere else now");
    const ref = await t.open(owner);
    keys.push(record.agentKey(ref.owner, ref.n));
    names.push(`${agent.name}'s record`);
  }
}

const want = (await chain.server.getLatestLedger()).sequence + Math.floor((until.getTime() - Date.now()) / 5000);
for (const [i, k] of keys.entries()) if ((await keptUntil(chain, [k]))[0].ledger < want) did(`${name}: keep ${names[i]} to ${until.toISOString().slice(0, 10)}`, await keep(chain, payer, [k], days(), onCost));

// read back from the ledger, not taken from what was sent
let short = false;
for (const [i, k] of (await keptUntil(chain, keys)).entries()) {
  short ||= k.ledger < want;
  console.log(`  ${names[i].padEnd(20)} kept to ledger ${k.ledger}, about ${k.at.toISOString().slice(0, 16)}Z`);
}
console.log(`${paid.toFixed(0)} XLM in this run`);
if (short) fail(`something is kept for less than ledger ${want}`);
