/**
 * Works out the records of an owner's agents again from public data, with no key.
 *
 * Trading agents: every seal, every start, every result and the totals. Both prices of every call are looked up in the
 * transactions with which Reflector published them. The others: how often each was hired, what it was paid and what came
 * back, from Stellar. Small jobs use signed receipts. Whole jobs use court counters.
 *
 *   pnpm verify:record                       # Jari's own agents
 *   pnpm verify:record <owner> [url]         # another owner's
 *
 * Public servers drop events after about a week. Older ones come from a copy: ours is in this repository, and every owner's
 * server has one, at `url`. What no copy has is rebuilt from the agent's transactions, which Horizon keeps. It doesn't matter
 * where they come from: the hash on chain decides.
 *
 * Ends with 0 when everything agrees, 1 when something is wrong, and 2 when some calls can't be seen and the rest agrees.
 */
import { scValToNative, xdr } from "@stellar/stellar-sdk";
import { FeedHistory, LUCK, RECORD, Role, agentOfPlan, agentsOf, connect, foldEvents, fromUnits, jobPapers, jobsRecord, settledJobs, luckOf, marketBooks, nodeInfo, outcome, readAgent, readCalls, recallCalls, savedRecord, sealOf, signedReceipt, startOf, workId, wholeFrom, type Call, type CallList } from "../packages/sdk/src/index.ts";
import { OWNER, copyOf, readDeployment } from "./lib.ts";

const d = readDeployment();
const jari = connect(d);
const { chain } = jari;
const record = d.contracts.record!;
const [owner = OWNER, url] = process.argv.slice(2);
let bad = 0;
let unseen = 0;
const check = (ok: boolean, what: string) => void (ok || (bad++, console.log(`  WRONG  ${what}`)));

/** What Reflector published, from its own transactions. The contract itself could ask for a price for a day only. */
const feed = new FeedHistory(chain, record.deployLedger, record.feed);
const day = (at: number) => `${new Date(at * 1000).toISOString().slice(0, 16).replace("T", " ")} UTC`;

const agents = await agentsOf(chain, record.contract, owner);
/** 0 to 3, 7 */
const ranges = (n: number[]) => n.flatMap((x, i) => (n[i - 1] === x - 1 ? [] : [`${x}${n.includes(x + 1) ? ` to ${n.find((y) => y > x && !n.includes(y + 1))}` : ""}`])).join(", ");

for (let a of agents) {
  const copy = url ? await savedRecord(url, a.name).then((r) => r.events, () => copyOf(owner, a.name)) : copyOf(owner, a.name);
  let trouble = "";
  let list!: CallList;
  // a call made at this very moment, or one that hasn't reached every server yet, gets a second and a third look
  for (let i = 0; i < 3; i++) {
    if (i) await new Promise((r) => setTimeout(r, 5000));
    a = (await readAgent(chain, a))!;
    trouble = "";
    list = await recallCalls(chain, a, copy).catch((e: Error) => ((trouble = e.message), readCalls(chain, a, copy)));
    if (foldEvents(list.events) === a.chain || !wholeFrom(list.calls)) break;
  }
  const { calls, events } = list;
  const proven = foldEvents(events) === a.chain;
  console.log(`\n${a.name}, agent ${a.n}: ${a.made} calls, ${a.won} won, ${a.lost} lost, ${a.missed} missed, ${a.noPrice} without a price, account ${Number(a.account) / 1e7}`);
  const have = new Map(calls.map((c) => [c.index, c]));
  const blind = proven ? [] : Array.from({ length: a.made }, (_, i) => i).filter((i) => !have.get(i)?.closeTx && !a.open.some((o) => o.index === i && have.has(i)));
  if (blind.length) {
    unseen++;
    const next = [...calls].reverse().find((c) => c.index > blind.at(-1)!);
    console.log(`  CAN'T SEE  call${blind.length === 1 ? "" : "s"} ${ranges(blind)}: the public server ${next ? `has all calls from ${day(next.committedAt)} on` : "doesn't have them"}, and ${trouble ? `the agent's transactions can't be read now (${trouble})` : "they aren't in the agent's own transactions"}. The totals can't be checked; every other call is.`);
  } else if (!proven) check(false, `the ${events.length} events don't fold to the hash on chain`);
  let [account, won, asked, unasked] = [RECORD.account as bigint, 0, 0, ""];
  for (const c of [...calls].reverse() as Call[]) {
    if (blind.includes(c.index)) continue;
    const e = events.map((x) => ({ kind: x.kind, d: scValToNative(xdr.ScVal.fromXDR(x.data, "base64")) as any[] })).find((x) => x.kind !== "commit" && Number(x.d[0]) === c.index);
    check(c.startsAt === startOf(c.committedAt), `call ${c.index} starts at another time than its commit gives`);
    if (e?.kind === "miss") account -= c.size;
    if (e?.kind === "reveal") {
      const [, coin, up, , from, to, result] = e.d;
      check(sealOf({ ...a, index: c.index, coin, up, salt: c.salt! }) === c.seal, `call ${c.index} doesn't fit its seal`);
      check(BigInt(result) === (c.state === "no price" ? 0n : outcome(c.size, up, BigInt(from), BigInt(to))), `the result of call ${c.index}`);
      for (const [tick, said] of c.state === "opened" ? [[c.startsAt, from], [c.endsAt, to]] : []) {
        const p = unasked ? null : await feed.price(coin, tick as number).catch((e: Error) => ((unasked = e.message), null));
        if (p === null) unasked ||= `they end before ${day(tick as number)}`;
        if (p !== null) check(p === BigInt(said), `Reflector's price of ${coin} at ${day(tick as number)}`), asked++;
      }
      account += BigInt(result);
      won += Number(BigInt(result) > 0n);
    }
    console.log(`  call ${c.index}  ${c.state === "opened" ? `${c.coin} ${c.up ? "up" : "down"}  ${Number(c.result) / 1e7}` : c.state}  ${c.closeTx ?? c.commitTx}`);
  }
  if (unasked) unseen++, console.log(`  CAN'T SEE  Reflector's transactions, so not every price was compared: ${unasked}`);
  if (!proven) continue;
  const unposted = calls.filter((c) => c.state === "missed" && a.open.some((o) => o.index === c.index)).reduce((s, c) => s + c.size, 0n);
  check(account - unposted === a.account && won === a.won, "the totals aren't the calls added up");
  console.log(`  ${events.length} events fold to the hash on chain; ${asked} prices compared with the ones Reflector published`);
  const luck = luckOf(a, calls);
  check(luck !== null, "the coin flippers' calls aren't the ones on chain");
  if (luck) console.log(`  good or lucky? ${luck.asGood === null ? `too early to tell: ${luck.tosses} tosses, it takes ${LUCK.enough}` : `${luck.asGood} of ${luck.flippers.length.toLocaleString("en")} coin flippers did as well or better`} (docs/LUCK.md)`);
}

