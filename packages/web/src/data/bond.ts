/** The money behind an agent: how much there is, whether a rental would be covered by it, and what a missed call owes this visitor. */
import { useEffect, useSyncExternalStore } from "react";
import { covers, missedIn, type AgentRef, type BondedAgent, type Plan, type Sub } from "@jari/sdk";
import { P } from "./chain";
import type { AgentRow } from "./nodes";
import { buy } from "./purchase";
import { paying, refreshWallet, useSeat, wallet, type Step } from "./seat";
import type { Trader } from "./traders";

let stakes: Record<string, BondedAgent | null> = {};
const watchers = new Set<() => void>();
const keyOf = (r: Pick<AgentRef, "owner" | "n">) => `${r.owner}/${r.n}`;
const wanted = new Map<string, Pick<AgentRef, "owner" | "n">>();
let reading: Promise<void> | null = null;
/** All that are on the page, in one question. */
export function readStakes(): Promise<void> {
  if (!P.bond || !wanted.size) return Promise.resolve();
  const refs = [...wanted.values()];
  return (reading ??= P.bond
    .agents(refs)
    .then((got) => {
      stakes = { ...stakes, ...Object.fromEntries(refs.map((r, i) => [keyOf(r), got[i]])) };
      watchers.forEach((w) => w());
    })
    .catch(() => {}) // what was read before stays
    .finally(() => (reading = null)));
}
/** undefined: not read yet. null: nobody has put money behind this agent. */
export function useStake(ref: Pick<AgentRef, "owner" | "n"> | null | undefined): BondedAgent | null | undefined {
  const all = useSyncExternalStore((w) => (watchers.add(w), () => watchers.delete(w)), () => stakes);
  const key = ref ? keyOf(ref) : "";
  useEffect(() => {
    if (!ref || !P.bond) return;
    wanted.set(key, ref);
    // the tiles of one page ask in the same moment
    const first = setTimeout(() => void readStakes(), 50);
    const t = setInterval(() => document.visibilityState === "visible" && void readStakes(), 15_000);
    return () => (clearTimeout(first), clearInterval(t));
  }, [key]);
  return P.bond ? (ref ? all[key] : undefined) : null;
}
export const recordRef = (r: AgentRow) => r.card.trades?.record ?? null;
/** The contract's agent to rent through, when that covers the plan now. */
export const coverOf = (r: AgentRow, stake: BondedAgent | null | undefined, plan: Plan | undefined) => (stake && plan && covers(stake, plan) ? recordRef(r) : null);

/** Rentals of this wallet in which a call was missed, and whose money still lies there. */
export function useOwed(t: Trader, stake: BondedAgent | null | undefined): { sub: Sub; amount: bigint }[] {
  const seat = useSeat();
  const me = (seat.all ?? []).length ? wallet().publicKey() : "";
  const subs = stake ? (seat.all ?? []).filter((s) => s.subscriber === me && s.provider === t.ref.owner && missedIn(stake, s)) : [];
  const ids = subs.map((s) => s.id).join();
  const got = useSyncExternalStore((w) => (watchers.add(w), () => watchers.delete(w)), () => owed);
  useEffect(() => void (ids && readOwed(ids.split(","))), [ids]);
  return subs.flatMap((sub) => {
    const r = got[String(sub.id)];
    return r && r.owner === t.ref.owner && r.n === t.ref.n ? [{ sub, amount: r.amount }] : [];
  });
}
let owed: Record<string, { owner: string; n: number; amount: bigint } | null> = {};
async function readOwed(ids: string[]) {
  const got = await P.bond!.rentals(ids.map(BigInt)).catch(() => null);
  if (!got) return;
  owed = { ...owed, ...Object.fromEntries(ids.map((id, i) => [id, got[i]])) };
  watchers.forEach((w) => w());
}
/** The owner's program sends it by itself. This is for when that is off. */
export async function takeBack(sub: Sub, step: (s: Step) => void): Promise<string> {
  const tx = await buy(`bond/${sub.id}`, {
    pay: async () => {
      step({ id: "back", note: "Getting it back" });
      return paying(step, (P) => P.bond!.settle(wallet(), sub.id));
    },
    show: ({ hash }) => step({ id: "back", note: "It's back", ok: true, hash }),
  });
  await readOwed([String(sub.id)]);
  void refreshWallet();
  void readStakes();
  return tx.hash;
}
