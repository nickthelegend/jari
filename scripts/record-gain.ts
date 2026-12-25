/**
 * pnpm record:gain: new wallets rent a trading agent with "No gain, no rent", one hour each, one after the other, on Stellar testnet.
 * The owner's server and the agent have to be running.
 *
 *   pnpm record:gain [--agent snapback] [--rentals 6] [--most 24] [--go-on runs/gain-….json]
 *
 * It rents as soon as the last rental is over, whatever the agent does, and picks neither the hour nor the call. After `--rentals` it goes
 * on until one rent went back and one went to the owner, but takes no more than `--most`. Nobody here settles anything: the agent does.
 * Each renter asks the server for the calls and gets their own, checked against the seal on chain. What a call says never gets into the log.
 * The file is saved after every step, so a run that was cut off goes on with `--go-on`.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { Keypair } from "@stellar/stellar-sdk";
import { buyUsdc, connect, ensureFunded, eventsOf, fromUnits, inRental, matchesSeal, native, nodeInfo, readAgent, seeCalls, sv, toUnits, type AgentRef, type GainRental, type Offer } from "../packages/sdk/src/index.ts";
import { ROOT, readDeployment } from "./lib.ts";

const arg = (name: string) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : undefined);
const HOUR = 3600;
/** The contract needs up to 15 hours after a rental to say that the rent goes back, and up to 39 for one with a gain. */
const PATIENCE = 40 * HOUR;
const url = (process.env.JARI_NODE_URL ?? "http://localhost:8790").replace(/\/$/, "");
const now = () => Math.floor(Date.now() / 1000);
const nap = (ms: number) => new Promise((r) => setTimeout(r, ms));
const say = (s: string) => console.log(`${new Date().toISOString().slice(0, 19)}Z  ${s}`);
/** What must never happen ends the run. Anything else is said once and tried again: servers are away for a moment now and then. */
class Wrong extends Error {}
let trouble = "";
async function patiently<T>(what: string, job: () => Promise<T>): Promise<T | null> {
  try {
    const r = await job();
    trouble = "";
    return r;
  } catch (e) {
    if (e instanceof Wrong) throw e;
    const why = `${what}: ${(e as Error).message}`;
    if (why !== trouble) say(why);
    trouble = why;
    return null;
  }
}

interface Rented {
  who: string;
  k: number;
  usdc: string;
  rentTx: string;
  startsAt: number;
  endsAt: number;
  /** The calls this renter got to see, and when. */
  calls: { index: number; startsAt: number; endsAt: number; seenAt: string }[];
  settled?: { earned: boolean; gain: string; size: string; tx: string; at: string };
}
interface Run {
  kind: "jari-gain";
  network: "testnet";
  at: string;
  note: string;
  contract: string;
  agent: { id: string; name: string };
  record: AgentRef;
  offer: Record<keyof Offer, string>;
  /** The record before the first rental and at the end: how many calls, how many missed, and how many went through the contract. */
  before: { calls: number; missed: number; through: number };
  after?: { calls: number; missed: number; through: number };
  rentals: Rented[];
}

const p = connect(readDeployment());
const { chain, gain } = p;
if (!gain) throw new Error("this deployment has no contract for \"No gain, no rent\"");
const AGENT = arg("--agent") ?? "snapback";
const [want, most] = [Number(arg("--rentals") ?? 6), Number(arg("--most") ?? 24)];
const info = await nodeInfo(url);
const card = info.agents.find((a) => a.id === AGENT);
if (!card?.trades?.record) throw new Error(`${AGENT} isn't a trading agent with a record here`);
const ref: AgentRef = { contract: p.record!.id, owner: info.owner, n: card.trades.record.n };
const count = async () => {
  const [a, g] = [await readAgent(chain, ref), await gain.agent(ref)];
  if (!a || !g) throw new Error(`${card.name} isn't offered with "No gain, no rent"`);
  return { offers: g.offers, counts: { calls: a.made, missed: a.missed, through: g.made } };
};
const start = await count();
const offer = start.offers.find((o) => o.secs === HOUR);
if (!offer) throw new Error(`${card.name} has no offer for one hour`);

const old = arg("--go-on");
const at = new Date().toISOString();
const file = old ?? `runs/gain-${at.replace(/[:.]/g, "-")}.json`;
const run: Run = old
  ? JSON.parse(readFileSync(`${ROOT}${old}`, "utf8"))
  : {
      kind: "jari-gain", network: "testnet", at,
      note: "Recorded by scripts/record-gain.ts: our own new wallets rented an agent with \"No gain, no rent\", one hour each, one after the other. Neither the hours nor the calls were chosen.",
      contract: gain.id, agent: { id: card.id, name: card.name }, record: ref, offer: { secs: String(offer.secs), price: String(offer.price), floor: String(offer.floor) }, before: start.counts, rentals: [],
    };
if (run.contract !== gain.id || run.record.owner !== ref.owner || run.record.n !== ref.n) throw new Error(`${file} is about another agent`);
const save = () => writeFileSync(`${ROOT}${file}`, `${JSON.stringify(run, null, 1)}\n`);
save();
say(`${card.name}, ${fromUnits(offer.price)} USDC for an hour. ${start.counts.calls} calls so far, ${start.counts.missed} missed. Saved in ${file}`);

// ---------------------------------------------------------------- renting it, again and again
/** Only in memory: after a restart the calls of that one rental stay unseen, and nothing else is lost. */
let me: { key: Keypair; rental: GainRental; of: Rented } | null = null;

