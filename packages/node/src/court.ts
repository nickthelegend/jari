/**
 * The owner's side of jobs with a stake (packages/contracts/court): puts the stake there that AGENT.md names, takes paid jobs that the
 * agent can do in time, hands the answer in, and votes when one of the owner's agents was drawn.
 *
 * Everything is worked out from the ledger again on every look, so a restart loses nothing. The only thing that lives here alone is the
 * salt of a sealed vote. It is on disk before the seal is sent: without it the vote can't be opened, and that costs money.
 */
import { randomBytes } from "node:crypto";
import type { Keypair } from "@stellar/stellar-sdk";
import { COURT, courtNow, courtSeal, courtTerms, drandSignature, drandTime, fromUnits, type CourtClient, type CourtJob, type CourtOrder, type CourtVote, type Hex, type Stake, type Submitted } from "@jari/sdk";
import type { Agent } from "./agents.js";
import type { Say } from "./desk.js";
import { readJson, writeJson } from "./files.js";
import { cutTo, type Think } from "./opinion.js";

/** What AGENT.md says about whole jobs and votes. */
export interface Staked {
  /** The least price of a whole job, in contract units. Without it the agent takes none. */
  task?: bigint;
  /** What the owner puts behind it. It is never filled up again by itself: what is lost is lost until the owner writes a higher number. */
  stake: bigint;
  votes: boolean;
}
type Worker = Pick<Agent, "id" | "name" | "maxChars" | "state" | "run"> & { staked?: Staked; think?: Think };
/** The part of the contract's client that is used here. */
export type CourtChain = Pick<CourtClient, "id" | "stakes" | "jobs" | "words" | "ordersFor" | "dutiesOf" | "voters" | "stake" | "leave" | "withdraw" | "enlist" | "take" | "deliver" | "draw" | "seal" | "open" | "end">;
export interface CourtOn {
  court: CourtChain;
  /** The owner's address, and their line for transactions. */
  owner: { address: string; send: <T>(job: (key: Keypair) => Promise<Submitted<T>>) => Promise<Submitted<T>> };
  agents: Worker[];
  file: string;
  say: Say;
  /** Buys the test USDC that the wallet is short of for a stake. null: it has enough. */
  buy?: (needs: bigint) => Promise<{ hash: string } | null>;
  /** Also end jobs of others whose date is over, so that nobody has to come back for their money. */
  keeper?: boolean;
  now?: () => number;
  drand?: (round: number) => Promise<Hex>;
}
interface Saved {
  /** The contract that all of this is about. Another one knows none of it. */
  court: string;
  /** Read the events from here on. */
  ledger: number;
  /** Jobs and votes that aren't over, and which agent they are for. */
  open: Record<Hex, string>;
  votes: Record<Hex, CourtVote>;
  /** The jobs whose vote went against the owner in the last day, and when each was asked for. */
  lost: Record<Hex, number>;
  /** What was put behind each agent so far, in contract units. An entry that sleeps on the ledger must not look like no stake at all. */
  put: Record<string, string>;
}

/** Under this many seconds an agent doesn't begin. */
export const NEEDS = 90;
const AT_ONCE = 3;
const DAY = 86_400;
const TOLD = (job: string) =>
  `Somebody has paid for this whole job. Hand in the finished work now, in one answer of at most ${COURT.maxAnswer - 1_000} characters. It is checked against the written job, word by word: do every part of it, keep the form it asks for, and put nothing before or after the work. Nobody can answer a question, so decide yourself what is left open. Only if you can't do a part of it, say which.\n\n${job}`;

/** Why an agent leaves a job alone. null: it takes it. */
export function leaves(o: Pick<CourtOrder, "price" | "due" | "text">, a: Worker, stake: Pick<Stake, "free"> | null, at: { now: number; running: number; lost: number }): string | null {
  if (a.staked?.task === undefined) return `${a.name} takes no whole jobs`;
  if (o.price < a.staked.task) return `it pays ${fromUnits(o.price)} USDC, and ${a.name} works from ${fromUnits(a.staked.task)}`;
  if (o.due - at.now < NEEDS) return "there is too little time left";
  if (o.text.length + TOLD("").length > a.maxChars) return "it is too long for this agent";
  if (a.state().state !== "online") return a.state().reason ?? "the agent is off";
  if (!stake || stake.free < courtTerms(o.price).reserve) return "too little of its stake is free";
  if (at.running >= AT_ONCE) return `it works on ${at.running} already`;
  // something is wrong with it, or with those who order. A person should look before more money is lost
  if (at.lost >= 2) return "two votes went against it within a day";
  return null;
}

