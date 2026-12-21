/**
 * A worker with no model behind it. It watches the referee for jobs that name
 * its key, works the answer out with plain code and hands it in. `pnpm start`
 * runs two of them as a separate process; the web app can run them in the
 * page. No Node imports.
 *
 * Quill answers honestly. Smudge does the same work and then gets one thing
 * wrong on purpose, so a refusal and a refund can be seen for real.
 */
import type { Keypair } from "@stellar/stellar-sdk";
import type { RefereeClient } from "./contracts/referee.js";
import type { EscrowClient } from "./contracts/escrow.js";
import { readEvents } from "./events.js";
import { LIMITS, utf8, type Quote, type RefAnswer, type RefTask } from "./referee.js";

export type WorkerId = "quill" | "smudge";
export const WORKERS: Record<WorkerId, { id: WorkerId; name: string; honest: boolean; line: string }> = {
  quill: { id: "quill", name: "Quill", honest: true, line: "Does the job properly." },
  smudge: { id: "smudge", name: "Smudge", honest: false, line: "Gets one thing wrong on purpose, so you can watch a refund." },
};

/** Sentences of a text with their byte offsets. */
export function sentences(text: string): Quote[] {
  const out: Quote[] = [];
  const re = /[^.!?\n]+(?:[.!?]+(?=\s|$)|[.!?](?=\S)[^.!?\n]*)*[.!?]*/g;
  for (const m of text.matchAll(re)) {
    const lead = m[0].length - m[0].trimStart().length;
    const s = m[0].trim();
    if (s) out.push({ at: utf8(text.slice(0, m.index + lead)).length, text: s });
  }
  return out;
}

/** Sentences that would count as quotes for this task. */
export function candidates(t: { text: string; word: string; minLen: number }): Quote[] {
  const w = t.word.toLowerCase();
  return sentences(t.text).filter((s) => {
    const n = utf8(s.text).length;
    return n >= t.minLen && n <= LIMITS.quote && s.text.toLowerCase().includes(w);
  });
}

/** Indices of the lines that add up to `target`, or null when none do. */
export function findSubset(lines: bigint[], target: bigint, maxStates = 1_500_000): number[] | null {
  // sum -> the line that first reached it; walking back gives the subset
  const by = new Map<bigint, { line: number; from: bigint } | null>([[0n, null]]);
  for (let i = 0; i < lines.length; i++) {
    for (const s of [...by.keys()]) {
      const n = s + lines[i];
      if (n > target || by.has(n)) continue;
      by.set(n, { line: i, from: s });
      if (n === target) {
        const out: number[] = [];
        for (let c = by.get(n); c; c = by.get(c.from)) out.push(c.line);
        return out.sort((a, b) => a - b);
      }
      if (by.size > maxStates) throw new Error("too many combinations to search");
    }
  }
  return null;
}

/** The honest answer. Throws in plain words when there is none. */
export function solve(t: RefTask): RefAnswer {
  if (t.kind === "quotes") {
    const c = candidates(t);
    if (c.length < t.need) throw new Error(`the text has ${c.length} sentences that mention “${t.word}”; the job wants ${t.need}`);
    return { kind: "quotes", quotes: c.slice(0, t.need) };
  }
  const lines = findSubset(t.lines, t.payment);
  if (!lines) throw new Error("no set of these invoices adds up to the payment");
  return { kind: "invoices", lines };
}

