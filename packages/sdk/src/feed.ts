/** Reflector's prices, read from the contract that settles the calls: what a call that is still running is worth now. */
import { RECORD, type Coin } from "./record.js";
import { native, sv } from "./scval.js";
import type { Chain } from "./tx.js";

/** One five-minute price, with 14 decimals like Reflector writes it. */
export interface PriceMark {
  at: number;
  price: bigint;
}
const asset = (coin: Coin) => sv.vec([sv.symbol("Other"), sv.symbol(coin)]);
/** As many as the contract gives at once. */
const PAGE = 21;

/** The newest marks of a coin, oldest first. */
export async function newestMarks(chain: Chain, feed: string, coin: Coin, n = PAGE): Promise<PriceMark[]> {
  const got = await chain.read(feed, "prices", [asset(coin), sv.u32(Math.min(n, PAGE) - 1)], (v) => native(v) as { price: bigint; timestamp: bigint }[] | null);
  return (got ?? []).map((p) => ({ at: Number(p.timestamp), price: p.price })).reverse();
}
/** The price at one mark. null: Reflector skipped it, or hasn't written it yet. */
export const markAt = (chain: Chain, feed: string, coin: Coin, at: number): Promise<bigint | null> =>
  chain.read(feed, "price", [asset(coin), sv.u64(at)], (v) => (native(v) as { price: bigint } | null)?.price ?? null);

/**
 * The marks from `from` to `to` that Reflector has by now, oldest first. `have`: those from an earlier look, so that only what is new is
 * read. The first one and the last one decide a call, so they are asked for by name.
 */
export async function marksBetween(chain: Chain, feed: string, coin: Coin, from: number, to: number, have: PriceMark[] = []): Promise<PriceMark[]> {
  const all = new Map(have.map((m) => [m.at, m.price]));
  for (const m of await newestMarks(chain, feed, coin)) all.set(m.at, m.price);
  const newest = Math.min(to, Math.max(...all.keys()));
  const missing = [];
  for (let at = from; at <= newest; at += RECORD.tick) if (!all.has(at)) missing.push(at);
  for (const [at, price] of await Promise.all(missing.slice(0, 12).map(async (at) => [at, await markAt(chain, feed, coin, at)] as const))) if (price !== null) all.set(at, price);
  return [...all].filter(([at]) => at >= from && at <= to).map(([at, price]) => ({ at, price })).sort((a, b) => a.at - b.at);
}