export class Court {
  private readonly saved: Saved;
  /** Jobs that an agent works on in this program. */
  private readonly busy = new Map<Hex, Promise<void>>();
  private readonly shopped = new Set<string>();
  private readonly told = new Set<string>();
  private readonly stop = new AbortController();
  private readonly now: () => number;
  constructor(private readonly on: CourtOn) {
    const was = readJson<Saved>(on.file);
    this.saved = was?.court === on.court.id ? was : { court: on.court.id, ledger: 0, open: {}, votes: {}, lost: {}, put: {} };
    this.now = on.now ?? (() => Math.floor(Date.now() / 1000));
  }
  /** Is there anything to do for this contract? */
  static wanted = (agents: Pick<Worker, "staked">[]) => agents.some((a) => a.staked);
  private save = () => writeJson(this.on.file, this.saved);
  /** The same trouble is said once, not at every look. */
  private once(text: string) {
    if (this.told.has(text)) return;
    if (this.told.size > 500) this.told.clear();
    this.told.add(text);
    this.on.say({ kind: "trouble", text });
  }

  /** One look at the ledger, and everything that can be done now. */
  async tick() {
    const { court, owner, agents, keeper } = this.on;
    const stakes = await this.stakes();
    const [orders, duties] = [await court.ordersFor(keeper ? null : owner.address, this.saved.ledger), await court.dutiesOf(owner.address, this.saved.ledger)];
    for (const o of orders.orders) this.saved.open[o.id] ??= o.agent;
    for (const d of duties.duties) this.saved.open[d.id] ??= d.agent;
    this.saved.ledger = Math.min(orders.upTo, duties.upTo);
    this.save();
    const ids = Object.keys(this.saved.open);
    const jobs = await court.jobs(ids);
    // what has begun comes before what is new
    const order = (j: CourtJob | null) => (!j ? 0 : j.step === "open" ? 2 : 1);
    const all = ids.map((id, i) => ({ id, j: jobs[i] })).sort((x, y) => order(x.j) - order(y.j));
    for (const { id, j } of all) {
      if (this.stop.signal.aborted) return;
      if (!j) continue; // the public server is a moment behind
      if (j.step === "over") {
        this.over(j);
        continue;
      }
      try {
        const a = j.owner === owner.address ? agents.find((x) => x.id === j.agent) : undefined;
        await this.step(j, a, stakes.find((s) => s?.agent === j.agent && s.owner === j.owner) ?? null);
      } catch (e) {
        // somebody else pressed first, or the server is a moment behind. The next look knows
        if (!/WrongStep/.test((e as Error).message)) this.once(`job ${id.slice(0, 8)}: ${(e as Error).message}`);
      }
    }
  }

