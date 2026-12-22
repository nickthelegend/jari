/** What people who paid say about an agent, read from their own Stellar accounts. */
import { mayRate, rate, ratings, type Rating, type Sub } from "@jari/sdk";
import { P, forget, load, useChain } from "./chain";
import type { AgentRow } from "./nodes";
import { wallet, type Seat } from "./seat";

const key = (r: AgentRow) => `ratings:${r.owner.address}/${r.card.id}`;
const isFor = (r: AgentRow) => (s: Sub) => s.provider === r.owner.address && r.card.plans.some((p) => p.id === String(s.plan));

export const useRatings = (r: AgentRow) => useChain<Rating[]>(r.card.plans.length ? key(r) : null, async () => ratings(P.chain, (await load("subs:all", () => P.market.allSubs())).filter(isFor(r))));
/** Your newest seat with this agent that its owner was paid for. */
export const rateable = (seat: Seat, r: AgentRow): Sub | null => [...(seat.subs ?? [])].reverse().find((s) => s.subscriber === wallet().publicKey() && isFor(r)(s) && mayRate(s)) ?? null;
export async function sendRating(r: AgentRow, sub: bigint, stars: number, words: string): Promise<string> {
  const tx = await rate(P.chain, wallet(), sub, stars, words);
  forget(key(r));
  return tx.hash;
}