// ---------------------------------------------------------------- the agents that do jobs
const books = await marketBooks(jari);
const names = [...new Set(books.plans.filter((p) => p.provider === owner).map((p) => agentOfPlan(p.name)))].filter((n) => n !== null && !agents.some((a) => a.name.toLowerCase() === n.toLowerCase())) as string[];

const at = url ?? (await jari.registry.get(owner, Role.Provider))?.endpoint;
/** An owner's server is one computer. Four tries before saying that it can't be seen, and then the reason. */
let why = "";
async function ownersAnswer<T>(ask: () => Promise<T>): Promise<T | null> {
  for (const wait of [2_000, 5_000, 10_000, 0])
    try {
      return await ask();
    } catch (e) {
      why = e instanceof Error ? `${e.message}${e.cause instanceof Error ? ` (${e.cause.message})` : ""}` : String(e);
      if (wait) await new Promise((go) => setTimeout(go, wait));
    }
  return null;
}
const info = at ? await ownersAnswer(() => nodeInfo(at, 10_000)) : null;
const ids = new Map(names.map((name) => [workId(owner, name), name]));
if (info?.owner === owner) {
  for (const a of info.agents.filter((a) => !a.trades)) {
    ids.delete(workId(owner, a.name));
    ids.set(a.id, a.name);
  }
}
const recent = await jari.court?.ordersFor(owner).catch(() => null);
for (const { agent } of recent?.orders ?? []) if (!ids.has(agent)) ids.set(agent, agent);
if (!agents.length && !ids.size) throw new Error(`${owner} has no agent on Stellar`);
for (const [id, name] of ids) {
  const stake = await jari.court?.stakeOf(owner, id);
  const papers = info?.owner === owner ? await ownersAnswer(() => jobPapers(at!, id)) : null;
  const r = jobsRecord(jari.market.id, owner, name, books, papers, undefined, undefined, stake, stake?.done ? await settledJobs(jari).catch(() => []) : [], jari.deployment.tokens.usdc);
  if (!r.hired && !r.whole) continue;
  console.log(`\n${name}: hired ${r.hired} ${r.hired === 1 ? "time" : "times"} (${r.unscored} unscored), ${r.payers === null ? "payments unavailable" : `${r.payers} paying addresses, paid ${fromUnits(r.paid)} USDC`}, market refunded ${fromUnits(r.back)} USDC`);
  if (r.read || r.whole) {
    console.log(`  ${r.done} done, ${r.failures} failed, ${r.read ? r.silent + " without an answer" : "small jobs unavailable"}, ${fromUnits(r.lost)} USDC lost from stake`);
    console.log(`  ${r.share === null ? "too early to tell" : `${r.share} of 100 done`}`);
  }
  if (!papers) {
    unseen++;
    console.log(`  CAN'T SEE  its receipts: ${at ? `${at} doesn't give them${why && `: ${why.replace(/\.$/, "")}`}` : "its owner lists no address"}. Small-job outcomes are unknown.`);
    continue;
  }
  for (const x of papers.receipts) check(signedReceipt(owner, jari.market.id, x, x.sig), `the owner's signature under job ${x.job}`);
  check(r.receipts.length === papers.receipts.length, `${papers.receipts.length} receipts, and not all of them belong to a payment on Stellar`);
  check(!r.unexplained, `${r.unexplained} limits paid more than their receipts say`);
  console.log(`  ${r.refused} turned away, ${r.stopped} stopped by the payer`);
  console.log(`  ${papers.receipts.length} receipts signed by the owner, ${r.both} of them by the payer too${r.wait === null ? "" : `; half began within ${(r.wait / 1000).toFixed(1)} s`}`);
}
console.log(bad ? `\n${bad} wrong` : unseen ? "\nWhat can be seen agrees" : "\nEverything agrees");
process.exit(bad ? 1 : unseen ? 2 : 0);