  private async step(j: CourtJob, a: Worker | undefined, stake: Stake | null) {
    const { court, owner, say } = this.on;
    const now = this.now();
    const { can } = courtNow(j, now);
    const name = `job ${j.id.slice(0, 8)}`;
    if (can.includes("end")) {
      const tx = await owner.send((k) => court.end(k, j.id));
      return say({ kind: "note", text: `${name} is over: ${HOW[tx.returnValue]}`, tx: tx.hash });
    }
    if (a && can.includes("take")) {
      const { text } = await court.words(j);
      if (text === null) return this.once(`${name}: its words aren't on the public server`);
      const why = leaves({ price: j.price, due: j.due, text }, a, stake, { now, running: this.busy.size, lost: Object.values(this.saved.lost).filter((t) => t > now - DAY).length });
      if (why) return this.once(`${name} is left alone: ${why}`);
      const tx = await owner.send((k) => court.take(k, j.id));
      say({ kind: "note", text: `${a.name} takes ${name} for ${fromUnits(j.price)} USDC, with ${fromUnits(j.part)} of its stake behind it`, tx: tx.hash });
      if (stake) stake.free -= j.part + 3n * j.fee;
      return this.begin(j, a, text);
    }
    if (a && can.includes("deliver") && !this.busy.has(j.id)) {
      // taken before this program started, or the model failed the last time
      const { text } = await court.words(j);
      return text === null ? this.once(`${name}: its words aren't on the public server`) : this.begin(j, a, text);
    }
    if (can.includes("draw") && drandTime(j.round) + 3 <= now) {
      const signature = await (this.on.drand ?? drandSignature)(j.round);
      const tx = await owner.send((k) => court.draw(k, j.id, signature));
      return say({ kind: "note", text: `three voters are drawn for ${name}`, tx: tx.hash });
    }
    const mine = j.ballots.find((b) => b.owner === owner.address);
    if (!mine) return;
    if (!mine.seal && now <= j.sealBy) return this.seal(j, mine.agent);
    if (mine.seal && mine.done === null && can.includes("open")) return this.open(j, mine.seal);
  }

  // ---------------------------------------------------------------- a job
  /** The work runs beside everything else; votes don't wait for it. */
  private begin(j: CourtJob, a: Worker, text: string) {
    const { court, owner, say } = this.on;
    const name = `job ${j.id.slice(0, 8)}`;
    const work = async () => {
      const late = AbortSignal.timeout(Math.max(1, j.due - this.now() - 20) * 1000);
      let answer = "";
      for await (const e of a.run(TOLD(text), AbortSignal.any([late, this.stop.signal]), [])) if (e.type === "text") answer += e.delta;
      if (this.stop.signal.aborted) return;
      if (late.aborted) throw new Error("it wasn't finished in time");
      if (!answer.trim()) throw new Error("the model said nothing");
      const tx = await owner.send((k) => court.deliver(k, j.id, cutTo(answer.trim(), COURT.maxAnswer, "\n(cut here: an answer holds 8,000 bytes)")));
      say({ kind: "note", text: `${a.name} handed in ${name}`, tx: tx.hash });
    };
    this.busy.set(
      j.id,
      work()
        .catch((e) => this.once(`${a.name}, ${name}: ${(e as Error).message}`))
        .finally(() => this.busy.delete(j.id)),
    );
  }

  // ---------------------------------------------------------------- a vote
  private async seal(j: CourtJob, agent: string) {
    const { court, owner, say, agents } = this.on;
    const name = `job ${j.id.slice(0, 8)}`;
    let v = this.saved.votes[j.id];
    if (!v) {
      const think = agents.find((a) => a.id === agent)?.think;
      if (!think) return this.once(`${agent} was drawn to vote about ${name}, and it isn't here any more. That costs a part of its stake`);
      const w = await court.words(j);
      // no vote about words that nobody could read
      if (w.text === null || w.answer === null) return this.once(`${name}: its words aren't on the public server, so there is no vote about it`);
      v = { ...(await think(w.text, w.answer)), salt: randomBytes(32).toString("hex") };
      this.saved.votes[j.id] = v;
      this.save();
    }
    const tx = await owner.send((k) => court.seal(k, j.id, courtSeal(court.id, j.id, owner.address, v)));
    say({ kind: "note", text: `a sealed vote about ${name}`, tx: tx.hash });
  }
  private async open(j: CourtJob, seal: Hex) {
    const { court, owner, say } = this.on;
    const v = this.saved.votes[j.id];
    const name = `job ${j.id.slice(0, 8)}`;
    if (!v || courtSeal(court.id, j.id, owner.address, v) !== seal) return this.once(`the vote about ${name} was sealed by another program, and only that one can open it`);
    const tx = await owner.send((k) => court.open(k, j.id, owner.address, v));
    say({ kind: "note", text: `${name}: ${v.done ? "done" : "not done"}. ${v.reason}`, tx: tx.hash });
  }

