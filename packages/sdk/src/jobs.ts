/**
 * The record of an agent that does jobs: what it was hired for, and how each job ended.
 *
 * Small jobs use the market and signed receipts. Whole jobs use permanent court stake counters. The market contract has every limit and every seat: who paid, for which agent, and
 * what was paid or came back. Nobody can leave one of those out. And a receipt for each job, which the agent's owner signs
 * and, when it is what they got, the person who paid signs too. A limit that ended on Stellar with nothing paid and no
 * receipt counts as "no answer", unless the person who set it signed that they never asked. So an owner who keeps a bad
 * receipt to themselves makes the record worse, not better.
 *
 * What it can't tell: whether the work was good, and whether an owner hired their own agent from another wallet. So it
 * says how many different wallets paid.
 */
import { Keypair, StrKey, hash } from "@stellar/stellar-sdk";
import { call } from "./ask.js";
import archive from "./work-history.json" with { type: "json" };
import { settledJobs } from "./income.js";
import type { CustomerPayment } from "./customers.js";
import { paidAmount, type Archive } from "./customer-events.js";
import type { CourtJob, Stake } from "./court.js";
import { OURS, type Jari } from "./deployments.js";
import { payRef, type AnswerReceipt, type Ending, type NodeInfo } from "./seat.js";
import type { Channel, Plan, Sub } from "./types.js";

const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
const sha = (s: string) => hex(hash(Buffer.from(s, "utf8")));

/** One job, as everybody may see it: no question, no answer, and no hash that a guess could be tried on. */
export interface JobReceipt extends Omit<AnswerReceipt, "questionHash" | "answerHash" | "blind" | "signed"> {
  /** The agent's name, as its plans on Stellar carry it. */
  name: string;
  /** What one unit of this work is: ten words, or a second. */
  unit: "ten words" | "second";
  /** Units that were delivered, paid for or not. */
  due: number;
  /** Milliseconds from the question to the first word, or to the end when there was none. */
  wait: number;
  /** sha256 over a random number that only the payer has, and the hashes of both texts. */
  texts: string;
  /** The owner's signature. */
  sig: string;
  /** The payer's, over the same bytes. Missing when they went away, or when it isn't what they got. */
  seen?: { by: string; sig: string };
}
export const textsHash = (blind: string, questionHash: string, answerHash: string) => sha(`${blind}\n${questionHash}\n${answerHash}`);

/** The bytes both sides sign (SEP-53 framing, like a question). */
export function receiptHash(market: string, r: Omit<JobReceipt, "sig" | "seen">): Buffer {
  const body = ["jari-job1", market, r.owner, r.agent, r.name, r.model, payRef(r.pay), r.job, r.words, r.unit, r.due, r.units, r.cost, r.total, r.ending, r.wait, r.secs, r.texts, r.at].join("\n");
  return Buffer.from(hash(Buffer.from(`Stellar Signed Message:\n${body}`, "utf8")));
}
export const signReceipt = (kp: Keypair, market: string, r: Omit<JobReceipt, "sig" | "seen">) => hex(kp.sign(receiptHash(market, r)));
export function signedReceipt(address: string, market: string, r: JobReceipt, sig: string): boolean {
  if (!/^[0-9a-f]{128}$/.test(sig)) return false;
  try {
    return Keypair.fromPublicKey(address).verify(receiptHash(market, r), Buffer.from(sig, "hex"));
  } catch {
    return false;
  }
}

/** The person who set a limit says that they never asked anything on it. */
export interface Unused {
  channel: string;
  sig: string;
}
const unusedHash = (market: string, channel: string) => Buffer.from(hash(Buffer.from(`Stellar Signed Message:\n${["jari-unused1", market, channel].join("\n")}`, "utf8")));
export const signUnused = (commitKey: Keypair, market: string, channel: string): Unused => ({ channel, sig: hex(commitKey.sign(unusedHash(market, channel))) });
export function neverAsked(commitKey: string, market: string, u: Unused): boolean {
  if (!/^[0-9a-f]{128}$/.test(u.sig) || !/^[0-9a-f]{64}$/.test(commitKey)) return false;
  return Keypair.fromPublicKey(StrKey.encodeEd25519PublicKey(Buffer.from(commitKey, "hex"))).verify(unusedHash(market, u.channel), Buffer.from(u.sig, "hex"));
}

/** An agent's plans are called "Proofreader, by the hour". What stands before that is its name on Stellar. */
export const agentOfPlan = (name: string) => /^(.+), by the (hour|week)$/.exec(name)?.[1] ?? null;

