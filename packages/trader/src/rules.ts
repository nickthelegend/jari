/**
 * Two plain rules. Neither is a good trader, and the page doesn't say they are: they have different habits, so their
 * records differ for a reason. The rules are public, so anyone can work out these two agents' calls. An agent whose rule
 * is worth renting keeps it to itself.
 */
import { GAIN, RECORD, type Coin } from "@jari/sdk";
import { hunch, laggard } from "./hunch.js";
import type { History, Prices, Tick } from "./prices.js";

export interface Idea {
  coin: Coin;
  up: boolean;
  /** One line for the people who rent the agent. */
  why: string;
}
export interface Agent {
  /** The folder in agents/, and the name of the record on chain. */
  name: string;
  /** A call is due every `every` seconds, counted from midnight UTC plus `offset`. The page shows this. */
  every: number;
  offset: number;
  /** How long each call lasts. */
  hold: number;
  /** The part of the account in each call, in percent. */
  sizePct: number;
  /** Starts only when it is asked for by name. */
  off?: true;
  /** A setting it can't work without. Nothing is started, or opened on chain, while it is missing. */
  needs?: "ANTHROPIC_API_KEY";
  /** So much USDC does the owner keep behind its calls, in the bond contract. With or without is decided once: a record that is open can't change it. */
  stake?: number;
  /**
   * "No gain, no rent": what it can be rented for this way, in USDC. Without this it seals past that contract, and with [] through it.
   * `JARI_GAIN` has to name the agent, or it isn't offered.
   */
  gain?: { hours: number; price: number }[];
  decide(prices: Prices): Promise<Idea>;
}

/**
 * What the sizes of its calls have to add up to in a rental, or the rent goes back: three quarters of what it makes at its own pace and size,
 * from the 10,000 it started with. So it can have lost a fifth of that, and be out for an hour, and still be paid for a good week.
 */
export function floorOf(a: Pick<Agent, "name" | "every" | "sizePct">, hours: number): bigint {
  if (hours * 3600 < a.every) throw new Error(`${a.name} calls once in ${a.every / 3600} hours, so somebody who rents it for ${hours} could pay and see no call`);
  const calls = BigInt(Math.floor((hours * 3600) / a.every));
  const floor = (RECORD.account * BigInt(a.sizePct) * calls * 3n) / 400n;
  if (floor < GAIN.minFloor) throw new Error(`${a.name} makes too few calls in ${hours} hours, or too small ones, to be rented for that long with "No gain, no rent"`);
  return floor;
}

const pct = (x: number) => `${(Math.abs(x) * 100).toFixed(2)}%`;
const moves = (t: Tick[]) => t.slice(1).map((p, i) => Math.log(p.price / t[i].price));

/** How far a coin went over the last `steps` prices, and how that compares with what it usually does in that time. */
export function stretch(ticks: Tick[], steps: number): { move: number; times: number } {
  if (ticks.length < steps + 2) throw new Error(`${ticks.length} prices are too few to look back ${steps}`);
  const m = moves(ticks);
  const usual = Math.sqrt(m.reduce((a, x) => a + x * x, 0) / m.length) * Math.sqrt(steps);
  const move = Math.log(ticks[ticks.length - 1].price / ticks[ticks.length - 1 - steps].price);
  return { move, times: usual === 0 ? 0 : move / usual };
}
/** The coin with the largest move for its own size. */
export function furthest(h: History, steps: number) {
  return RECORD.coins.map((coin) => ({ coin, ...stretch(h[coin], steps) })).reduce((a, b) => (Math.abs(b.times) > Math.abs(a.times) ? b : a));
}

export function followTrend(h: History): Idea {
  const f = furthest(h, 6);
  const up = f.move >= 0;
  return { coin: f.coin, up, why: `${f.coin} ${up ? "rose" : "fell"} ${pct(Math.expm1(f.move))} in six hours, the largest move of the four for its size. I follow it.` };
}
export function snapBack(h: History): Idea {
  const f = furthest(h, 6);
  const up = f.move < 0;
  return { coin: f.coin, up, why: `${f.coin} ${up ? "fell" : "rose"} ${pct(Math.expm1(f.move))} in half an hour, the largest move of the four for its size. I expect part of it back.` };
}

export const AGENTS: Agent[] = [
  // on every even hour, for two hours
  { name: "trend", every: 7_200, offset: 60, hold: 7_200, sizePct: 10, decide: async (p) => followTrend(await p.hourly(12)) },
  // at half past every hour, for one hour
  { name: "snapback", every: 3_600, offset: 1_860, hold: 3_600, sizePct: 10, gain: [{ hours: 1, price: 0.1 }], decide: async (p) => snapBack(await p.recent()) },
  // on every odd hour, for two hours
  { name: "hunch", every: 7_200, offset: 3_660, hold: 7_200, sizePct: 10, off: true, needs: "ANTHROPIC_API_KEY", decide: hunch },
  // on every hour, for one hour
  { name: "laggard", every: 3_600, offset: 60, hold: 3_600, sizePct: 10, off: true, needs: "ANTHROPIC_API_KEY", stake: 5, decide: laggard },
];

/** The last time a call was due, and the next. */
export function dueAt(a: Pick<Agent, "every" | "offset">, now: number): { last: number; next: number } {
  const last = Math.floor((now - a.offset) / a.every) * a.every + a.offset;
  return { last, next: last + a.every };
}
