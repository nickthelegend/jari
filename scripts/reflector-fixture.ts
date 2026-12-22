/**
 * Saves Reflector's own testnet contract and some of its prices, for the record contract's tests: they run against the
 * real code and real prices, with no network. Everything is copied from the public ledger as it is.
 *
 *   npx tsx scripts/reflector-fixture.ts
 */
import { Account, BASE_FEE, Contract, TransactionBuilder, rpc, scValToNative, xdr } from "@stellar/stellar-sdk";
import { writeFileSync } from "node:fs";
import { RECORD, TESTNET, sv } from "../packages/sdk/src/index.ts";
import { ROOT, readDeployment } from "./lib.ts";

/** "External CEXs & DEXs, Testnet" on https://developers.stellar.org/docs/data/oracles/oracle-providers */
export const FEED = "CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63";
const TICKS = 36;

const server = new rpc.Server(TESTNET.rpcUrl);
const source = readDeployment().accounts.deployer;
async function simulate(fn: string, args: xdr.ScVal[]) {
  const tx = new TransactionBuilder(new Account(source, "0"), { fee: BASE_FEE, networkPassphrase: TESTNET.passphrase }).addOperation(new Contract(FEED).call(fn, ...args)).setTimeout(30).build();
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw new Error(sim.error);
  return sim;
}

const last = Number(scValToNative((await simulate("last_timestamp", [])).result!.retval));
const keys = new Map<string, xdr.LedgerKey>();
const prices: Record<string, string> = {};
for (let i = 0; i < TICKS; i++) {
  const tick = last - i * RECORD.tick;
  const sim = await simulate("price", [sv.vec([sv.symbol("Other"), sv.symbol("BTC")]), sv.u64(tick)]);
  const p = scValToNative(sim.result!.retval);
  prices[tick] = String(p.price);
  for (const k of sim.transactionData.build().resources.footprint.readOnly) keys.set(k.toXDR("base64"), k);
}
const got = await server.getLedgerEntries(...keys.values());
const entries = got.entries.map((e) => ({
  key: e.key.toXDR("base64"),
  entry: new xdr.LedgerEntry({ lastModifiedLedgerSeq: e.lastModifiedLedgerSeq ?? 0, data: e.val, ext: xdr.LedgerEntryExt.v0() }).toXDR("base64"),
  liveUntil: e.liveUntilLedgerSeq ?? null,
}));
const out = `${ROOT}packages/contracts/record/testdata/reflector.json`;
writeFileSync(out, JSON.stringify({ about: "Copied from Stellar testnet's public ledger by scripts/reflector-fixture.ts", feed: FEED, ledger: got.latestLedger, last, prices, entries }, null, 1) + "\n");
console.log(`${entries.length} entries at ledger ${got.latestLedger}, ${TICKS} ticks up to ${new Date(last * 1000).toISOString()}`);
