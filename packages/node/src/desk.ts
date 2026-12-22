/**
 * The front desk: takes a signed question, runs the agent, and hands the words over only as fast as they are paid for.
 * Nothing here logs or keeps what people wrote, only its hash.
 */
import { randomBytes } from "node:crypto";
import { EventEmitter } from "node:events";
import { resolve } from "node:path";
import type Anthropic from "@anthropic-ai/sdk";
import { StrKey } from "@stellar/stellar-sdk";
import { Meter, TESTNET, fromUnits, payRef, seated, unitsFinished, verifyQuestion, endOf, type AnswerEvent, type AnswerReceipt, type Ending, type Jari, type NodeInfo, type PayWith, type Sub } from "@jari/sdk";
import type { Agent } from "./agents.js";
import { Channels, Refused, checkChannel, type Closed, type Signed } from "./channels.js";
import { localDir, readJson, sha256, writeJson } from "./files.js";
import type { Owner } from "./owner.js";
import { Line } from "./pipe.js";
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
interface Job {
  id: string;
  agent: string;
  abort: AbortController;
  /** Units the person says they had when they pressed Stop: they never pay for words that came later. */
  had: number | null;
  done: Promise<void>;
}
export interface DeskJob extends AnswerReceipt {
  who: string;
}

const PAY_WAIT_MS = 10_000;
const IDLE_CLOSE_MS = 10 * 60_000;
const MAX_WAITING = 12;
const HISTORY_TURNS = 24;
const now = () => Math.floor(Date.now() / 1000);
const nobody = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

export class Desk extends EventEmitter {
  readonly channels: Channels;
  readonly subs: Subs;
  private readonly jobs = new Map<string, Job>();
  private readonly onChannel = new Map<string, Job>();
  private readonly lanes = { computer: new Line(1), api: new Line(3) };
  private readonly talks = new Map<string, { at: number; messages: Anthropic.MessageParam[] }>();
  private readonly recentFile = resolve(localDir(), "node/jobs.json");
  private recent: DeskJob[];
  private closing = new Map<string, Promise<Closed>>();
  private later = new Map<string, number>();

  constructor(
    readonly c: Jari,
    readonly owner: Owner,
    readonly agents: Agent[],
    readonly log: (s: string) => void,
    readonly payWaitMs = PAY_WAIT_MS,
  ) {
    super();
    this.channels = new Channels(resolve(localDir(), "node/channels.json"), c.market.id);
    this.subs = new Subs(resolve(localDir(), "node/subs.json"));
    this.recent = readJson<DeskJob[]>(this.recentFile) ?? [];
  }

  private agentOfPlan = (plan: bigint) => this.agents.find((a) => Object.values(this.owner.plans(a.id)).includes(String(plan))) ?? null;
  private subsOf = (agent: Agent, all: Sub[]) => all.filter((s) => s.provider === this.owner.address && this.agentOfPlan(s.plan)?.id === agent.id);
  private subsRead: { at: number; subs: Promise<Sub[]> } | null = null;
  private allSubs(maxAgeMs: number): Promise<Sub[]> {
    if (!this.subsRead || Date.now() - this.subsRead.at > maxAgeMs) {
      const subs = this.c.market.allSubs();
      subs.catch(() => (this.subsRead = null));
      this.subsRead = { at: Date.now(), subs };
    }
    return this.subsRead.subs;
  }

  async info(): Promise<NodeInfo> {
    const all = await this.allSubs(15_000).catch(() => [] as Sub[]);
    return {
      jari: 1,
      owner: this.owner.address,
      name: this.owner.o.name,
      market: this.c.market.id,
      token: TESTNET.usdc.sac,
      ...(this.owner.setup ? { setup: this.owner.setup } : {}),
      agents: this.agents.map((a) => {
        const s = a.state();
        const plans = this.owner.plans(a.id);
        return {
          id: a.id,
          name: a.name,
          job: a.job,
          model: a.model,
          ...(this.owner.setup && s.state === "online" ? { state: "offline" as const, reason: this.owner.setup } : s),
          unitPrice: String(a.unitPrice),
          plans: (["hour", "week"] as const).flatMap((every) => (plans[every] === undefined ? [] : [{ id: plans[every]!, every }])),
          ...(this.owner.o.wordOnly ? { wordOnly: true as const } : {}),
          seats: { total: a.seats, taken: seated(this.subsOf(a, all), a.seats).filter((x) => endOf(x) > now()).length },
          edits: a.edits,
          placeholder: a.placeholder,
          ...(a.sample ? { sample: a.sample } : {}),
          ...(a.caution ? { caution: a.caution } : {}),
        };
      }),
    };
  }