/** Everything the market contract knows, read once for all agents. */
export interface MarketBooks {
  plans: Plan[];
  subs: Sub[];
  channels: Channel[];
}
const max = (a: bigint, b: bigint) => (a > b ? a : b);
const upTo = (n: bigint) => Array.from({ length: Number(n) }, (_, i) => i);
export async function marketBooks({ market }: Pick<Jari, "market">): Promise<MarketBooks> {
  const [plans, subs, channels] = await Promise.all([market.planCount(), market.subCount(), market.channelCount()]);
  const [p, s, c] = await Promise.all([market.plans(upTo(plans)), market.subs(upTo(subs)), market.channels(upTo(channels))]);
  return { plans: p, subs: s, channels: c };
}

const PAGE = 500;
/** What an owner publishes about an agent's jobs. */
export interface JobPapers {
  receipts: JobReceipt[];
  unused: Unused[];
}
/** GET /jobs/<agent>?from=: its receipts, oldest first. */
export interface JobPage extends JobPapers {
  total: number;
}
export async function jobPapers(url: string, agent: string): Promise<JobPapers> {
  const receipts: JobReceipt[] = [];
  for (;;) {
    const p = await call<JobPage>(`${url.replace(/\/$/, "")}/jobs/${encodeURIComponent(agent)}?from=${receipts.length}`, undefined, 10_000);
    receipts.push(...p.receipts);
    if (!p.receipts.length || receipts.length >= p.total) return { receipts, unused: p.unused };
  }
}
export const JOBS_PAGE = PAGE;

/** Under this many jobs, a record says "Too early to tell". */
export const ENOUGH_JOBS = 10;
/** Owners sign a receipt for every job since this moment, so a limit from before it says nothing without one. */
export const RECEIPTS_FROM = Date.UTC(2026, 11, 31) / 1000;

export interface JobsRecord {
  owner: string;
  /** Its name on Stellar. */
  name: string;
  /** False when small-job receipts are unavailable. Court results still count. */
  read: boolean;
  /** From Stellar: how often it was hired, by how many different wallets, what it was paid, and what came back. */
  hired: number;
  payers: number | null;
  limits: number;
  seats: number;
  taken: number;
  /** Hires with no scored outcome. A seat or limit can also have many answers. */
  unscored: number;
  wholePaid: bigint;
  paid: bigint;
  back: bigint;
  /** Accepted receipts, deduplicated by job. Whole jobs never come from this list. */
  receipts: JobReceipt[];
  unanswered: string[];
  whole: Stake | null;
  lost: bigint;
  /** Failures including refusals, as displayed in the record. */
  failures: number;
  counted: number;
  done: number;
  stopped: number;
  failed: number;
  refused: number;
  /** Limits that ended with nothing paid and no receipt, and nobody said that they were never used. */
  silent: number;
  /** Limits out of which more was paid than their receipts account for. */
  unexplained: number;
  /** Receipts that the payer signed too. */
  both: number;
  /** Half of its answers began within this many milliseconds. Null without three of them. */
  wait: number | null;
  /** Of 100 jobs, how many were done. The ones that the person stopped or didn't pay for are left out. Null while it is too early to tell. */
  share: number | null;
  /** Jobs for each of the last 14 days, today last. */
  days: number[];
  since: number | null;
}

/** Positive USDC settlements, independently of receipt availability. Stake
 * counters cover taken jobs even after events expire. Never infer a payer
 * from a counter, or count an unused deposit as income. */
export function workIncome(books: MarketBooks, owner: string, name: string, whole: Stake | null | undefined,
  jobs: (CourtJob | null)[], token?: string, index?: Archive, id = whole?.agent) {
  const plans = new Set(books.plans.filter((p) => p.provider === owner && agentOfPlan(p.name) === name).map((p) => p.id));
  const limits = books.channels.filter((c) => c.payee === owner && (!token || c.token === token) && c.plan !== null && plans.has(c.plan));
  const seats = books.subs.filter((s) => s.provider === owner && (!token || s.token === token) && plans.has(s.plan));
  const payments: CustomerPayment[] = [];
  for (const c of limits) if (paidAmount(c.settled)) payments.push({ payer: c.payer, amount: c.settled, tx: index?.market["channel" + c.id] });
  for (const s of seats) {
    const amount = s.pricePerPeriod * BigInt(Object.keys(s.claimed).length);
    if (paidAmount(amount)) payments.push({ payer: s.subscriber, amount, tx: index?.market["sub" + s.id] });
  }
  const paid = new Set<string>();
  let wholePaid = 0n;
  for (const j of jobs) {
    if (!j || !paidAmount(j.price) || j.owner !== owner || j.agent !== id || paid.has(j.id) || !["accepted", "quiet", "done"].includes(j.end ?? "")) continue;
    paid.add(j.id);
    wholePaid += j.price;
    payments.push({ payer: j.payer, amount: j.price, tx: index?.jobs[j.id] });
  }
  const taken = whole ? whole.done + whole.failed + whole.late + whole.running + whole.undecided : 0;
  const unnamed = !plans.size && books.channels.some((c) => c.payee === owner && (!token || c.token === token) && c.plan === null && c.settled > 0n);
  return { limits, seats, payments, taken, wholePaid, complete: !unnamed && paid.size === (whole?.done ?? 0) };
}