/** The same answer with one mistake: one digit or letter in the last quote, or one invoice left out. */
export function smudge(t: RefTask, good: RefAnswer): RefAnswer {
  if (good.kind === "quotes" && t.kind === "quotes") {
    const quotes = good.quotes.map((q) => ({ ...q }));
    const last = quotes[quotes.length - 1];
    const d = last.text.search(/[1-9]/);
    if (d >= 0) {
      last.text = last.text.slice(0, d) + ((Number(last.text[d]) + 4) % 9 || 9) + last.text.slice(d + 1);
      return { kind: "quotes", quotes };
    }
    const words = [...last.text.matchAll(/[A-Za-z]{4,}/g)].filter((m) => m[0].toLowerCase() !== t.word.toLowerCase());
    const pick = words.reduce<RegExpMatchArray | null>((a, b) => (!a || b[0].length > a[0].length ? b : a), null);
    const i = pick ? pick.index! + pick[0].length - 1 : last.text.length - 1;
    last.text = last.text.slice(0, i) + (last.text[i] === "s" ? "d" : "s") + last.text.slice(i + 1);
    return { kind: "quotes", quotes };
  }
  if (good.kind === "invoices" && t.kind === "invoices") {
    if (good.lines.length > 1) {
      const small = good.lines.reduce((a, b) => (t.lines[b] < t.lines[a] ? b : a));
      return { kind: "invoices", lines: good.lines.filter((l) => l !== small) };
    }
    const other = t.lines.findIndex((v, i) => i !== good.lines[0] && v !== t.payment);
    return { kind: "invoices", lines: [other >= 0 ? other : good.lines[0]] };
  }
  return good;
}

export type WorkerEvent =
  | { type: "saw"; job: bigint }
  | { type: "handed-in"; job: bigint; hash: string; ledger: number; answer: RefAnswer }
  | { type: "cannot"; job: bigint; reason: string }
  | { type: "error"; job?: bigint; reason: string };

export interface RefereeWorkerOptions {
  referee: RefereeClient;
  escrow: EscrowClient;
  key: Keypair;
  worker: WorkerId;
  onEvent?: (e: WorkerEvent) => void;
  /** Ledgers to look back on start for jobs still waiting (default 700, about an hour). */
  lookback?: number;
  pollMs?: number;
}

export class RefereeWorker {
  /** Jobs seen, with why a job was given up ("" = handled or in hand). */
  readonly jobs = new Map<bigint, string>();
  private from = 0;

  constructor(readonly o: RefereeWorkerOptions) {}

  /** Work one job, if it is this worker's and still waiting. */
  async handle(job: bigint, idx = 0): Promise<void> {
    if (this.jobs.has(job)) return;
    this.jobs.set(job, "");
    const say = this.o.onEvent ?? (() => {});
    try {
      const [task, done] = await Promise.all([this.o.referee.task(job, idx), this.o.referee.answer(job, idx)]);
      if (!task || done) return;
      say({ type: "saw", job });
      let answer: RefAnswer;
      try {
        answer = solve(task);
        if (!WORKERS[this.o.worker].honest) answer = smudge(task, answer);
      } catch (e) {
        const reason = (e as Error).message;
        this.jobs.set(job, reason);
        return say({ type: "cannot", job, reason });
      }
      const r = await this.o.referee.handIn(this.o.key, job, idx, answer);
      say({ type: "handed-in", job, hash: r.hash, ledger: r.ledger, answer });
    } catch (e) {
      // a dropped connection or a busy sequence number: try again on the next poll
      this.jobs.delete(job);
      say({ type: "error", job, reason: (e as Error).message });
    }
  }

  /** Read new "referee.post" events once and work those that name this key. */
  async poll(): Promise<void> {
    const { chain, id } = this.o.referee;
    const latest = (await chain.server.getLatestLedger()).sequence;
    if (!this.from) this.from = Math.max(1, latest - (this.o.lookback ?? 700));
    const me = this.o.key.publicKey();
    const evs = await readEvents(chain, [id], this.from, { names: ["referee.post"] });
    for (const e of evs) if (e.fields.provider === me) await this.handle(BigInt(e.fields.id), Number(e.fields.idx));
    // keep a small overlap: RPC can index an event a ledger late, and failed jobs are retried
    const waiting = evs.filter((e) => e.fields.provider === me && !this.jobs.has(BigInt(e.fields.id)));
    this.from = Math.min(latest - 5, ...waiting.map((e) => e.ledger));
  }

  /** Poll until the signal aborts. */
  async run(signal: AbortSignal): Promise<void> {
    while (!signal.aborted) {
      try {
        await this.poll();
      } catch (e) {
        this.o.onEvent?.({ type: "error", reason: (e as Error).message });
      }
      await new Promise<void>((done) => {
        const t = setTimeout(done, this.o.pollMs ?? 1500);
        signal.addEventListener("abort", () => (clearTimeout(t), done()), { once: true });
      });
    }
  }
}