  private over(j: CourtJob) {
    if (j.end === "notDone" && j.owner === this.on.owner.address) {
      // by the job and by its own time: the last ledger is read twice, and a loss counts once
      this.saved.lost = Object.fromEntries([...Object.entries(this.saved.lost), [j.id, j.askedAt] as const].filter(([, t]) => t > this.now() - DAY));
      this.once(`the vote about job ${j.id.slice(0, 8)} went against ${j.agent}. It cost ${fromUnits(j.part + j.fee * BigInt(j.ballots.filter((b) => b.done !== null).length))} USDC of its stake`);
    }
    delete this.saved.open[j.id];
    delete this.saved.votes[j.id];
    this.save();
  }

  // ---------------------------------------------------------------- the stake
  /** Brings the stakes to what AGENT.md says, and returns them. */
  private async stakes(): Promise<(Stake | null)[]> {
    const { court, owner, say } = this.on;
    const of = this.on.agents.flatMap((a) => (a.staked ? [{ a, s: a.staked }] : []));
    if (!of.length) return [];
    const now = await court.stakes(of.map(({ a }) => ({ owner: owner.address, agent: a.id })));
    let changed = false;
    for (const [i, { a, s }] of of.entries()) {
      const has = now[i];
      const doing = async <T>(text: string, job: (k: Keypair) => Promise<Submitted<T>>) => {
        const tx = await owner.send(job);
        changed = true;
        say({ kind: "note", text: `${a.name}: ${text}`, tx: tx.hash });
      };
      try {
        const before = [(has?.stake ?? 0n) + (has?.lost ?? 0n), BigInt(this.saved.put[a.id] ?? 0)].reduce((x, y) => (x > y ? x : y));
        const missing = s.stake - before;
        if (s.stake === 0n) {
          // the owner wants out: all that no job needs, in a day
          if (has?.leaving && this.now() >= has.leavesAt) {
            await doing("its stake is back", (k) => court.withdraw(k, owner.address, a.id));
            delete this.saved.put[a.id];
          } else if (has && !has.leaving && has.stake > has.held) await doing("its stake leaves in a day", (k) => court.leave(k, a.id, has.stake - has.held));
          continue;
        }
        // the owner wanted out, and doesn't any more
        if (has?.leaving) await doing("its stake stays", (k) => court.leave(k, a.id, 0n));
        // no money goes behind an agent that can't work, like one without its key
        const add = missing > 0n && a.state().state === "online";
        if (add) {
          // once for each start: at a bad price this must not go on until the wallet is empty
          const bought = this.shopped.has(a.id) ? null : await this.on.buy?.(missing);
          this.shopped.add(a.id);
          if (bought) say({ kind: "note", text: `${a.name}: bought test USDC for its stake`, tx: bought.hash });
          await doing(`${fromUnits(missing)} USDC of stake`, (k) => court.stake(k, a.id, missing));
          this.saved.put[a.id] = String(s.stake);
          this.save();
        }
        const behind = (has?.stake ?? 0n) + (add ? missing : 0n) - (has?.held ?? 0n);
        if (s.votes && !has?.votes) {
          if (behind < COURT.voterKeeps) this.once(`${a.name} can't vote: less than ${fromUnits(COURT.voterKeeps)} USDC of its stake is free. Write a higher stake into its AGENT.md`);
          else await doing("votes from now on", (k) => court.enlist(k, a.id));
        }
      } catch (e) {
        this.once(`${a.name}'s stake: ${(e as Error).message}`);
      }
    }
    return changed ? court.stakes(of.map(({ a }) => ({ owner: owner.address, agent: a.id }))) : now;
  }

  /** Ends the work that runs, and waits for what was being sent. */
  async close() {
    this.stop.abort();
    await Promise.all(this.busy.values());
  }
}
const HOW: Record<string, string> = {
  untaken: "nobody took it, and the price is back", quiet: "nobody objected, and the agent is paid", late: "no answer came in time. The price is back, with a part of the stake",
  notDone: "the vote says not done. The price is back, with a part of the stake", done: "the vote says done, and the agent is paid", undecided: "there was no majority, and the price is back", accepted: "accepted",
};
