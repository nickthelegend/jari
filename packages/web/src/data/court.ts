/**
 * Whole jobs at a fixed price, with the agent's own money behind them. Everything is read from the ledger and Stellar's events; what
 * this browser ordered is remembered here too, because public servers forget events after about a week.
 */
import { useEffect, useState } from "react";
import { COURT, JariError, courtJobId, courtNow, courtTerms, drandSignature, drandTime, savedWorkIds, textHash, type CourtEnd, type CourtJob, type CourtStep, type CourtWords, type Hex, type Stake } from "@jari/sdk";
import { P, forget, forgetPrefix, load, useChain } from "./chain";
import { store } from "./local";
import { pageOf } from "./paymentPage";
import { buy } from "./purchase";
import { D, runs } from "./recorded";
import type { AgentRow } from "./nodes";
import { nowSecs, paying, readyWallet, refreshWallet, stillOnline, wallet, type Step } from "./seat";

export const workPath = (id: string) => `/work/${id}`;
export const court = () => {
  if (!P.court) throw new Error("This page's contracts have no whole jobs.");
  return P.court;
};
/** An agent that takes whole jobs says from which price. */
export const takesJobs = (r: AgentRow) => Boolean(P.court && r.card.task && !r.card.trades);
/** Our own voters, by the list this page was built with. What a registry entry says about itself doesn't count. */
export const ourVoter = (owner: string) => ((D.voters ?? []) as string[]).includes(owner);

// ---------------------------------------------------------------- jobs that were recorded with this repository
interface Recorded {
  case: string;
  job: Record<string, any>;
  text: string;
  answer: string | null;
  votes: { voter: string; done: boolean; reason: string; tx: string }[];
  paid: { toPayer: string; toOwner: string; toVoters: string } | null;
  steps: { what: string; tx: string; at: string }[];
}
const secs = (iso: string) => Math.floor(Date.parse(iso) / 1000);
const recorded: Recorded[] = runs.filter((r) => r.data.kind === "jari-court" && r.data.court === D.contracts.court?.contract).flatMap((r) => r.data.cases);
/** The words of a recorded job, for when Stellar's public server has dropped them. The hashes on the ledger still decide. */
function savedWords(j: Pick<CourtJob, "id" | "text" | "answer">): CourtWords | null {
  const r = recorded.find((x) => x.job.id === j.id);
  if (!r || textHash(r.text) !== j.text) return null;
  return {
    text: r.text,
    answer: r.answer && j.answer && textHash(r.answer) === j.answer ? r.answer : null,
    votes: r.votes,
    paid: r.paid && { toPayer: BigInt(r.paid.toPayer), toOwner: BigInt(r.paid.toOwner), toVoters: BigInt(r.paid.toVoters) },
    steps: r.steps.map((s) => ({ what: s.what, tx: s.tx, at: secs(s.at) })),
  };
}

/** The state of a job in a few words, for a list. */
export const STATE: Record<string, string> = { open: "Waiting", taken: "In work", answered: "Look at it", voting: "Voting", untaken: "Not taken", accepted: "Accepted", quiet: "Paid without an answer from the customer", late: "No answer", notDone: "Not done", done: "Done", undecided: "No majority" };

// ---------------------------------------------------------------- everybody's jobs
export interface Work {
  id: Hex;
  agent: string;
  owner: string;
  person: string;
  payer: string;
  price: bigint;
  text: string;
  /** Seconds. */
  at: number;
  step: CourtStep;
  end: CourtEnd | null;
}
/** Every whole job of the last week, and the recorded ones, newest first. */
export async function courtOrders(): Promise<Work[]> {
  if (!P.court) return [];
  const { orders } = await P.court.ordersFor(null);
  const text = new Map([...recorded.map((r) => [r.job.id as string, r.text] as const), ...orders.map((o) => [o.id, o.text] as const)]);
  const ids = [...new Set([...text.keys(), ...savedWorkIds(P.court.id)])];
  const jobs = await P.court.jobs(ids);
  return jobs
    .flatMap((j) => (j ? [{ id: j.id, agent: j.agent, owner: j.owner, person: j.person, payer: j.payer, price: j.price, text: text.get(j.id) ?? `Job ${j.id.slice(0, 10)}`, at: j.madeAt, step: j.step, end: j.end }] : []))
    .sort((a, b) => b.at - a.at);
}

