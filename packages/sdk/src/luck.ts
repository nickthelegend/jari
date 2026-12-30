/**
 * Good or lucky? 1,000 coin flippers make an agent's calls again: as many, of the same sizes, on the same coins and at the same two
 * prices. Only the direction is a toss. How many of them ended at least as high as the agent?
 *
 * It works from the calls that the record contract holds, and nothing is left to chance: every toss is one bit of a hash over the
 * agent's place in that contract, so everybody gets the same number. docs/LUCK.md says how, and what the number can't tell.
 */
import { hash } from "@stellar/stellar-sdk";
import { RECORD, type AgentRecord, type AgentRef, type Call } from "./record.js";

export const LUCK = {
  flippers: 1_000,
  /** So many tosses have to be behind it before it gives a number. A record says "Too early to tell" up to the same line. */
  enough: RECORD.enough,
  /** With at most so many flippers as good as the agent, luck is a poor explanation. */
  rare: 10,
} as const;

export interface Luck {
  /** Calls with a result, and the tosses they come to: calls that run side by side are one bet, and one toss. */
  calls: number;
  tosses: number;
  /** So many of the 1,000 did as well as the agent, or better. null: too few tosses, so too early to tell. */
  asGood: number | null;
  /** What the agent made, and what each flipper made, the worst first. In contract units, after costs. */
  made: number;
  flippers: number[];
}

/** What the tosses are drawn from. It is known before the agent's first call, and more calls don't change the older tosses. */
export const luckSeed = (r: AgentRef) => `jari-luck-1/${r.contract}/${r.owner}/${r.n}`;

/** Calls that one toss decides: what a flipper makes with them in the agent's own direction, and in the other one. */
interface Bet {
  first: Call;
  same: number;
  flipped: number;
}
/** A call that shares more than a quarter of its time with the first of a bet belongs to it: three calls at once are no three proofs. */
const beside = (a: Call, b: Call) => 4 * (Math.min(a.endsAt, b.endsAt) - Math.max(a.startsAt, b.startsAt)) > Math.min(a.endsAt - a.startsAt, b.endsAt - b.startsAt);
/** `calls` are the finished ones, oldest first. */
function betsOf(calls: Call[]): Bet[] {
  const bets: Bet[] = [];
  for (const c of calls) {
    let bet = bets.at(-1);
    if (!bet || !beside(bet.first, c)) bets.push((bet = { first: c, same: 0, flipped: 0 }));
    // Nobody knows which coin a missed call was on. The agent lost its whole size, as the contract says; a flipper pays only what a call costs.
    const fee = -Number((c.size + RECORD.cost - 1n) / RECORD.cost);
    bet.same += c.flipped === undefined ? fee : Number(c.result);
    bet.flipped += c.flipped === undefined ? fee : Number(c.flipped);
  }
  return bets;
}

/**
 * Give it a whole record: `calls` as readCalls or recallCalls give them. null when they don't add up to what the contract says the
 * agent made, because a number from some of the calls would tell another story.
 */
export function luckOf(record: AgentRecord, calls: Call[]): Luck | null {
  const done = calls.filter((c) => c.result !== undefined && c.state !== "no price").sort((a, b) => a.index - b.index);
  if (done.length !== record.finished || done.reduce((sum, c) => sum + c.result!, 0n) !== record.result) return null;
  const bets = betsOf(done);
  const flippers = play(luckSeed(record), bets);
  const made = Number(record.result);
  return { calls: done.length, tosses: bets.length, asGood: bets.length < LUCK.enough ? null : flippers.filter((x) => x >= made).length, made, flippers: flippers.sort((a, b) => a - b) };
}
/** Flipper f and the bet that starts with call i: bit f of sha256("<seed>/<i>/<f div 256>"), counted from the lowest bit of the first byte. 1 is the agent's own direction. */
function play(seed: string, bets: Bet[]): number[] {
  const sums = new Array<number>(LUCK.flippers).fill(0);
  for (const { first, same, flipped } of bets)
    for (let f = 0, bits: Uint8Array = new Uint8Array(); f < LUCK.flippers; f++) {
      if (f % 256 === 0) bits = hash(Buffer.from(`${seed}/${first.index}/${f / 256}`));
      sums[f] += (bits[(f % 256) >> 3] >> (f & 7)) & 1 ? same : flipped;
    }
  return sums;
}

/** The longest record somebody can type. */
export const TYPED_MOST = 10_000;
/**
 * For a record that somebody only tells: "8 right out of 10". So many of 1,000 coin flippers get at least as many right, on average.
 * Nothing is drawn here, because there is no agent to draw it for: it is the sum of the chances. It knows nothing of sizes, prices and
 * costs, and it believes the two numbers. null when they aren't a record.
 */
export function coinsWith(right: number, of: number): number | null {
  if (![right, of].every(Number.isSafeInteger) || of < 1 || of > TYPED_MOST || right < 0 || right > of) return null;
  // the chance of exactly k right, as a logarithm: 2^-10000 is too small for a number
  let log = -of * Math.LN2;
  let sum = 0;
  for (let k = 0; k <= of; k++) {
    if (k >= right) sum += Math.exp(log);
    log += Math.log((of - k) / (k + 1));
  }
  return Math.min(1, sum) * LUCK.flippers;
}
