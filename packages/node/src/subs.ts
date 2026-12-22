/**
 * Subscriptions, from the owner's side. The contract would let an owner claim a period the moment it begins. This server
 * is stricter: it claims a period only after it has ended, only if it answered at least one question in it, and never
 * for someone it had no seat for or who bought while the agent was offline.
 */
import { SEE_CALLS, periodAt, seated, type CallMessage, type Sub } from "@jari/sdk";
import { readJson, sha256, writeJson } from "./files.js";
import { Refused } from "./channels.js";

export interface Use {
  job: string;
  period: number;
  words: number;
  ending: string;
  questionHash: string;
  answerHash: string;
  at: string;
  /** Which seat of a split subscription asked, counted from 0. Whoever buys the seat takes over what is left in it. */
  seat?: number;
}
interface State {
  /** sub id -> what was answered on it */
  uses: Record<string, Use[]>;
  nonces: Record<string, number>;
  /** agent id -> [from, to] in seconds, while it was online here */
  online: Record<string, [number, number][]>;
  /** sub id -> periods in which its holder asked and the owner's limit for the day said no. Those aren't claimed. */
  turnedAway: Record<string, number[]>;
  claims: { sub: string; period: number; amount: string; receiptHash: string; hash: string; at: string }[];
}
const GAP = 90;

export class Subs {
  readonly state: State;
  constructor(private readonly file: string) {
    this.state = { uses: {}, nonces: {}, online: {}, turnedAway: {}, claims: [], ...(readJson<State>(file) ?? {}) };
  }
  save() {
    writeJson(this.file, this.state);
  }
  /** Called while an agent is online; a pause of over 90 seconds starts a new stretch. */
  beat(agent: string, now: number) {
    const w = (this.state.online[agent] ??= []);
    const last = w[w.length - 1];
    if (last && now - last[1] <= GAP) last[1] = now;
    else w.push([now, now]);
    this.save();
  }
  wasOnline(agent: string, at: number) {
    return (this.state.online[agent] ?? []).some(([a, b]) => at >= a - 5 && at <= b + GAP);
  }

  /**
   * Can this subscription ask now? Returns the period it is in. `share` is one seat of a split one, and how many of the
   * answers are its own.
   */
  admit(o: { sub: Sub; all: Sub[]; seats: number; calls: number; now: number; share?: { seat: number; calls: number } }): number {
    const { sub, now } = o;
    const period = periodAt(sub, now);
    if (period === null) throw new Refused("sub_over", "This subscription is over.", 402);
    if (!seated(o.all, o.seats).some((s) => s.id === sub.id)) throw new Refused("no_seat", "Every seat was taken when this subscription was bought. Cancel it to get the rest back; its owner won't claim it.", 409);
    const [used, most] = o.share ? [this.used(sub.id, period, o.share.seat), o.share.calls] : [this.used(sub.id, period), o.calls];
    if (used >= most) throw new Refused("no_answers_left", `${o.share ? `Your ${most}` : `All ${most}`} answers of this period are used. The next one starts ${new Date((Number(sub.start) + Number(sub.periodSecs) * (period + 1)) * 1000).toISOString()}.`, 402);
    return period;
  }
  used(sub: bigint, period: number, seat?: number) {
    return (this.state.uses[String(sub)] ?? []).filter((u) => u.period === period && (seat === undefined || u.seat === seat)).length;
  }
  /** A renter saw a call before its outcome. That is what a period of a trading agent is paid for. Counted once for each call. */
  sawCall(sub: bigint, period: number, m: CallMessage) {
    const job = `call-${m.index}`;
    if (this.state.uses[String(sub)]?.some((u) => u.period === period && u.job === job)) return false;
    this.add(sub, { job, period, words: 0, ending: "seen", questionHash: sha256(SEE_CALLS), answerHash: m.hash, at: new Date().toISOString() });
    return true;
  }
  add(sub: bigint, u: Use) {
    (this.state.uses[String(sub)] ??= []).push(u);
    this.save();
  }
  turnAway(sub: bigint, period: number) {
    const p = (this.state.turnedAway[String(sub)] ??= []);
    if (!p.includes(period)) p.push(period);
    this.save();
  }
  nonce(ref: string, nonce: number) {
    if (!Number.isSafeInteger(nonce) || nonce <= (this.state.nonces[ref] ?? 0)) throw new Refused("seen", "That question was already sent.", 409);
    this.state.nonces[ref] = nonce;
    this.save();
  }

  /** The periods this server has earned and not claimed yet, with the hash of what it did in each. */
  due(all: Sub[], agentOf: (plan: bigint) => { id: string; seats: number } | null, now: number): { sub: Sub; period: number; receiptHash: string }[] {
    const out: { sub: Sub; period: number; receiptHash: string }[] = [];
    for (const sub of all) {
      const agent = agentOf(sub.plan);
      const uses = this.state.uses[String(sub.id)];
      if (!agent || !uses?.length) continue;
      const peers = all.filter((s) => agentOf(s.plan)?.id === agent.id);
      if (!seated(peers, agent.seats).some((s) => s.id === sub.id)) continue;
      for (let p = 0; p < sub.periods; p++) {
        const ended = Number(sub.start) + Number(sub.periodSecs) * (p + 1) <= now;
        const did = uses.filter((u) => u.period === p);
        if (!ended || !did.length || sub.claimed[p] || this.state.turnedAway[String(sub.id)]?.includes(p)) continue;
        if (p === 0 && !this.wasOnline(agent.id, Number(sub.start))) continue;
        out.push({ sub, period: p, receiptHash: sha256(JSON.stringify(did)) });
      }
    }
    return out;
  }
}
