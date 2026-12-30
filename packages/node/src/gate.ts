/** What strangers may use of the owner's computer. Requests from the computer itself are never counted. */
import type { IncomingMessage } from "node:http";
import { isIP } from "node:net";
import { Refused } from "./channels.js";

/** Per visitor and hour, and for everyone together. The numbers can be set with JARI_ASKS and JARI_ASKS_ALL. */
export interface Limits {
  asks: number;
  asksAll: number;
  /** Closing a limit makes the owner send a transaction. */
  closes: number;
  closesAll: number;
  /** Payments for one call. Each is checked on Stellar, and the owner sends it. */
  buys: number;
  buysAll: number;
  /** Programs for the Runner. */
  runs: number;
  runsAll: number;
  /** Everything else, per minute. */
  calls: number;
  callsAll: number;
  /** Answers at the same time. */
  atOnce: number;
  atOnceAll: number;
}
const whole = (name: string, or: number) => {
  const n = Number(process.env[name] || or);
  if (!Number.isInteger(n) || n < 1) throw new Error(`${name} is a whole number, at least 1. It is "${process.env[name]}"`);
  return n;
};
export const limits = (): Limits => ({ asks: whole("JARI_ASKS", 40), asksAll: whole("JARI_ASKS_ALL", 300), closes: 20, closesAll: 200, buys: 60, buysAll: 600, runs: whole("JARI_RUNS", 20), runsAll: whole("JARI_RUNS_ALL", 100), calls: 600, callsAll: 6000, atOnce: 2, atOnceAll: 12 });

type Peer = Pick<IncomingMessage, "headers"> & { socket: { remoteAddress?: string } };
/**
 * Who is asking. Behind a proxy that is the last address in X-Forwarded-For, the one the proxy itself wrote; what stands
 * before it was written by the visitor. It is believed only from a tunnel on this computer, or with JARI_BEHIND_PROXY=1.
 */
export function visitor(req: Peer): string {
  const from = (req.socket.remoteAddress ?? "").replace(/^::ffff:/, "");
  const told = String(req.headers["x-forwarded-for"] ?? "").split(",").at(-1)!.trim().replace(/^::ffff:/, "");
  const ip = isIP(told) && (from === "127.0.0.1" || from === "::1" || process.env.JARI_BEHIND_PROXY === "1") ? told : from;
  if (isIP(ip) !== 6) return ip;
  // one home gets a whole /64 of IPv6 addresses
  const [left, right = ""] = ip.split("%")[0].split("::");
  const groups = (s: string) => s.split(":").filter(Boolean);
  const all = [...groups(left), ...Array(Math.max(0, 8 - groups(left).length - groups(right).length)).fill("0"), ...groups(right)];
  return `${all.slice(0, 4).map((g) => parseInt(g, 16).toString(16)).join(":")}::/64`;
}

export class Gate {
  private counts = new Map<string, { until: number; n: number }>();
  private busy = new Map<string, number>();
  constructor(
    readonly max: Limits = limits(),
    private readonly now = () => Date.now(),
  ) {}

  private count(key: string, max: number, ms: number, sorry: (mins: string) => string) {
    const t = this.now();
    let c = this.counts.get(key);
    if (!c || c.until <= t) this.counts.set(key, (c = { until: t + ms, n: 0 }));
    if (c.n >= max) {
      const mins = Math.max(1, Math.ceil((c.until - t) / 60_000));
      throw new Refused("too_many", sorry(`${mins} minute${mins === 1 ? "" : "s"}`), 429);
    }
    c.n++;
    if (this.counts.size > 20_000) for (const [k, v] of this.counts) if (v.until <= t) this.counts.delete(k);
  }
  call(who: string) {
    this.count(`call ${who}`, this.max.calls, 60_000, () => "Too many requests. Wait a minute.");
    this.count("call", this.max.callsAll, 60_000, () => "Too many people at once. Wait a minute.");
  }
  close(who: string) {
    this.count(`close ${who}`, this.max.closes, 3600_000, (m) => `Too many limits closed. Try again in ${m}.`);
    this.count("close", this.max.closesAll, 3600_000, (m) => `Too many limits closed. Try again in ${m}.`);
  }
  buy(who: string) {
    const sorry = (m: string) => `Too many payments. Nothing was paid. Try again in ${m}.`;
    this.count(`buy ${who}`, this.max.buys, 3600_000, sorry);
    this.count("buy", this.max.buysAll, 3600_000, sorry);
  }
  run(who: string) {
    this.count(`run ${who}`, this.max.runs, 3600_000, (m) => `That was ${this.max.runs} programs in an hour. Try again in ${m}.`);
    this.count("run", this.max.runsAll, 3600_000, (m) => `The Runner has run all it can this hour. Try again in ${m}.`);
  }
  /** Lets one question in. Call what it returns when the answer is over. */
  ask(who: string): () => void {
    const mine = this.busy.get(who) ?? 0;
    const all = [...this.busy.values()].reduce((a, b) => a + b, 0);
    if (mine >= this.max.atOnce) throw new Refused("one_at_a_time", `${this.max.atOnce} answers are still being written for you.`, 429);
    if (all >= this.max.atOnceAll) throw new Refused("busy", "Too many people are waiting. Try again in a minute.", 503);
    this.count(`ask ${who}`, this.max.asks, 3600_000, (m) => `That was ${this.max.asks} questions in an hour. Try again in ${m}.`);
    this.count("ask", this.max.asksAll, 3600_000, (m) => `The agents here have answered all they can this hour. Try again in ${m}.`);
    this.busy.set(who, mine + 1);
    let over = false;
    return () => {
      if (over) return;
      over = true;
      const n = this.busy.get(who)! - 1;
      if (n) this.busy.set(who, n);
      else this.busy.delete(who);
    };
  }
}
