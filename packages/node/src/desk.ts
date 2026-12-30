/**
 * The front desk: takes a signed question, runs the agent, and hands the words over only as fast as they are paid for.
 * Nothing here logs or keeps what people wrote, only its hash.
 */
import { randomBytes } from "node:crypto";
import { resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { StrKey } from "@stellar/stellar-sdk";
import { Meter, TESTNET, fromUnits, payRef, periodAt, seated, unitsFinished, verifyQuestion, endOf, type AnswerEvent, type AnswerReceipt, type Ending, type Jari, type NodeInfo, type PayWith, type Sub, type DeskJob, type DeskView, type Live, type RentedCalls, type SeatNow, type Split, type AgentRef, type CallMessage, type GainRental, type RentWith, type RentalId, type JobReceipt, SEE_CALLS, agentsOf, answersEach, inRental, neverAsked, readProgram, ranText, signReceipt, textsHash, type Exit } from "@jari/sdk";
import { AT_ONCE } from "@jari/runner";
import type { Agent } from "./agents.js";
import type { Calls } from "./calls.js";
import { SPENT } from "./claude.js";
import { Channels, Refused, checkChannel, type Book, type Closed, type Signed } from "./channels.js";
import { localDir, readJson, sha256, writeJson } from "./files.js";
import { Jobs } from "./jobs.js";
import type { Owner } from "./owner.js";
import { Line } from "./pipe.js";
import { Sales } from "./sales.js";
import { Subs } from "./subs.js";

export interface Ask {
  agent: string;
  text: string;
  pay: PayWith;
  nonce: number;
  /** ed25519 over questionHash: the channel's commit key, or the subscriber's account key. */
  sig: string;
  /** The payer's latest commitment; calls 0 on the first question. */
  signed?: Signed;
}
/** A renter's signed request to see a trading agent's calls. */
export type SeeCalls = Pick<Ask, "agent" | "nonce" | "sig"> & { pay: RentWith };
interface Job {
  id: string;
  agent: string;
  abort: AbortController;
  /** Units the person says they had when they pressed Stop: they never pay for words that came later. */
  had: number | null;
  done: Promise<void>;
}

/** Something the owner may want to see while it happens. Never the question or the answer; a link or a command its agent used, yes. */
export interface Happening {
  kind: "asked" | "tool" | "answered" | "paid" | "listed" | "note" | "trouble";
  text: string;
  tx?: string;
  job?: string;
  /** Contract units of USDC that reached the owner. */
  amount?: string;
}
export type Say = (h: Happening) => void;


const PAY_WAIT_MS = 10_000;
const IDLE_CLOSE_MS = 10 * 60_000;
const MAX_WAITING = { computer: 8, api: 8, runs: 4, hires: 4 };
const HISTORY_TURNS = 24;
/** A renter gets this many of the newest calls. The older ones are open on the ledger, for everyone. */
const CALLS_SHOWN = 20;
/** The seats are counted from the last read of the chain, at once; when it is older than this, a newer read goes on behind the answer. */
const COUNT_FRESH_MS = 15_000;
/** Without a count, the answer waits this long for one, then says that it has none. */
const COUNT_WAIT_MS = 1_500;
/** An older count says nothing any more. */
const COUNT_KEEP_MS = 10 * 60_000;
const now = () => Math.floor(Date.now() / 1000);
const nobody = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

export class Desk {
  readonly channels: Channels;
  readonly subs: Subs;
  /** A signed receipt for every job, for everybody. */
  readonly receipts: Jobs;
  /** Who may sign a receipt that was just written, beside the owner. */
  private readonly payers = new Map<string, string>();
  private readonly jobs = new Map<string, Job>();
  private readonly onChannel = new Map<string, Job>();
  private readonly lanes = { computer: new Line(1), api: new Line(3), runs: new Line(AT_ONCE), hires: new Line(2) };
  private readonly talks = new Map<string, { at: number; messages: unknown[] }>();
  private readonly recentFile = resolve(localDir(), "node/jobs.json");
  private recent: DeskJob[];
  private closing = new Map<string, Promise<Closed>>();
  private later = new Map<string, number>();
  readonly live = new Map<string, Live>();
  private readonly pausedFile = resolve(localDir(), "node/paused.json");
  private readonly paused: Set<string>;
  /** Calls sold one by one, over x402. */
  readonly sales?: Sales;

  constructor(
    readonly c: Jari,
    readonly owner: Owner,
    readonly agents: Agent[],
    readonly say: Say,
    readonly payWaitMs = PAY_WAIT_MS,
    /** The calls of the owner's trading agents. */
    readonly calls?: Calls,
  ) {
    this.channels = new Channels(resolve(localDir(), "node/channels.json"), c.market.id);
    this.subs = new Subs(resolve(localDir(), "node/subs.json"));
    this.receipts = new Jobs(resolve(localDir(), "node/receipts.jsonl"), c.market.id);
    this.recent = readJson<DeskJob[]>(this.recentFile) ?? [];
    this.paused = new Set(readJson<string[]>(this.pausedFile) ?? []);
    if (calls) this.sales = new Sales(c, owner, calls, (a) => this.state(a), say);
  }

  private log = (text: string) => this.say({ kind: "note", text });
  /** An agent's state, as its owner has set it. `here`: for somebody who sits at this computer. */
  state(a: Agent, here = false): ReturnType<Agent["state"]> {
    if (this.owner.setup) return { state: "offline", reason: this.owner.setup };
    if (this.leaving) return { state: "offline", reason: "Its owner is closing up" };
    if (this.paused.has(a.id)) return { state: "offline", reason: "Its owner switched it off" };
    return a.state(here);
  }
  /** The owner takes one agent off the market, or puts it back. An answer that is being written is finished. */
  switch(id: string, on: boolean) {
    if (!this.agents.some((a) => a.id === id)) throw new Refused("no_agent", "There is no such agent here.", 404);
    if (on) this.paused.delete(id);
    else this.paused.add(id);
    writeJson(this.pausedFile, [...this.paused]);
  }

  private agentOfPlan = (plan: bigint) => this.agents.find((a) => Object.values(this.owner.plans(a.id)).includes(String(plan))) ?? null;
  private subsOf = (agent: Agent, all: Sub[]) => all.filter((s) => s.provider === this.owner.address && this.agentOfPlan(s.plan)?.id === agent.id);
  private subsRead: { at: number; subs: Promise<Sub[]> } | null = null;
  private allSubs(maxAgeMs: number): Promise<Sub[]> {
    if (!this.subsRead || Date.now() - this.subsRead.at > maxAgeMs) {
      const read = { at: Date.now(), subs: this.c.market.allSubs() };
      this.subsRead = read;
      read.subs.then(
        (subs) => {
          if (read.at >= (this.lastSubs?.at ?? 0)) this.lastSubs = { at: read.at, subs };
        },
        () => {
          if (this.subsRead === read) this.subsRead = null;
        },
      );
    }
    return this.subsRead.subs;
  }
  private lastSubs: { at: number; subs: Sub[] } | null = null;
  /** The subscriptions as the chain last gave them, and how many seconds ago. null: nobody knows. It never waits for testnet while there is a count. */
  private async counted(): Promise<{ subs: Sub[]; age: number } | null> {
    const known = () => {
      const age = this.lastSubs ? Date.now() - this.lastSubs.at : Infinity;
      return age <= COUNT_KEEP_MS ? { subs: this.lastSubs!.subs, age: Math.round(age / 1000) } : null;
    };
    const read = this.allSubs(COUNT_FRESH_MS).then(() => {}, () => {});
    return known() ?? (await Promise.race([read, sleep(COUNT_WAIT_MS, undefined, { ref: false })]).then(known));
  }

  async info(here = false): Promise<NodeInfo> {
    const count = await this.counted();
    return {
      jari: 1,
      owner: this.owner.address,
      name: this.owner.o.name,
      market: this.c.market.id,
      token: TESTNET.usdc.sac,
      ...(this.owner.setup ? { setup: this.owner.setup } : {}),
      agents: this.agents.filter((a) => a.here()).map((a) => {
        const s = this.state(a, here);
        const plans = this.owner.plans(a.id);
        return {
          id: a.id,
          name: a.name,
          job: a.job,
          model: a.model,
          ...s,
          unitPrice: String(a.unitPrice),
          plans: (["hour", "week"] as const).flatMap((every) => (plans[every] === undefined ? [] : [{ id: plans[every]!, every }])),
          ...(this.owner.o.wordOnly ? { wordOnly: true as const } : {}),
          seats: { total: a.seats, ...(count ? { taken: this.takenOf(a, count.subs), age: count.age } : { taken: null }) },
          edits: a.edits,
          maxChars: a.maxChars,
          placeholder: a.placeholder,
          ...(a.sample ? { sample: a.sample } : {}),
          ...(a.caution ? { caution: a.caution } : {}),
          ...(a.runs ? { runs: a.runs } : {}),
          ...(a.hires ? { hires: a.hires } : {}),
          ...(a.trades ? { trades: { ...a.trades, record: this.recordOf(a.id) } } : {}),
          ...(a.staked?.task && this.c.court ? { task: String(a.staked.task) } : {}),
        };
      }),
    };
  }

  /** Could somebody rent this agent now? No, while nobody knows how many seats are taken. */
  async room(a: Agent): Promise<boolean> {
    if (this.state(a).state !== "online") return false;
    const count = await this.counted();
    return count !== null && this.takenOf(a, count.subs) < a.seats;
  }
  private takenOf = (a: Agent, subs: Sub[]) => seated(this.subsOf(a, subs), a.seats).filter((x) => endOf(x) > now()).length;

  /** Runs one question. Throws Refused before anything is written; after that, everything arrives as events. */
  async ask(q: Ask, emit: (e: AnswerEvent) => void, gone: AbortSignal, here = false): Promise<void> {
    const agent = this.agents.find((a) => a.id === q.agent);
    if (!agent) throw new Refused("no_agent", "There is no such agent here.", 404);
    if (agent.trades) throw new Refused("no_questions", `${agent.name} makes calls and answers no questions.`);
    const state = this.state(agent, here);
    const offline = new Refused("offline", state.reason ?? "This agent is offline.", 503);
    // someone who holds a seat is let through to the check below, so that this period is never charged. So is someone who has
    // set a limit: being turned away with one goes into the agent's record
    if (state.state !== "online" && !(state.reason?.includes(SPENT) && "sub" in q.pay) && !("channel" in q.pay)) throw offline;
    if (typeof q.text !== "string" || !q.text.trim()) throw new Refused("empty", "Write something first.");
    if (q.text.length > agent.maxChars) throw new Refused("too_long", `That is ${q.text.length.toLocaleString("en-US")} characters; ${agent.name} takes ${agent.maxChars.toLocaleString("en-US")} at a time.`, 413);
    if (agent.runs)
      try {
        readProgram(q.text, agent.runs.limits);
      } catch (e) {
        throw new Refused("asks_too_much", (e as Error).message, 413);
      }
    const ref = payRef(q.pay);
    const question = { market: this.c.market.id, owner: this.owner.address, agent: q.agent, pay: q.pay, nonce: q.nonce, text: q.text };
    const signedBy = (address: string) => {
      if (!verifyQuestion(address, question, q.sig)) throw new Refused("bad_signature", "The question isn't signed by the one who pays.", 401);
    };
    const lane = this.lanes[agent.lane];
    const busy = lane.ahead > MAX_WAITING[agent.lane] ? new Refused("busy", "Too many people are waiting. Try again in a minute.", 503) : null;
    if (busy && !("channel" in q.pay)) throw busy;

    const asked = Date.now();
    let who: string;
    let signer: string;
    let sub: { id: bigint; period: number; seat?: number } | null = null;
    let base = 0;
    let most = Infinity;
    const channel = "channel" in q.pay ? q.pay.channel : null;
    if (channel !== null) {
      if (!/^\d{1,18}$/.test(channel)) throw new Refused("bad_channel", "That isn't a payment channel.");
      const ch = await this.c.market.channel(BigInt(channel));
      checkChannel(ch, this.owner.address, TESTNET.usdc.sac, agent.unitPrice);
      const its = ch.plan === null ? null : this.agentOfPlan(ch.plan);
      if (its && its.id !== agent.id) throw new Refused("wrong_agent", `That limit was set for ${its.name}. Set one for ${agent.name}.`, 409);
      signer = StrKey.encodeEd25519PublicKey(Buffer.from(ch.commitKey, "hex"));
      signedBy(signer);
      if (state.state !== "online" || busy) {
        const no = state.state !== "online" ? offline : busy!;
        if (!this.receipts.turnedAway(channel)) this.receipts.add(this.signed(agent, { job: randomBytes(16).toString("hex"), pay: q.pay, words: 0, units: 0, cost: "0", total: this.channels.books[channel]?.signed.cumulative ?? "0", ending: "refused", secs: 0, at: new Date().toISOString() }, { due: 0, wait: 0, texts: textsHash(randomBytes(16).toString("hex"), sha256(q.text), sha256("")) }));
        throw no;
      }
      if (this.onChannel.has(channel)) throw new Refused("one_at_a_time", "The last answer is still being written.", 409);
      if (!q.signed || q.signed.channel !== channel) throw new Refused("no_commitment", "The first signature is missing.");
      const known = this.channels.books[channel];
      const book = known ? this.channels.accept(q.signed) : this.channels.open(ch, q.signed);
      book.deposit = String(ch.deposit);
      base = book.signed.calls;
      most = Number(ch.deposit / ch.pricePerCall);
      if (base >= most) throw new Refused("limit_reached", "Your limit is used up. Set a new one to go on.", 402);
      who = ch.payer;
    } else {
      const s = await this.subFor(agent, (q.pay as { sub: string }).sub);
      const h = await this.holder(s, (address) => verifyQuestion(address, question, q.sig));
      const plan = String(s.plan) === this.owner.plans(agent.id).hour ? agent.hour : agent.week;
      const period = this.subs.admit({ sub: s, all: this.subsOf(agent, await this.allSubs(0)), seats: agent.seats, calls: plan.calls, now: now(), ...(h.seat === undefined ? {} : { share: { seat: h.seat, calls: answersEach(plan.calls, h.of) } }) });
      if (state.state !== "online") {
        this.subs.turnAway(s.id, period);
        throw new Refused("offline", `${offline.message}. You won't be charged for this ${plan === agent.hour ? "hour" : "week"}.`, 503);
      }
      sub = { id: s.id, period, seat: h.seat };
      signer = who = h.who;
    }
    // the people who split a subscription each have their own talk and their own numbering
    const line = sub?.seat === undefined ? ref : `${ref}:${who}`;
    this.subs.nonce(line, q.nonce);

    const job: Job = { id: randomBytes(16).toString("hex"), agent: agent.id, abort: new AbortController(), had: null, done: Promise.resolve() };
    let finished = () => {};
    job.done = new Promise((r) => (finished = r));
    this.jobs.set(job.id, job);
    if (channel !== null) this.onChannel.set(channel, job);
    const quit = () => job.abort.abort();
    gone.addEventListener("abort", quit, { once: true });
    const signal = job.abort.signal;
    const meter = new Meter();
    // a program is counted in seconds, everything else in words
    let seconds = 0;
    let exit: Exit | null = null;
    const units = { soFar: () => (agent.runs ? seconds : meter.soFar), finished: () => (agent.runs ? seconds : meter.finished) };
    let ending = "finished" as Ending;
    let failed: string | null = null;
    let first = 0;
    let last = 0;
    const live: Live = { id: job.id, agent: agent.id, who, since: new Date().toISOString(), words: 0, steps: [] };
    this.live.set(job.id, live);
    this.say({ kind: "asked", job: job.id, text: `${agent.name}  ${nobody(who)}, ${sub ? "from a seat" : "by the word"}` });
    try {
      emit({ type: "start", job: job.id, ahead: lane.ahead });
      await lane.run(async () => {
        const run = agent.run(q.text, signal, this.talk(`${agent.id}:${line}`), { job: job.id, pay: q.pay });
        for await (const e of run) {
          if (signal.aborted) break;
          if (e.type === "part") meter.part();
          if (e.type === "tool") this.step(live, e);
          if (e.type === "exit") {
            const { type: _, ...how } = e;
            exit = how;
            if (exit.killed) ending = "killed";
          }
          if (e.type === "second" || (e.type === "text" && !agent.runs)) {
            const next = e.type === "second" ? e.n : unitsFinished(meter.text + e.delta);
            if (channel !== null) {
              const book = this.channels.books[channel];
              if (base + next > most) {
                ending = "limit";
                break;
              }
              const behind = base + units.soFar() - book.signed.calls;
              if (behind >= book.credit && !(await this.channels.paidUp(channel, base + units.soFar() - book.credit + 1, this.payWaitMs, signal))) {
                if (!signal.aborted) ending = "unpaid";
                break;
              }
              book.owed = Math.max(book.owed, base + next);
            }
            if (e.type === "second") {
              seconds = e.n;
              first ||= Date.now();
            }
          }
          if (e.type === "text") {
            meter.add(e.delta);
            live.words = meter.words;
            last = Date.now();
            first ||= last;
          }
          emit(e);
        }
        if (ending !== "finished" && ending !== "killed") job.abort.abort();
      }, signal);
    } catch (e) {
      if (!signal.aborted) {
        ending = "error";
        failed = (e as Error).message;
      }
    }
    try {
      // the person's stop, or their connection going away; a limit or a missing payment set their own ending above
      if (signal.aborted && ending === "finished") ending = "stopped";
      let paid = 0;
      let total = 0n;
      let delivered = units.finished();
      if (channel !== null) {
        const book = this.channels.books[channel];
        // at the limit every word sent was a whole one: only the next one was held back
        const due = Math.min(ending === "finished" || ending === "limit" ? units.finished() : units.soFar(), job.had ?? Infinity);
        delivered = due;
        if (ending !== "unpaid" && ending !== "error" && !gone.aborted) {
          emit({ type: "owed", units: base + due });
          await this.channels.paidUp(channel, base + due, this.payWaitMs, gone);
        }
        paid = book.signed.calls - base;
        total = BigInt(book.signed.cumulative);
        book.credit = paid >= due ? 3 : 1;
        // what was delivered can still be paid: a signature that was on its way when the answer ended isn't turned away
        book.owed = Math.max(book.signed.calls, base + due);
        book.usedAt = Date.now();
        this.channels.save();
      }
      const receipt: AnswerReceipt = {
        job: job.id,
        agent: agent.id,
        owner: this.owner.address,
        model: agent.model.id,
        pay: q.pay,
        words: meter.words,
        units: paid,
        cost: String(BigInt(paid) * agent.unitPrice),
        total: String(total),
        ending,
        secs: exit ? (exit as Exit).secs : first ? Math.max(1, last - first) / 1000 : 0,
        questionHash: sha256(q.text),
        answerHash: sha256(exit ? ranText(meter.text, exit) : meter.text),
        at: new Date().toISOString(),
        ...(exit ? { exit } : {}),
      };
      receipt.blind = randomBytes(16).toString("hex");
      receipt.signed = this.signed(agent, receipt, { due: delivered, wait: (first || Date.now()) - asked, texts: textsHash(receipt.blind, receipt.questionHash, receipt.answerHash) });
      this.receipts.add(receipt.signed);
      this.payers.set(job.id, signer);
      if (this.payers.size > 1000) this.payers.delete(this.payers.keys().next().value!);
      if (sub && (meter.words > 0 || seconds > 0) && ending !== "error")
        this.subs.add(sub.id, { job: job.id, period: sub.period, words: meter.words, ending, questionHash: receipt.questionHash, answerHash: receipt.answerHash, at: receipt.at, ...(sub.seat === undefined ? {} : { seat: sub.seat }) });
      const denied = live.steps.flatMap((s) => s.denied ?? []).slice(0, 3);
      const { signed: _, blind: __, ...kept } = receipt;
      this.recent = [{ ...kept, who, ...(denied.length ? { denied } : {}) }, ...this.recent].slice(0, 200);
      writeJson(this.recentFile, this.recent);
      this.say({ kind: failed ? "trouble" : "answered", job: job.id, text: `${failed ?? ENDED[ending]}  ${agent.runs ? `${seconds} s` : `${meter.words} words`}${channel !== null ? `, ${fromUnits(receipt.cost)} USDC signed` : ""}` });
      if (failed) emit({ type: "error", code: "agent_failed", message: failed });
      emit({ type: "done", receipt });
    } finally {
      gone.removeEventListener("abort", quit);
      this.jobs.delete(job.id);
      this.live.delete(job.id);
      if (channel !== null) this.onChannel.delete(channel);
      finished();
    }
  }
  private signed(a: Agent, r: Pick<AnswerReceipt, "job" | "pay" | "words" | "units" | "cost" | "total" | "ending" | "secs" | "at">, more: Pick<JobReceipt, "due" | "wait" | "texts">): JobReceipt {
    const { job, pay, words, units, cost, total, ending, secs, at } = r;
    const x: Omit<JobReceipt, "sig"> = { job, agent: a.id, name: a.name, owner: this.owner.address, model: a.model.id, pay, words, unit: a.runs ? "second" : "ten words", units, cost, total, ending, secs, at, ...more };
    return { ...x, sig: signReceipt(this.owner.key, this.c.market.id, x) };
  }
  /** The person who paid signs the receipt too. */
  seen = (s: { job: string; by: string; sig: string }) => this.receipts.seen(String(s.job), String(s.by), String(s.sig), this.payers.get(String(s.job)) ?? null);
  private async subFor(agent: Agent, id: string): Promise<Sub> {
    if (!/^\d{1,18}$/.test(id)) throw new Refused("bad_sub", "That isn't a subscription.");
    const s = await this.c.market.sub(BigInt(id));
    if (s.provider !== this.owner.address || this.agentOfPlan(s.plan)?.id !== agent.id) throw new Refused("wrong_plan", `That subscription isn't for ${agent.name}.`, 403);
    return s;
  }
  /** Who signed for this subscription: the subscriber, or one of the people who pay for it together. */
  private async holder(s: Sub, signed: (address: string) => boolean): Promise<{ who: string; seat?: number; of: number }> {
    const { split } = this.c;
    if (split && s.subscriber === split.id) {
      const p = await this.splitOf(s.id);
      const seat = p.members.findIndex((m) => signed(m.address));
      if (seat >= 0) return { who: p.members[seat].address, seat, of: p.seats };
    } else if (signed(s.subscriber)) return { who: s.subscriber, of: 1 };
    throw new Refused("bad_signature", "That isn't signed by the one who pays.", 401);
  }
  private readonly splits = new Map<string, bigint>();
  /** The split behind a subscription. Its number never changes; the people in it can. */
  private async splitOf(sub: bigint): Promise<Split> {
    const { split } = this.c;
    const known = this.splits.get(String(sub));
    const p = known === undefined ? (await split!.all()).find((x) => x.sub === sub) : await split!.split(known);
    if (!p) throw new Refused("bad_sub", "Nobody pays for that subscription together any more.", 404);
    this.splits.set(String(sub), p.id);
    return p;
  }

  // ---------------------------------------------------------------- trading agents
  private readonly found = new Map<string, AgentRef>();
  /** Which record on chain is this agent's: the one its first call came with, or the owner's first one under its name. */
  recordOf = (agent: string): AgentRef | null => this.calls?.recordOf(agent) ?? this.found.get(agent) ?? null;
  private async findRecords() {
    const { record } = this.c;
    const missing = this.agents.filter((a) => a.trades && a.here() && !this.recordOf(a.id));
    if (!record || !missing.length) return;
    const all = await agentsOf(this.c.chain, record.id, this.owner.address);
    for (const a of missing) {
      const r = all.find((x) => x.name === a.id);
      if (r) this.found.set(a.id, { contract: r.contract, owner: r.owner, n: r.n });
    }
  }
  /** Renters who signed once. In memory only: after a restart the page signs again. */
  private readonly renters = new Map<string, () => Promise<Omit<RentedCalls, "key">>>();
  async seeCalls(q: SeeCalls): Promise<RentedCalls> {
    const agent = this.agents.find((a) => a.id === q.agent && a.trades);
    if (!agent) throw new Refused("no_agent", "There is no such trading agent here.", 404);
    const gain = q.pay && "gain" in q.pay ? { who: String(q.pay.gain?.who), k: Number(q.pay.gain?.k) } : null;
    const one = q.pay && "one" in q.pay ? { who: String(q.pay.one?.who), call: Number(q.pay.one?.call) } : null;
    const pay: RentWith = gain ? { gain } : one ? { one } : { sub: String((q.pay as { sub: string } | undefined)?.sub) };
    const signed = (address: string) => verifyQuestion(address, { market: this.c.market.id, owner: this.owner.address, agent: agent.id, pay, nonce: q.nonce, text: SEE_CALLS }, q.sig);
    let look: () => Promise<Omit<RentedCalls, "key">>;
    if (gain) {
      const r = await this.rentalFor(agent, gain);
      if (!signed(r.who)) throw new Refused("bad_signature", "That isn't signed by the one who pays.", 401);
      this.subs.nonce(`${payRef(pay)}:calls`, q.nonce);
      // what a rental is doesn't change, so it is read once
      look = async () => ({ until: r.endsAt, calls: this.shown(agent, (m) => inRental(r, m)) });
    } else if (one) {
      if (!this.sales || !StrKey.isValidEd25519PublicKey(one.who) || !Number.isSafeInteger(one.call)) throw new Refused("bad_call", "That isn't a call somebody bought.");
      if (!signed(one.who)) throw new Refused("bad_signature", "That isn't signed by the one who paid.", 401);
      this.sales.bought(agent, one.call, one.who); // before anything is kept about them
      this.subs.nonce(`${agent.id}:${payRef(pay)}:calls`, q.nonce);
      const m = await this.sales.again(agent, one.call, one.who);
      look = async () => ({ until: m.endsAt, calls: [m] });
    } else {
      const s = await this.subFor(agent, (pay as { sub: string }).sub);
      const { who } = await this.holder(s, signed);
      this.subs.nonce(`${payRef(pay)}:${who}:calls`, q.nonce);
      look = () => this.callsFor(agent, s.id, who);
    }
    const got = await look();
    const key = randomBytes(32).toString("hex");
    this.renters.set(key, look);
    if (this.renters.size > 5000) this.renters.delete(this.renters.keys().next().value!);
    return { key, ...got };
  }
  /** The same person again, with the key they got. */
  async newCalls(key: string): Promise<RentedCalls> {
    const look = this.renters.get(key);
    if (!look) throw new Refused("sign_again", "Sign again to see the calls.", 401);
    return { key, ...(await look()) };
  }
  /** A rental with "No gain, no rent", if it is one of this agent's. */
  private async rentalFor(agent: Agent, id: RentalId): Promise<GainRental> {
    if (!this.c.gain || !StrKey.isValidEd25519PublicKey(id.who) || !Number.isInteger(id.k) || id.k < 0 || id.k > 0xffffffff) throw new Refused("bad_rental", "That isn't a rental.");
    const [r, ref] = [await this.c.gain.rental(id), this.recordOf(agent.id)];
    if (!r || !ref || r.owner !== this.owner.address || r.n !== ref.n) throw new Refused("wrong_agent", `That rental isn't for ${agent.name}.`, 403);
    return r;
  }
  /** The newest of the calls a renter may see. */
  private shown = (agent: Agent, theirs: (m: CallMessage) => boolean = () => true) => (this.calls?.of(agent.id) ?? []).filter(theirs).slice(0, CALLS_SHOWN);
  private async callsFor(agent: Agent, id: bigint, who: string): Promise<Omit<RentedCalls, "key">> {
    const all = this.subsOf(agent, await this.allSubs(10_000));
    const sub = all.find((s) => s.id === id) ?? (await this.c.market.sub(id));
    // a place in a split can be sold: what counts is who holds it now
    if (this.c.split && sub.subscriber === this.c.split.id && !(await this.splitOf(id)).members.some((m) => m.address === who)) throw new Refused("no_seat", "Your place in this subscription is someone else's now.", 403);
    const t = now();
    const period = this.subs.admit({ sub, all: all.includes(sub) ? all : [...all, sub], seats: agent.seats, calls: Infinity, now: t });
    const calls = this.shown(agent);
    // a period is earned only by a call its renter saw before it ended
    for (const m of calls) if (m.endsAt > t && this.subs.sawCall(id, period, m)) this.say({ kind: "answered", text: `${agent.name}  call ${m.index} seen by ${nobody(who)}` });
    return { until: endOf(sub), calls };
  }

  /** A tool starts, then ends: the owner sees which one, and what the sandbox refused. */
  private step(live: Live, e: Extract<AnswerEvent, { type: "tool" }>) {
    const { type: _, ...step } = e;
    const at = live.steps.findIndex((s) => s.id === e.id);
    if (at < 0) live.steps.push(step);
    else live.steps[at] = step;
    if (e.ok !== undefined) this.say({ kind: "tool", job: live.id, text: `${e.note}  ${e.denied ?? `${((e.ms ?? 0) / 1000).toFixed(1)} s`}` });
  }
  private talk(key: string) {
    const t = this.talks.get(key);
    if (t && Date.now() - t.at < 2 * 3600_000 && t.messages.length < HISTORY_TURNS) {
      t.at = Date.now();
      return t.messages;
    }
    const fresh = { at: Date.now(), messages: [] as unknown[] };
    this.talks.set(key, fresh);
    if (this.talks.size > 500) this.talks.delete(this.talks.keys().next().value!);
    return fresh.messages;
  }

  pay(s: Signed) {
    const b = this.channels.accept(s);
    return { calls: b.signed.calls, cumulative: b.signed.cumulative };
  }
  /** The job's id was given only to the person who asked. */
  stop(id: string, had?: number) {
    const j = this.jobs.get(id);
    if (!j) return false;
    if (Number.isInteger(had) && had! >= 0) j.had = had!;
    j.abort.abort();
    return true;
  }

  /** Pays the owner what was signed and sends the rest back, in one transaction. */
  async close(s: Signed & { unused?: string }): Promise<Closed> {
    const b = this.channels.books[s.channel] ?? (await this.neverUsed(s));
    if (b.closed) return b.closed;
    const job = this.onChannel.get(s.channel);
    if (job) {
      this.stop(job.id);
      await job.done;
    }
    this.channels.accept(s);
    return this.settle(s.channel);
  }
  /** A limit nothing was asked on: its owner gets all of it back at once, and signs that it is no job this agent left lying. */
  private async neverUsed(s: Signed & { unused?: string }): Promise<Book> {
    const unknown = new Refused("unknown_channel", "This server never saw that limit.", 404);
    if (!/^\d{1,18}$/.test(String(s.channel))) throw unknown;
    const ch = await this.c.market.channel(BigInt(s.channel)).catch(() => null);
    if (!ch || ch.payee !== this.owner.address || ch.token !== TESTNET.usdc.sac) throw unknown;
    if (ch.status !== "Open") throw new Refused("channel_not_open", "This limit is closed.", 409);
    const agent = ch.plan === null ? null : this.agentOfPlan(ch.plan);
    if (agent && s.unused && neverAsked(ch.commitKey, this.c.market.id, { channel: s.channel, sig: String(s.unused) })) this.receipts.addUnused(agent.id, { channel: s.channel, sig: s.unused });
    return this.channels.open(ch, { channel: s.channel, calls: s.calls, cumulative: s.cumulative, sig: s.sig });
  }
  private settle(id: string): Promise<Closed> {
    const running = this.closing.get(id);
    if (running) return running;
    const p = (async () => {
      const b = this.channels.books[id];
      const cumulative = BigInt(b.signed.cumulative);
      const tx = await this.owner.send((k) => this.c.market.close(k, BigInt(id), cumulative, b.signed.calls, b.signed.sig));
      const after = await this.c.market.channel(BigInt(id));
      b.closed = { hash: tx.hash, paid: String(after.settled), back: String(after.refunded), at: new Date().toISOString() };
      this.channels.save();
      this.say({ kind: "paid", text: `${fromUnits(after.settled)} USDC by the word, ${fromUnits(after.refunded)} back to ${nobody(b.payer)}`, tx: tx.hash, amount: String(after.settled) });
      return b.closed;
    })().finally(() => this.closing.delete(id));
    this.closing.set(id, p);
    return p;
  }

  /** Every half minute: note which agents are online, close idle or closing channels, claim periods that ended. */
  async tick() {
    if (this.owner.setup) return;
    await this.findRecords();
    for (const a of this.agents) {
      await a.look?.();
      if (this.state(a).state === "online") this.subs.beat(a.id, now());
    }
    const open = Object.entries(this.channels.books).filter(([id, b]) => !b.closed && !this.onChannel.has(id));
    if (open.length) {
      const states = await this.c.market.channels(open.map(([id]) => BigInt(id)));
      for (const [i, [id, b]] of open.entries()) {
        const ch = states[i];
        if (ch.status === "Closed") {
          b.closed = { hash: "", paid: String(ch.settled), back: String(ch.refunded), at: new Date().toISOString() };
          this.channels.save();
        } else if (ch.status === "Closing" || Date.now() - b.usedAt > IDLE_CLOSE_MS) await this.retry(`close ${id}`, () => this.settle(id));
      }
    }
    await this.claim();
    await this.sales?.tick((what, job) => this.retry(what, job));
    void this.allSubs(COUNT_FRESH_MS).catch(() => {}); // so that the first visitor in a while gets a new count
  }
  private claiming: Promise<number> | null = null;
  /** Claims every period that has ended and was used. Returns how many are still to be claimed. */
  claim(now_ = false): Promise<number> {
    if (now_) for (const k of this.later.keys()) if (k.startsWith("claim ")) this.later.delete(k);
    return (this.claiming ??= this.claimAll().finally(() => (this.claiming = null)));
  }
  private async claimAll() {
    if (!Object.keys(this.subs.state.uses).length) return 0;
    const all = (await this.allSubs(0)).filter((s) => s.provider === this.owner.address);
    const due = this.subs.due(all, this.agentOfPlan, now());
    const before = this.subs.state.claims.length;
    for (const d of due)
      await this.retry(`claim ${d.sub.id}/${d.period}`, async () => {
          const tx = await this.owner.send((k) => this.c.market.claimPeriod(k, d.sub.id, d.period, d.receiptHash));
          this.subs.state.claims.push({ sub: String(d.sub.id), period: d.period, amount: String(d.sub.pricePerPeriod), receiptHash: d.receiptHash, hash: tx.hash, at: new Date().toISOString() });
          this.subs.save();
          this.say({ kind: "paid", text: `${fromUnits(d.sub.pricePerPeriod)} USDC for a seat, ${nobody(d.sub.subscriber)}`, tx: tx.hash, amount: String(d.sub.pricePerPeriod) });
        });
    return due.length - (this.subs.state.claims.length - before);
  }

  private leaving = false;
  /**
   * Closing up: no new questions, the answers being written end here, and every open limit is settled, so nobody has to
   * wait an hour for the rest of their money. Returns how many couldn't be.
   */
  async leave(): Promise<number> {
    this.leaving = true;
    const working = [...this.jobs.values()];
    for (const j of working) j.abort.abort();
    await Promise.all(working.map((j) => j.done));
    if (this.owner.setup) return 0;
    const open = Object.entries(this.channels.books).filter(([, b]) => !b.closed && b.signed.sig);
    let left = 0;
    for (const [id] of open)
      await this.settle(id).catch((e) => {
        left++;
        this.say({ kind: "trouble", text: `limit ${id} couldn't be closed: ${(e as Error).message}` });
      });
    return left;
  }
  /** A failed chain step is said out loud and tried again five minutes later, not every tick. */
  private async retry(what: string, job: () => Promise<unknown>) {
    if ((this.later.get(what) ?? 0) > Date.now()) return;
    try {
      await job();
      this.later.delete(what);
    } catch (e) {
      this.later.set(what, Date.now() + 5 * 60_000);
      this.say({ kind: "trouble", text: `could not ${what}: ${(e as Error).message}. Trying again in 5 minutes.` });
    }
  }

  /** What the owner sees about their own agents. No names, no texts. */
  async view(): Promise<DeskView> {
    const books = Object.values(this.channels.books);
    const sum = (x: string[]) => String(x.reduce((a, b) => a + BigInt(b), 0n));
    const today = new Date().toISOString().slice(0, 10);
    const closed = books.filter((b) => b.closed);
    const { claims, uses } = this.subs.state;
    const sold = this.sales?.sold ?? [];
    const all = await this.allSubs(15_000).catch(() => null);
    const seats: Record<string, SeatNow[]> = {};
    for (const a of this.agents)
      seats[a.id] = seated(all ? this.subsOf(a, all) : [], a.seats).flatMap((s) => {
        const p = periodAt(s, now());
        if (p === null) return [];
        const every = String(s.plan) === this.owner.plans(a.id).hour ? "hour" : "week";
        const used = this.subs.used(s.id, p);
        return [{ sub: String(s.id), who: s.subscriber, every, used, calls: a[every].calls, ends: Number(s.start) + Number(s.periodSecs) * (p + 1), until: endOf(s), pays: used ? String(s.pricePerPeriod) : "0" } satisfies SeatNow];
      });
    return {
      live: [...this.live.values()],
      jobs: this.recent.slice(0, 30),
      today: {
        answers: this.recent.filter((j) => j.at.startsWith(today)).length,
        earned: sum([...claims.filter((c) => c.at.startsWith(today)).map((c) => c.amount), ...closed.filter((b) => b.closed!.at.startsWith(today)).map((b) => b.closed!.paid), ...sold.filter((x) => x.at.startsWith(today)).map((x) => x.amount)]),
      },
      earned: { answers: sum(closed.map((b) => b.closed!.paid)), plans: sum(claims.map((c) => c.amount)), calls: sum(sold.map((x) => x.amount)) },
      signed: sum(books.filter((b) => !b.closed).map((b) => b.signed.cumulative)),
      seats,
      /** Periods that have ended, were used, and aren't claimed yet. */
      due: sum((all ? this.subs.due(all.filter((s) => s.provider === this.owner.address), this.agentOfPlan, now()) : []).map((d) => String(d.sub.pricePerPeriod))),
      answered: Object.values(uses).flat().filter((u) => u.ending !== "seen").length,
      claims: claims.slice(-10).reverse(),
      closed: closed.filter((b) => b.closed!.hash).map((b) => ({ channel: b.signed.channel, ...b.closed! })).slice(-10).reverse(),
      sold: sold.slice(0, 10),
    };
  }
}
const ENDED: Record<Ending, string> = {
  refused: "turned away",
  killed: "went over the limits",
  finished: "finished",
  stopped: "stopped by the person", limit: "reached their limit", unpaid: "they stopped paying", error: "failed" };