/**
 * The record of one agent. Its papers may come from anywhere: a receipt that the owner didn't sign, that names another
 * agent or that belongs to nobody who paid this owner is left out. `null`: they couldn't be read.
 */
export function jobsRecord(market: string, owner: string, name: string, books: MarketBooks, papers: JobPapers | null, now = Math.floor(Date.now() / 1000), from = RECEIPTS_FROM, whole: Stake | null = null, settled: (CourtJob | null)[] = [], token?: string): JobsRecord {
  if (whole && whole.owner !== owner) throw new Error("The stake belongs to another owner.");
  const income = workIncome(books, owner, name, whole, settled, token);
  const channels = new Map(books.channels.filter((c) => c.payee === owner).map((c) => [String(c.id), c]));
  const subs = new Map(books.subs.filter((s) => s.provider === owner).map((s) => [String(s.id), s]));

  const good = new Map<string, JobReceipt>();
  for (const r of papers?.receipts ?? []) {
    if (r.owner !== owner || r.name !== name || good.has(r.job) || !signedReceipt(owner, market, r, r.sig)) continue;
    if ("channel" in r.pay ? channels.has(r.pay.channel) : subs.has(r.pay.sub)) good.set(r.job, r);
  }
  const jobs = [...good.values()];
  const byChannel = group(jobs);

  // Money is attributed by plan. An owner cannot redirect it with a receipt.
  const { limits, seats } = income;
  const unused = new Map((papers?.unused ?? []).map((u) => [u.channel, u]));
  const unanswered: string[] = [];
  let unexplained = 0;
  for (const c of limits) {
    if (!papers || c.status === "Open" || Number(c.createdAt) < from) continue;
    const rs = byChannel.get(String(c.id)) ?? [];
    // a payment that was still on its way when the receipt was written is for words that were delivered: they count
    const said = rs.reduce((a, r) => max(a, BigInt(r.total) + BigInt(Math.max(0, r.due - r.units)) * c.pricePerCall), 0n);
    if (c.settled > said) unexplained++;
    else if (!rs.length) {
      const u = unused.get(String(c.id));
      if (!u || !neverAsked(c.commitKey, market, u)) unanswered.push(String(c.id));
    }
  }
  const signedToo = (r: JobReceipt) => {
    if (!r.seen || !signedReceipt(r.seen.by, market, r, r.seen.sig)) return false;
    return "channel" in r.pay ? r.seen.by === StrKey.encodeEd25519PublicKey(Buffer.from(channels.get(r.pay.channel)!.commitKey, "hex")) : r.seen.by === subs.get(r.pay.sub)!.subscriber;
  };
  const ended = (e: Ending[]) => jobs.filter((r) => e.includes(r.ending)).length;
  const [finished, stopped, errors, refused] = [ended(["finished"]), ended(["stopped", "limit", "unpaid", "killed"]), ended(["error"]), ended(["refused"])];
  const waits = jobs.filter((r) => r.due > 0).map((r) => r.wait).sort((a, b) => a - b);
  // The court already includes quiet payments in done. Late is separate from a lost vote.
  // Never add recent events again, even when we have the full text of a job.
  const done = finished + (whole?.done ?? 0);
  const failed = errors + (whole?.failed ?? 0) + (whole?.late ?? 0);
  const silent = unanswered.length;
  const of = done + failed + refused + silent;
  const today = Math.floor(now / 86_400);
  const days = Array<number>(14).fill(0);
  for (const r of jobs) {
    const ago = today - Math.floor(Date.parse(r.at) / 86_400_000);
    if (ago >= 0 && ago < 14) days[13 - ago]++;
  }
  const scored = new Set(jobs.filter((r) => ["finished", "error", "refused"].includes(r.ending)).map((r) =>
    "channel" in r.pay ? "c" + r.pay.channel : "s" + r.pay.sub));
  for (const id of unanswered) scored.add("c" + id);
  const unscored = limits.filter((c) => !scored.has("c" + c.id)).length + seats.filter((s) => !scored.has("s" + s.id)).length
    + (whole?.running ?? 0) + (whole?.undecided ?? 0);
  const starts = [...limits.map((c) => Number(c.createdAt)), ...seats.map((s) => Number(s.createdAt))];
  return {
    owner,
    name,
    read: papers !== null,
    hired: limits.length + seats.length + income.taken,
    limits: limits.length, seats: seats.length, taken: income.taken, unscored,
    payers: income.complete ? new Set(income.payments.map((p) => p.payer)).size : null,
    paid: income.payments.reduce((a, p) => a + p.amount, 0n),
    wholePaid: income.wholePaid,
    back: limits.reduce((a, c) => a + c.refunded, 0n) + seats.reduce((a, s) => a + s.refunded, 0n),
    receipts: jobs,
    unanswered,
    whole,
    lost: whole?.lost ?? 0n,
    failures: failed + refused,
    counted: of,
    done,
    stopped,
    failed,
    refused,
    silent,
    unexplained,
    both: jobs.filter(signedToo).length,
    wait: waits.length < 3 ? null : waits[Math.floor(waits.length / 2)],
    share: of < ENOUGH_JOBS ? null : Math.floor((100 * done) / of),
    days,
    since: starts.length ? Math.min(...starts) : null,
  };
}
function group(jobs: JobReceipt[]) {
  const m = new Map<string, JobReceipt[]>();
  for (const r of jobs) if ("channel" in r.pay) m.set(r.pay.channel, [...(m.get(r.pay.channel) ?? []), r]);
  return m;
}

