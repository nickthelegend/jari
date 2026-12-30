/**
 * Money that reached agent owners, newest first. The amounts come from the market contract. Its plan says which agent it
 * was, and the network's events say when and in which transaction.
 */
import { eventsOf, newestEvents, sv, type JariEvent } from "@jari/sdk";
import { scValToNative } from "@stellar/stellar-sdk";
import { JARI, P } from "./chain";
import { isOurs } from "./nodes";
import { runs } from "./recorded";

/** The first payment channel made by Jari; the ones before belong to the earlier work. */
const FIRST = 3n;
export interface Paid {
  id: string;
  agent: string;
  /** Whose agent it is, and who paid. A contract that pays is a budget, or friends who split a seat. */
  owner: string;
  from: string;
  how: string;
  paid: bigint;
  back: bigint;
  /** Seconds. */
  at: number;
  tx: string;
}
const range = (from: bigint, to: bigint) => Array.from({ length: Math.max(0, Number(to - from)) }, (_, i) => from + BigInt(i));
const agentOf = (plan: string) => plan.replace(/, by the (hour|week)$/, "");

/** Whole jobs that ended, and what their agents were paid. */
async function wholeJobs(): Promise<Paid[]> {
  if (!P.court) return [];
  const { events } = await eventsOf(P.chain, P.court.id, [sv.symbol("court"), sv.symbol("end"), null, null]);
  const ends = events.flatMap((e) => {
    const [, toPayer, toOwner] = scValToNative(e.value) as [unknown, bigint, bigint, bigint];
    return toOwner > 0n ? [{ id: Buffer.from(scValToNative(e.topic[2]) as Uint8Array).toString("hex"), back: BigInt(toPayer), paid: BigInt(toOwner), at: Date.parse(e.ledgerClosedAt) / 1000, tx: e.txHash }] : [];
  });
  const jobs = await P.court.jobs(ends.map((e) => e.id));
  return ends.flatMap((e, i) => (jobs[i] ? [{ ...e, id: `w${e.id}`, agent: jobs[i]!.agent.replace(/^./, (c) => c.toUpperCase()), owner: jobs[i]!.owner, from: jobs[i]!.payer, how: "a whole job" }] : []));
}

/** Visits saved in runs/: they outlast the seven days the network keeps its events. */
const saved = new Map(
  runs
    .filter((r) => r.data.kind === "jari-ask")
    .map((r) => r.data as any)
    .map((d) => [d.metered.channel as string, { agent: d.agent.name as string, tx: d.metered.closed.hash as string, at: Date.parse(d.at) / 1000 }]),
);

export async function ledger(): Promise<Paid[]> {
  const none = () => [] as JariEvent[];
  const [n, subs, splits, closed, claims, whole] = await Promise.all([P.market.channelCount(), P.market.allSubs(), P.split?.all() ?? [], newestEvents(P.chain, P.market.id, "channel.closed", 60).catch(none), newestEvents(P.chain, P.market.id, "sub.claim", 20).catch(none), wholeJobs().catch(() => [])]);
  const channels = (await P.market.channels(range(n - 80n > FIRST ? n - 80n : FIRST, n))).filter((c) => c.status === "Closed" && c.settled > 0n);
  // where one place is ours, part of the money was ours all along: that is no renter, and isn't listed as one
  const ours = new Set(splits.flatMap((s) => (s.sub !== null && s.members.some((m) => isOurs(m.address)) ? [s.sub] : [])));
  // agents sell by the hour and the week; other lengths are our tests
  const seats = subs.filter((s) => !ours.has(s.id) && s.plan >= JARI.plan && (s.periodSecs === 3600n || s.periodSecs === 604_800n) && Object.keys(s.claimed).length);
  const ids = [...new Set([...channels.flatMap((c) => (c.plan === null ? [] : [c.plan])), ...seats.map((s) => s.plan)])];
  const names = new Map((await P.market.plans(ids)).map((p) => [p.id, agentOf(p.name)]));
  const event = (list: JariEvent[], id: bigint) => list.find((e) => BigInt(e.fields.id) === id);
  const when = (e: JariEvent) => ({ tx: e.txHash, at: Date.parse(e.closedAt) / 1000 });
  return [
    ...whole,
    ...channels.flatMap((c) => {
      const kept = saved.get(String(c.id));
      const e = event(closed, c.id);
      const agent = (c.plan !== null && names.get(c.plan)) || kept?.agent;
      const at = e ? when(e) : kept;
      return agent && at ? [{ id: `c${c.id}`, agent, owner: c.payee, from: c.payer, how: "by the word", paid: c.settled, back: c.refunded, at: at.at, tx: at.tx }] : [];
    }),
    ...seats.flatMap((s) => {
      const e = event(claims, s.id);
      const got = Object.keys(s.claimed).length;
      const every = s.periodSecs === 3600n ? "hour" : "week";
      return e ? [{ id: `s${s.id}`, agent: names.get(s.plan)!, owner: s.provider, from: s.subscriber, how: got === 1 ? `a seat, one ${every}` : `a seat, ${got} ${every}s`, paid: s.pricePerPeriod * BigInt(got), back: s.refunded, ...when(e) }] : [];
    }),
  ]
    .sort((a, b) => b.at - a.at);
}
