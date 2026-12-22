/** Money that reached agent owners, read from the market contract: limits that were settled and seats that were claimed. */
import { JARI, P } from "./chain";

/** The first payment channel made by Jari; the ones before belong to the earlier work. */
const FIRST = 3n;
const SHOWN = 5;
export interface Paid {
  id: string;
  what: string;
  paid: bigint;
  back: bigint | null;
  at: bigint;
}
const range = (from: bigint, to: bigint) => Array.from({ length: Math.max(0, Number(to - from)) }, (_, i) => from + BigInt(i));

export async function ledger(): Promise<Paid[]> {
  const [n, subs] = await Promise.all([P.market.channelCount(), P.market.allSubs()]);
  const from = n - 40n > FIRST ? n - 40n : FIRST;
  const ids = range(from, n);
  const channels = await P.market.channels(ids);
  return [
    ...channels.filter((c) => c.status === "Closed" && c.settled > 0n).map((c) => ({ id: `c${c.id}`, what: "Paid by the word", paid: c.settled, back: c.refunded, at: c.createdAt })),
    ...subs.filter((s) => s.plan >= JARI.plan && Object.keys(s.claimed).length).map((s) => ({ id: `s${s.id}`, what: `A seat, ${Object.keys(s.claimed).length} of ${s.periods} ${s.periodSecs === 3600n ? "hours" : "periods"}`, paid: s.pricePerPeriod * BigInt(Object.keys(s.claimed).length), back: s.refunded, at: s.createdAt })),
  ]
    .sort((a, b) => Number(b.at - a.at))
    .slice(0, SHOWN);
}
