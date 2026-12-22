/**
 * pnpm record:rent: somebody rents a trading agent, on Stellar testnet. The owner's server and the agent have to be running.
 *
 * A wallet that has never been here rents it for one hour and asks for its calls. It keeps what the server said while a call
 * was still sealed, checks it against the seal on chain, and once the agent has opened that call it compares again: the
 * same coin and the same direction. Somebody who hasn't paid gets nothing. When the hour is over the owner claims it.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { Keypair } from "@stellar/stellar-sdk";
import { buyUsdc, connect, ensureFunded, fromUnits, matchesSeal, newCalls, nodeInfo, readAgent, readCalls, savedRecord, seeCalls, toUnits, type AgentRef, type CallMessage } from "../packages/sdk/src/index.ts";
import { ROOT } from "./lib.ts";

const url = (process.env.JARI_NODE_URL ?? "http://localhost:8790").replace(/\/$/, "");
const AGENT = process.argv[2] ?? "snapback";
const c = connect(JSON.parse(readFileSync(`${ROOT}deployments/testnet.json`, "utf8")));
const nap = (ms: number) => new Promise((r) => setTimeout(r, ms));
const iso = (secs: number) => new Date(secs * 1000).toISOString();
const say = (s: string) => console.log(`${new Date().toISOString().slice(11, 19)}Z  ${s}`);

const info = await nodeInfo(url);
const card = info.agents.find((a) => a.id === AGENT);
if (!card?.trades?.record) throw new Error(`${AGENT} isn't a trading agent with a record here`);
if (card.state !== "online") throw new Error(`${AGENT} is ${card.state}: ${card.reason}`);
const hour = card.plans.find((p) => p.every === "hour");
if (!hour) throw new Error(`${AGENT} has no hourly plan`);
const ref: AgentRef = { contract: c.record!.id, owner: info.owner, n: card.trades.record.n };

// ---------------------------------------------------------------- renting it
const me = Keypair.random();
await ensureFunded(c.chain, me.publicKey());
const usdc = await buyUsdc(c.chain, me, toUnits(1));
say(`a new wallet ${me.publicKey()}  ${usdc.hash}`);
const plan = await c.market.plan(BigInt(hour.id));
const bought = await c.market.subscribe(me, plan.id, 1);
const sub = bought.returnValue;
say(`${card.name} for one hour, ${fromUnits(plan.pricePerPeriod)} USDC, subscription ${sub}  ${bought.hash}`);

const stranger = Keypair.random();
const refused = await seeCalls({ url, info, agent: AGENT, sub: String(sub), key: stranger }).then(() => null, (e) => ({ code: e.code as string, message: e.message as string }));
if (!refused) throw new Error("somebody who hasn't paid saw the calls");
say(`somebody else asks with the same subscription: ${refused.message}`);

// ---------------------------------------------------------------- its calls, while they are sealed
interface Seen {
  message: CallMessage;
  seenAt: string;
  seal: string;
}
const seen = new Map<number, Seen>();
let { key, calls } = await seeCalls({ url, info, agent: AGENT, sub: String(sub), key: me });
const look = async () => {
  const on = await readAgent(c.chain, ref);
  for (const m of calls) {
    const sealed = on?.open.find((x) => x.index === m.index);
    if (seen.has(m.index) || !sealed) continue;
    if (!matchesSeal(m, ref, sealed)) throw new Error(`call ${m.index} isn't what was sealed on chain`);
    if (Date.now() / 1000 >= m.endsAt) continue; // its outcome is known: this proves nothing any more
    seen.set(m.index, { message: m, seenAt: new Date().toISOString(), seal: sealed.seal });
    // what it says stays out of the log until the agent has opened it
    say(`call ${m.index} seen ${Math.round((m.endsAt - Date.now() / 1000) / 60)} minutes before it ends, and it matches the seal on chain`);
  }
};
await look();
const until = Date.now() + 3 * 3600_000;
let opened: Awaited<ReturnType<typeof readCalls>>["calls"][number] | undefined;
while (!opened) {
  if (Date.now() > until) throw new Error("no call was seen sealed and then opened within three hours");
  await nap(20_000);
  calls = (await newCalls(url, key).catch(() => seeCalls({ url, info, agent: AGENT, sub: String(sub), key: me }).catch(() => null)))?.calls ?? calls;
  await look();
  const first = Math.min(...seen.keys());
  if (!seen.size) continue;
  const now = await readAgent(c.chain, ref);
  if (now?.open.some((x) => x.index === first)) continue;
  const saved = await savedRecord(url, AGENT).catch(() => null);
  const all = await readCalls(c.chain, ref, saved?.events);
  opened = all.calls.find((x) => x.index === first && x.state !== "sealed");
  if (opened && !all.proven) opened = undefined; // the public server is a moment behind
}
const was = seen.get(opened.index)!;
if (opened.state === "missed") throw new Error(`call ${opened.index} was never opened`);
if (opened.coin !== was.message.coin || opened.up !== was.message.up) throw new Error("the call it opened isn't the one it showed");
say(`call ${opened.index} is open on chain: ${opened.coin} ${opened.up ? "up" : "down"}, as seen at ${was.seenAt}  ${opened.closeTx}`);

// ---------------------------------------------------------------- the owner is paid for the hour
const mine = async () => (await c.market.allSubs()).find((s) => s.id === sub)!;
const got = await mine();
const ends = Number(got.start) + Number(got.periodSecs);
say(`the hour ends at ${iso(ends)}`);
while (!(await mine()).claimed[0]) {
  if (Date.now() / 1000 > ends + 1200) throw new Error("the owner didn't claim within twenty minutes of the end");
  await nap(20_000);
}
say(`the owner claimed ${fromUnits(plan.pricePerPeriod)} USDC`);

const at = new Date().toISOString();
const file = `runs/rent-${at.replace(/[:.]/g, "-")}.json`;
const data = {
  kind: "jari-rent",
  network: "testnet",
  at,
  note: "Recorded by scripts/record-rent.ts: a new wallet rented a trading agent, saw a call while it was sealed, and the agent opened the same call later.",
  market: info.market,
  owner: info.owner,
  payer: me.publicKey(),
  record: ref,
  agent: { id: card.id, name: card.name },
  seat: { plan: hour.id, sub: String(sub), pricePerPeriod: String(plan.pricePerPeriod), usdcTx: usdc.hash, subscribeTx: bought.hash, ends: iso(ends), claimed: true },
  stranger: refused,
  call: { index: opened.index, seenAt: was.seenAt, startsAt: iso(was.message.startsAt), endsAt: iso(was.message.endsAt), seal: was.seal, salt: was.message.salt, coin: opened.coin, up: opened.up, why: was.message.why, commitTx: was.message.commitTx, openTx: opened.closeTx, startPrice: opened.startPrice, endPrice: opened.endPrice, resultPct: opened.resultPct },
};
writeFileSync(`${ROOT}${file}`, `${JSON.stringify(data, (_, v) => (typeof v === "bigint" ? String(v) : v), 1)}\n`);
say(`saved ${file}`);
process.exit(0);