/** A wallet whose rent was refused is kept for the next try. */
let ready: { key: Keypair; usdc: string } | null = null;

async function rent() {
  if (!ready) {
    const key = Keypair.random();
    await ensureFunded(chain, key.publicKey());
    ready = { key, usdc: (await buyUsdc(chain, key, toUnits(1))).hash };
  }
  const { key, usdc } = ready;
  // a call that may have gone past the contract holds new rentals up, for ten minutes at the most
  const tx = await gain!.rent(key, { owner: ref.owner, n: ref.n, offer: offer! });
  ready = null;
  const rental = (await gain!.rental({ who: key.publicKey(), k: tx.returnValue }))!;
  const of: Rented = { who: rental.who, k: rental.k, usdc, rentTx: tx.hash, startsAt: rental.startsAt, endsAt: rental.endsAt, calls: [] };
  run.rentals.push(of);
  me = { key, rental, of };
  save();
  say(`rental ${run.rentals.length}: a new wallet ${of.who.slice(0, 8)} pays ${fromUnits(offer!.price)} USDC, until ${new Date(of.endsAt * 1000).toISOString().slice(11, 19)}  ${tx.hash}`);
  if (run.rentals.length > 1) return;
  const refused = await seeCalls({ url, info, agent: AGENT, gain: rental, key: Keypair.random() }).then(() => null, (e) => (e as Error).message);
  if (!refused) throw new Wrong("somebody who hasn't paid saw the calls");
  say(`somebody else asks with the same rental: ${refused}`);
}
async function look({ key, rental, of }: NonNullable<typeof me>) {
  const { calls } = await seeCalls({ url, info, agent: AGENT, gain: rental, key });
  for (const m of calls) {
    if (of.calls.some((x) => x.index === m.index)) continue;
    if (!inRental(rental, m)) throw new Wrong(`call ${m.index} doesn't start in this rental, and its renter saw it`);
    const sealed = (await readAgent(chain, ref))?.open.find((x) => x.index === m.index);
    if (!sealed) continue; // the public server is a moment behind
    if (!matchesSeal(m, ref, sealed)) throw new Wrong(`call ${m.index} isn't what is sealed on chain`);
    of.calls.push({ index: m.index, startsAt: m.startsAt, endsAt: m.endsAt, seenAt: new Date().toISOString() });
    save();
    say(`rental ${run.rentals.indexOf(of) + 1} sees call ${m.index}, ${Math.round((m.endsAt - now()) / 60)} minutes before it ends. It matches the seal on chain`);
  }
}
async function settled() {
  const waiting = run.rentals.filter((r) => !r.settled && r.endsAt < now());
  if (!waiting.length) return;
  const got = (await gain!.rentals(waiting)).flatMap((r, i) => (r && r.earned !== null ? [waiting[i]] : []));
  if (!got.length) return;
  const { events } = await eventsOf(chain, gain!.id, [sv.symbol("gain"), sv.symbol("settle"), sv.address(ref.owner), sv.u32(ref.n)]);
  for (const r of got) {
    const e = events.find((x) => ((v) => v[0] === r.who && Number(v[1]) === r.k)(native(x.value) as unknown[]));
    if (!e) continue; // the public server is a moment behind
    const [, , earned, price, sum, size] = native(e.value) as [string, number, boolean, bigint, bigint, bigint];
    r.settled = { earned, gain: String(sum), size: String(size), tx: e.txHash, at: e.ledgerClosedAt };
    save();
    say(`rental ${run.rentals.indexOf(r) + 1}: its calls made ${Number(sum) / 1e7} of the pretend 10,000. ${fromUnits(price)} USDC ${earned ? "go to the owner" : "go back to the renter"}, ${Math.round((Date.parse(e.ledgerClosedAt) / 1000 - r.endsAt) / 60)} minutes after its end  ${e.txHash}`);
  }
}
const ends = () => new Set(run.rentals.flatMap((r) => (r.settled ? [r.settled.earned] : []))).size;
const full = () => run.rentals.length >= most || (run.rentals.length >= want && ends() === 2);

const latest = now() + most * HOUR + PATIENCE;
for (;; await nap(20_000)) {
  const last = run.rentals.at(-1);
  if (!full() && (!last || last.endsAt <= now())) await patiently("it can't be rented now", rent);
  const mine = me as { key: Keypair; rental: GainRental; of: Rented } | null;
  if (mine && now() < mine.of.endsAt) await patiently("the calls", () => look(mine));
  await patiently("the rents", settled);
  if (full() && run.rentals.every((r) => r.settled)) break;
  if (now() > (full() ? last!.endsAt + PATIENCE : latest)) {
    say("some rents still wait, and this run waits no longer");
    break;
  }
}

run.after = (await count()).counts;
save();
const [paid, back] = [true, false].map((x) => run.rentals.filter((r) => r.settled?.earned === x));
const d = { calls: run.after.calls - run.before.calls, through: run.after.through - run.before.through, missed: run.after.missed - run.before.missed };
say(`${run.rentals.length} rentals: ${back.length} rents went back, ${paid.length} went to the owner, ${run.rentals.length - paid.length - back.length} still wait. ${run.rentals.filter((r) => r.calls.length).length} renters saw their call before it ended`);
say(`its record: ${d.calls} more calls, ${d.through} of them through the contract, ${d.missed} missed`);
say(`saved ${file}`);
process.exit(0);