/** Best first: the ones with enough jobs by their share, then by how many wallets hired them; the early ones after them. */
export const byRecord = (a: JobsRecord, b: JobsRecord) =>
  Number(b.share !== null) - Number(a.share !== null) || (b.share ?? 0) - (a.share ?? 0) || (b.payers ?? -1) - (a.payers ?? -1) || (b.done - (b.whole?.done ?? 0)) - (a.done - (a.whole?.done ?? 0)) || (a.name < b.name ? -1 : 1);

export interface RankedAgent extends JobsRecord {
  /** Its folder's name, as its owner's server calls it. */
  agent: string;
  url: string;
}
/** Recorded job ids locate evidence after event expiry. Always read outcomes from the ledger. */
export const savedWorkIds = (court: string) => archive.contract === court ? archive.jobs.map((j) => j.id) : [];
/** Public folder ids differ from the display names in the market's plans.
 * Keep our published list readable on a fresh client even with the server down. */
export const WORK_NAMES: Readonly<Record<string, string>> = { proofreader: "Proofreader", foreman: "Foreman", reviewer: "Code reviewer", watcher: "Page watcher" };
export const workId = (owner: string, name: string) =>
  (OURS.includes(owner) && Object.keys(WORK_NAMES).find((id) => WORK_NAMES[id] === name)) || name.toLowerCase().replace(/ /g, "-");

export interface WorkAgent {
  owner: string;
  agent: string;
  name: string;
  url: string;
}
export function publishedWork(owner: string): WorkAgent[] {
  return OURS.includes(owner) ? Object.entries(WORK_NAMES).map(([agent, name]) => ({ owner, agent, name, url: "" })) : [];
}

/** A single batch of ledger reads. Missing receipts and a failed court read are different:
 * the former leaves known court outcomes, the latter must never turn into zero failures. */
export async function workRecords(c: Jari, agents: WorkAgent[], books = marketBooks(c)): Promise<RankedAgent[]> {
  const all = [...new Map(agents.map((a) => [a.owner + "/" + a.agent, a])).values()];
  const [b, stakes, papers] = await Promise.all([
    books,
    c.court?.stakes(all),
    Promise.all(all.map((a) => a.url ? jobPapers(a.url, a.agent).catch(() => null) : null)),
  ]);
  const paid = stakes?.some((s) => s?.done) ? await settledJobs(c).catch(() => []) : [];
  return all.map(({ agent, url, owner, name }, i) => ({
    agent, url, ...jobsRecord(c.market.id, owner, name, b, papers[i], undefined, undefined, stakes?.[i], paid, c.deployment.tokens.usdc),
  })).sort(byRecord);
}

export async function rankings(c: Jari, owners: { url: string; info: Pick<NodeInfo, "owner" | "agents"> }[]): Promise<RankedAgent[]> {
  const listed = owners.flatMap(({ url, info }) => info.agents.filter((a) => !a.trades).map((a) => ({ url, owner: info.owner, agent: a.id, name: a.name })));
  return workRecords(c, [...OURS.flatMap(publishedWork), ...listed]);
}