// ---------------------------------------------------------------- my jobs
interface Mine {
  id: Hex;
  owner: string;
  agent: string;
  text: string;
  price: string;
  at: number;
}
const KEY = "jari.work.v1";
const read = (): Mine[] => {
  try {
    const v = JSON.parse(store.get(KEY) ?? "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
};
const remember = (m: Mine) => store.set(KEY, JSON.stringify([m, ...read().filter((x) => x.id !== m.id)].slice(0, 60)));
/** This wallet's jobs: the ones this browser ordered, and those of the last week that name it. */
export async function myWork(): Promise<Work[]> {
  const me = wallet().publicKey();
  const kept = read();
  const c = court();
  const week = await c.ordersFor(null).then((x) => x.orders.filter((o) => o.person === me), () => []);
  const text = new Map([...week.map((o) => [o.id, o.text] as const), ...kept.map((m) => [m.id, m.text] as const)]);
  const jobs = await c.jobs([...text.keys()]);
  return jobs
    .flatMap((j) => (j && j.person === me ? [{ id: j.id, agent: j.agent, owner: j.owner, person: j.person, payer: j.payer, price: j.price, text: text.get(j.id)!, at: j.madeAt, step: j.step, end: j.end }] : []))
    .sort((a, b) => b.at - a.at);
}

// ---------------------------------------------------------------- one job
export interface Whole {
  job: CourtJob;
  words: CourtWords;
}
const whole = async (id: Hex): Promise<Whole | null> => {
  const job = await court().job(id);
  if (!job) return null;
  const words = await court().words(job).catch(() => null);
  const kept = savedWords(job);
  const mine = read().find((m) => m.id === id);
  return { job, words: { text: words?.text ?? kept?.text ?? (mine && textHash(mine.text) === job.text ? mine.text : null), answer: words?.answer ?? kept?.answer ?? null, votes: words?.votes.length ? words.votes : (kept?.votes ?? []), paid: words?.paid ?? kept?.paid ?? null, steps: words?.steps.length ? words.steps : (kept?.steps ?? []) } };
};
/** One job, read again every few seconds while it isn't over. */
export function useWork(id: string): { data: Whole | null | undefined; error: string | null; again: () => void } {
  const good = /^[0-9a-f]{64}$/.test(id);
  const q = useChain(good ? `work:${id}` : null, () => whole(id));
  const [kept, keep] = useState<Whole | null | undefined>(undefined);
  useEffect(() => void (q.status === "ok" && keep(q.data)), [q.status, q.data]);
  const over = kept?.job.step === "over";
  const { retry } = q;
  useEffect(() => {
    if (over || !good) return;
    const t = setInterval(() => document.visibilityState === "visible" && retry(), 6000);
    return () => clearInterval(t);
  }, [over, good, retry]);
  return { data: good ? kept : null, error: q.error ?? null, again: retry };
}
export const useStakeOf = (owner: string, agent: string | undefined) => useChain(P.court && owner && agent ? `stake:${owner}/${agent}` : null, () => court().stakeOf(owner, agent!));
export const free = (s: Stake | null | undefined) => s?.free ?? 0n;

// ---------------------------------------------------------------- paying, and every step after it
export const minutes = { least: 3, say: COURT.minSay / 60 };
export interface Order {
  row: AgentRow;
  text: string;
  price: bigint;
  /** Seconds the agent has for its answer, and the person after that. */
  answerIn: number;
  sayIn: number;
}
export const bytes = (s: string) => new TextEncoder().encode(s).length;
/** Numbers of jobs that a payment was sent for, by what was ordered. */
const sent = new Map<string, Hex>();
/** Pays for a whole job. Its number is known before the payment, so one whose answer got lost is found and not paid twice. */
export async function order(o: Order, step: (s: Step) => void): Promise<Hex> {
  const { row, price } = o;
  const text = o.text.trim();
  const me = wallet().publicKey();
  const t = courtTerms(price);
  const what = `work/${row.owner.address}/${row.card.id}/${price}/${textHash(text)}`;
  const got = await buy<{ salt: Hex; id: Hex; due: number; until: number }, { id: Hex; hash: string }>(what, {
    terms: () => {
      const salt = [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, "0")).join("");
      return { salt, id: courtJobId(me, salt), due: 0, until: 0 };
    },
    ready: async () => {
      // an earlier press went through, and this page hadn't heard
      const was = sent.get(what);
      if (was && (await court().job(was))) return { id: was, hash: "" };
      await readyWallet(t.total, step);
      const card = await stillOnline(row);
      if (!card.task || price < BigInt(card.task)) throw new Error(`${row.card.name} doesn't take jobs at this price now. Nothing was paid.`);
      const [stake, none] = await Promise.all([court().stakeOf(row.owner.address, row.card.id), court().noVoters({ owner: row.owner.address, person: me, payer: me })]);
      if (free(stake) < t.reserve) throw new Error(`${row.card.name} has too little of its stake free for this job. Nothing was paid.`);
      if (none) throw new Error(`${none} Nothing was paid.`);
    },
    pay: async (terms) => {
      step({ id: "hire", note: "Paying into the contract" });
      const due = (terms.due ||= nowSecs() + o.answerIn);
      const until = (terms.until ||= due + o.sayIn);
      sent.set(what, terms.id);
      const tx = await paying(step, (P) => P.court!.hire(wallet(), { owner: row.owner.address, agent: row.card.id, price, text, due, until, salt: terms.salt }), { job: terms.id }).catch(async (e) => {
        // sent and not seen, or sent twice: the ledger knows whether this job is there
        if (await court().job(terms.id).catch(() => null)) return { hash: "" };
        if (e instanceof JariError && e.detail.name === "TooFew") throw new Error("Fewer than three voters are there right now, so the contract takes no job. Nothing was paid.");
        throw e;
      });
      return { id: terms.id, hash: tx.hash };
    },
    show: ({ hash }) => step({ id: "hire", note: "Paid. The contract holds it", ok: true, ...(hash && { hash }) }),
  });
  pageOf(step)?.shown();
  sent.delete(what);
  remember({ id: got.id, owner: row.owner.address, agent: row.card.id, text, price: String(price), at: nowSecs() });
  forget("work:mine", "court:orders");
  void refreshWallet();
  return got.id;
}
const SAY: Record<"accept" | "cancel" | "clawBack" | "end" | "draw", [string, string]> = {
  accept: ["Paying the agent", "The agent is paid"],
  cancel: ["Cancelling", "Your money is back"],
  clawBack: ["Asking for your money back", "Asked"],
  end: ["Ending it", "It is over"],
  draw: ["Drawing three voters", "Three voters are drawn"],
};
/** One step of a job. The ledger refuses what isn't this wallet's to do. */
export async function move(what: keyof typeof SAY, job: CourtJob, step: (s: Step) => void, accepted: () => void) {
  const me = wallet();
  await buy(`work/${what}/${job.id}`, {
    ready: () => readyWallet(0n, step),
    pay: async () => {
      step({ id: what, note: SAY[what][0] });
      if (what === "draw") {
        const at = drandTime(job.round) + 3 - nowSecs();
        if (at > 0) await new Promise((r) => setTimeout(r, at * 1000));
        const signature = await drandSignature(job.round);
        return paying(step, (P) => P.court!.draw(me, job.id, signature));
      }
      return paying<{ hash: string }>(step, (P) => P.court![what](me, job.id));
    },
    show: ({ hash }) => {
      step({ id: what, note: SAY[what][1], ok: true, hash });
      if (what === "accept") accepted();
    },
  });
  forget(`work:${job.id}`, "work:mine", "court:orders", "jari:ledger");
  forgetPrefix("jari:rankings:", "stakes:", "stake:");
  void refreshWallet();
}
export { courtNow, courtTerms };
