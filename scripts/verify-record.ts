/**
 * Works out a trading agent's record again from public data, with no key: every seal, every start, every result and the
 * totals. Where Reflector still has the two prices, it asks Reflector for them too.
 *
 *   pnpm verify:record                       # Jari's own two agents
 *   pnpm verify:record <owner> [url]         # another owner's; url: their server, for calls older than a week
 */
import { Account, BASE_FEE, Contract, TransactionBuilder, rpc, scValToNative, xdr } from "@stellar/stellar-sdk";
import { RECORD, agentsOf, connect, readCalls, savedRecord, sealOf, startOf, sv, type Call, type SavedEvent } from "../packages/sdk/src/index.ts";
import { readDeployment } from "./lib.ts";

const d = readDeployment();
const { chain } = connect(d);
const record = d.contracts.record!;
const [owner = "GB3T3ZH6GXEEN6CLTXQOQDLA6D7DYSDIS3E5O6X2H3J3KDUAFGWGC5NN", url] = process.argv.slice(2);
let bad = 0;
const check = (ok: boolean, what: string) => void (ok || (bad++, console.log(`  WRONG  ${what}`)));

/** Reflector's own price, or null when it no longer has it. */
async function price(coin: string, tick: number): Promise<bigint | null> {
  const tx = new TransactionBuilder(new Account(owner, "0"), { fee: BASE_FEE, networkPassphrase: d.passphrase })
    .addOperation(new Contract(record.feed).call("price", sv.vec([sv.symbol("Other"), sv.symbol(coin)]), sv.u64(tick))).setTimeout(30).build();
  const sim = await chain.server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw new Error(sim.error);
  const p = scValToNative(sim.result!.retval);
  return p ? BigInt(p.price) : null;
}
/** The contract's arithmetic, written a second time: every part rounded against the agent, never more than the size. */
function worth(size: bigint, up: boolean, a: bigint, b: bigint): bigint {
  const x = size * (up ? b - a : a - b);
  const gain = x >= 0n ? x / a : -((-x + a - 1n) / a);
  const net = gain - (size + RECORD.cost - 1n) / RECORD.cost;
  return net < -size ? -size : net;
}

const agents = await agentsOf(chain, record.contract, owner);
if (!agents.length) throw new Error(`${owner} has no trading agent on chain`);
for (const a of agents) {
  const saved: SavedEvent[] = url ? (await savedRecord(url, a.name)).events : [];
  const { calls, proven, events } = await readCalls(chain, a, saved);
  console.log(`\n${a.name}, agent ${a.n}: ${a.made} calls, ${a.won} won, ${a.lost} lost, ${a.missed} missed, ${a.noPrice} without a price, account ${Number(a.account) / 1e7}`);
  // a list that starts late can't be checked: its account is unknown
  if (!proven) {
    bad++;
    console.log(`  WRONG  the ${events.length} events don't fold to the hash on chain. ${url ? "The owner's copy is incomplete or changed." : "Older ones are gone from the public server: give the address of the owner's."}`);
    continue;
  }
  let [account, won, asked] = [RECORD.account as bigint, 0, 0];
  for (const c of [...calls].reverse() as Call[]) {
    const e = events.map((x) => ({ kind: x.kind, d: scValToNative(xdr.ScVal.fromXDR(x.data, "base64")) as any[] })).find((x) => x.kind !== "commit" && Number(x.d[0]) === c.index);
    check(c.startsAt === startOf(c.committedAt), `call ${c.index} starts at another time than its commit gives`);
    if (e?.kind === "miss") account -= c.size;
    if (e?.kind === "reveal") {
      const [, coin, up, , from, to, result] = e.d;
      check(sealOf({ ...a, index: c.index, coin, up, salt: c.salt! }) === c.seal, `call ${c.index} doesn't fit its seal`);
      check(BigInt(result) === (c.state === "no price" ? 0n : worth(c.size, up, BigInt(from), BigInt(to))), `the result of call ${c.index}`);
      for (const [tick, said] of c.state === "opened" ? [[c.startsAt, from], [c.endsAt, to]] : []) {
        const p = await price(coin, tick as number);
        if (p !== null) check(p === BigInt(said), `Reflector's price of ${coin} at ${tick}`), asked++;
      }
      account += BigInt(result);
      won += Number(BigInt(result) > 0n);
    }
    console.log(`  call ${c.index}  ${c.state === "opened" ? `${c.coin} ${c.up ? "up" : "down"}  ${Number(c.result) / 1e7}` : c.state}  ${c.closeTx ?? c.commitTx}`);
  }
  const unposted = a.unposted ? calls.filter((c) => c.state === "missed" && !c.closeTx).reduce((s, c) => s + c.size, 0n) : 0n;
  check(account - unposted === a.account && won === a.won, "the totals aren't the calls added up");
  console.log(`  ${events.length} events fold to the hash on chain; ${asked} prices are still at Reflector and are the same`);
}
console.log(bad ? `\n${bad} wrong` : "\nEverything agrees");
process.exit(bad ? 1 : 0);