  /** Runs one question. Throws Refused before anything is written; after that, everything arrives as events. */
  async ask(q: Ask, emit: (e: AnswerEvent) => void, gone: AbortSignal): Promise<void> {
    const agent = this.agents.find((a) => a.id === q.agent);
    if (!agent) throw new Refused("no_agent", "There is no such agent here.", 404);
    if (this.owner.setup) throw new Refused("offline", this.owner.setup, 503);
    const state = agent.state();
    if (state.state !== "online") throw new Refused("offline", state.reason ?? "This agent is offline.", 503);
    if (typeof q.text !== "string" || !q.text.trim()) throw new Refused("empty", "Write something first.");
    if (q.text.length > agent.maxChars) throw new Refused("too_long", `That is ${q.text.length.toLocaleString("en-US")} characters; ${agent.name} takes ${agent.maxChars.toLocaleString("en-US")} at a time.`, 413);
    const ref = payRef(q.pay);
    const question = { market: this.c.market.id, owner: this.owner.address, agent: q.agent, pay: q.pay, nonce: q.nonce, text: q.text };
    const signedBy = (address: string) => {
      if (!verifyQuestion(address, question, q.sig)) throw new Refused("bad_signature", "The question isn't signed by the one who pays.", 401);
    };
    const lane = this.lanes[agent.lane];
    if (lane.ahead > MAX_WAITING) throw new Refused("busy", "Too many people are waiting. Try again in a minute.", 503);

    let who: string;
    let sub: { id: bigint; period: number } | null = null;
    let base = 0;
    let most = Infinity;
    const channel = "channel" in q.pay ? q.pay.channel : null;
    if (channel !== null) {
      if (!/^\d{1,18}$/.test(channel)) throw new Refused("bad_channel", "That isn't a payment channel.");
      const ch = await this.c.market.channel(BigInt(channel));
      checkChannel(ch, this.owner.address, TESTNET.usdc.sac, agent.unitPrice);
      signedBy(StrKey.encodeEd25519PublicKey(Buffer.from(ch.commitKey, "hex")));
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
      const id = (q.pay as { sub: string }).sub;
      if (!/^\d{1,18}$/.test(id)) throw new Refused("bad_sub", "That isn't a subscription.");
      const s = await this.c.market.sub(BigInt(id));
      if (s.provider !== this.owner.address || this.agentOfPlan(s.plan)?.id !== agent.id) throw new Refused("wrong_plan", `That subscription isn't for ${agent.name}.`, 403);
      signedBy(s.subscriber);
      const plan = String(s.plan) === this.owner.plans(agent.id).hour ? agent.hour : agent.week;
      const period = this.subs.admit({ sub: s, all: this.subsOf(agent, await this.allSubs(0)), seats: agent.seats, calls: plan.calls, now: now() });
      sub = { id: s.id, period };
      who = s.subscriber;
    }
    this.subs.nonce(ref, q.nonce);

    const job: Job = { id: randomBytes(16).toString("hex"), agent: agent.id, abort: new AbortController(), had: null, done: Promise.resolve() };
    let finished = () => {};
    job.done = new Promise((r) => (finished = r));
    this.jobs.set(job.id, job);
    if (channel !== null) this.onChannel.set(channel, job);
    const quit = () => job.abort.abort();
    gone.addEventListener("abort", quit, { once: true });
    const signal = job.abort.signal;
    const meter = new Meter();
    let ending = "finished" as Ending;
    let failed: string | null = null;
    let first = 0;
    let last = 0;
    this.emit("job", { id: job.id, agent: agent.id, state: "started" });
    try {
      emit({ type: "start", job: job.id, ahead: lane.ahead });
      await lane.run(async () => {
        const run = agent.run(q.text, signal, this.talk(`${agent.id}:${ref}`));
        for await (const e of run) {
          if (signal.aborted) break;
          if (e.type === "part") meter.part();
          if (e.type === "text") {
            if (channel !== null) {
              const book = this.channels.books[channel];
              const units = unitsFinished(meter.text + e.delta);
              if (base + units > most) {
                ending = "limit";
                break;
              }
              const behind = base + meter.soFar - book.signed.calls;
              if (behind >= book.credit && !(await this.channels.paidUp(channel, base + meter.soFar - book.credit + 1, this.payWaitMs, signal))) {
                if (!signal.aborted) ending = "unpaid";
                break;
              }
              book.owed = Math.max(book.owed, base + units);
            }
            meter.add(e.delta);
            last = Date.now();
            first ||= last;
          }
          emit(e);
        }
        if (ending !== "finished") job.abort.abort();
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
      let units = 0;
      let total = 0n;
      if (channel !== null) {
        const book = this.channels.books[channel];
        // at the limit every word sent was a whole one: only the next one was held back
        const due = Math.min(ending === "finished" || ending === "limit" ? meter.finished : meter.soFar, job.had ?? Infinity);
        if (ending !== "unpaid" && ending !== "error" && !gone.aborted) {
          emit({ type: "owed", units: base + due });
          await this.channels.paidUp(channel, base + due, this.payWaitMs, gone);
        }
        units = book.signed.calls - base;
        total = BigInt(book.signed.cumulative);
        book.credit = units >= due ? 3 : 1;
        book.owed = book.signed.calls;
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
        units,
        cost: String(BigInt(units) * agent.unitPrice),
        total: String(total),
        ending,
        secs: first ? Math.max(1, last - first) / 1000 : 0,
        questionHash: sha256(q.text),
        answerHash: sha256(meter.text),
        at: new Date().toISOString(),
      };
      if (sub && meter.words > 0 && ending !== "error")
        this.subs.add(sub.id, { job: job.id, period: sub.period, words: meter.words, ending, questionHash: receipt.questionHash, answerHash: receipt.answerHash, at: receipt.at });
      this.recent = [{ ...receipt, who }, ...this.recent].slice(0, 200);
      writeJson(this.recentFile, this.recent);
      this.log(`${agent.name}  ${nobody(who)}  ${meter.words} words, ${ending}${channel !== null ? `, ${fromUnits(receipt.cost)} USDC signed` : `, subscription ${sub!.id}`}${failed ? `  (${failed})` : ""}`);
      if (failed) emit({ type: "error", code: "agent_failed", message: failed });
      emit({ type: "done", receipt });
    } finally {
      gone.removeEventListener("abort", quit);
      this.jobs.delete(job.id);
      if (channel !== null) this.onChannel.delete(channel);
      finished();
      this.emit("job", { id: job.id, agent: agent.id, state: "ended" });
    }
  }
  private talk(key: string) {
    const t = this.talks.get(key);
    if (t && Date.now() - t.at < 2 * 3600_000 && t.messages.length < HISTORY_TURNS) {
      t.at = Date.now();
      return t.messages;
    }
    const fresh = { at: Date.now(), messages: [] as Anthropic.MessageParam[] };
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
  async close(s: Signed): Promise<Closed> {
    const b = this.channels.books[s.channel];
    if (!b) throw new Refused("unknown_channel", "This server never saw that limit.", 404);
    if (b.closed) return b.closed;
    const job = this.onChannel.get(s.channel);
    if (job) {
      this.stop(job.id);
      await job.done;
    }
    this.channels.accept(s);
    return this.settle(s.channel);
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
      this.log(`limit ${id} closed: ${fromUnits(after.settled)} USDC to you, ${fromUnits(after.refunded)} back to ${nobody(b.payer)}  tx ${tx.hash}`);
      return b.closed;
    })().finally(() => this.closing.delete(id));
    this.closing.set(id, p);
    return p;
  }

  /** Every half minute: note which agents are online, close idle or closing channels, claim periods that ended. */
  async tick() {
    if (this.owner.setup) return;
    for (const a of this.agents) if (a.state().state === "online") this.subs.beat(a.id, now());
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
    if (Object.keys(this.subs.state.uses).length) {
      const all = (await this.allSubs(0)).filter((s) => s.provider === this.owner.address);
      for (const d of this.subs.due(all, this.agentOfPlan, now()))
        await this.retry(`claim ${d.sub.id}/${d.period}`, async () => {
          const tx = await this.owner.send((k) => this.c.market.claimPeriod(k, d.sub.id, d.period, d.receiptHash));
          this.subs.state.claims.push({ sub: String(d.sub.id), period: d.period, amount: String(d.sub.pricePerPeriod), receiptHash: d.receiptHash, hash: tx.hash, at: new Date().toISOString() });
          this.subs.save();
          this.log(`subscription ${d.sub.id}, period ${d.period + 1}: claimed ${fromUnits(d.sub.pricePerPeriod)} USDC  tx ${tx.hash}`);
        });
    }
  }
  /** A failed chain step is said out loud and tried again five minutes later, not every tick. */
  private async retry(what: string, job: () => Promise<unknown>) {
    if ((this.later.get(what) ?? 0) > Date.now()) return;
    try {
      await job();
      this.later.delete(what);
    } catch (e) {
      this.later.set(what, Date.now() + 5 * 60_000);
      this.log(`could not ${what}: ${(e as Error).message}. Trying again in 5 minutes.`);
    }
  }

  /** What the owner sees about their own agents. No names, no texts. */
  view() {
    const books = Object.values(this.channels.books);
    const sum = (x: string[]) => String(x.reduce((a, b) => a + BigInt(b), 0n));
    return {
      working: this.jobs.size,
      jobs: this.recent.slice(0, 30),
      answers: this.recent.length,
      earned: { answers: sum(books.filter((b) => b.closed).map((b) => b.closed!.paid)), plans: sum(this.subs.state.claims.map((c) => c.amount)) },
      signed: sum(books.filter((b) => !b.closed).map((b) => b.signed.cumulative)),
      claims: this.subs.state.claims.slice(-10).reverse(),
      closed: books.filter((b) => b.closed?.hash).map((b) => ({ channel: b.signed.channel, ...b.closed! })).slice(-10).reverse(),
    };
  }
}
