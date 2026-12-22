/**
 * Friends who pay for one subscription together. The split contract is the subscriber; everyone keeps their own wallet and
 * gets their own access. Nothing here is remembered by this page: it is all read from the chain.
 */
import { useEffect, useState } from "react";
import { SPLIT, partOf, seatHolds, sv, toUnits, type Plan, type SeatHolds, type Split, type Sub } from "@jari/sdk";
import { ASKING, loadPlans, nowSecs, paying, readyWallet, refreshSubs, refreshWallet, stillOnline, wallet, type Step } from "./seat";
import { P, errText, forget, useChain } from "./chain";
import type { AgentRow } from "./nodes";

/** How long friends have to come in. Then everyone gets their part back. */
export const WAIT = 2 * 86_400;
export const PART: Record<number, string> = { 2: "half", 3: "a third", 4: "a quarter" };
export const splitPath = (id: bigint | string) => `/split/${id}`;
export const iAmIn = (s: Split) => s.members.find((m) => m.address === wallet().publicKey()) ?? null;

/**
 * The most people this plan may be shared by; 0 while it isn't known, and for a plan nobody may share. An owner says yes
 * some seconds after the plan is on sale, so a no is asked again.
 */
export function useAllowed(plan: string | undefined): number {
  const { data, retry } = useChain(P.split && plan ? `split:allowed:${plan}` : null, () => P.split!.allowed(BigInt(plan!)));
  const no = Boolean(plan) && !data;
  useEffect(() => {
    if (!no) return;
    const t = setInterval(() => document.visibilityState === "visible" && retry(), 10_000);
    return () => clearInterval(t);
  }, [no, plan, retry]);
  return data ?? 0;
}
export const useMySplits = () => useChain("split:mine", () => (P.split ? P.split.mine(wallet().publicKey()) : Promise.resolve([])));

export const startOp = (plan: bigint, periods: number, seats: number) => P.split!.op("start", [sv.address(ASKING), sv.u64(plan), sv.u32(periods), sv.u32(seats), sv.u64(nowSecs() + WAIT)]);
export const joinOp = (id: bigint) => P.split!.op("join", [sv.address(ASKING), sv.u64(id)]);
export async function startSplit(r: AgentRow, plan: Plan, periods: number, seats: number, step: (s: Step) => void): Promise<bigint> {
  await readyWallet(partOf(plan.pricePerPeriod, periods, seats), step);
  await stillOnline(r);
  step({ id: "split", note: "Paying your part" });
  const tx = await paying(step, () => P.split!.start(wallet(), { plan: plan.id, periods, seats, until: nowSecs() + WAIT }));
  step({ id: "split", note: "Your part is paid", ok: true, hash: tx.hash });
  after();
  return tx.returnValue;
}
export async function joinSplit(s: Split, step: (s: Step) => void) {
  await readyWallet(s.part, step);
  step({ id: "split", note: "Paying your part" });
  const tx = await paying(step, () => P.split!.join(wallet(), s.id));
  step({ id: "split", note: "You're in", ok: true, hash: tx.hash });
  after();
}
/** One transaction on a split this wallet is in, or buys into. */
export async function onSplit(note: string, did: string, step: (s: Step) => void, job: (c: NonNullable<typeof P.split>) => Promise<{ hash: string }>, need = 0n): Promise<string> {
  if (need) await readyWallet(need, step);
  step({ id: "split", note });
  const tx = await paying(step, () => job(P.split!));
  step({ id: "split", note: did, ok: true, hash: tx.hash });
  after();
  return tx.hash;
}
export const price = (text: string): bigint | null => (/^\d{1,6}(\.\d{1,7})?$/.test(text.trim()) ? toUnits(text.trim()) : null);
function after() {
  forget("split:mine");
  void refreshSubs().catch(() => {});
  void refreshWallet();
}

export interface Shared {
  split: Split;
  sub: Sub | null;
  holds: SeatHolds | null;
}
/** One split, looked at every few seconds: friends come in from other computers. undefined: still reading. null: there is none. */
export function useSplit(id: string): { data: Shared | null | undefined; error: string | null; again: () => void } {
  const [data, set] = useState<Shared | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [n, again] = useState(0);
  useEffect(() => {
    if (!/^\d{1,18}$/.test(id) || !P.split) return set(null);
    let live = true;
    const read = async () => {
      try {
        const split = await P.split!.split(BigInt(id));
        const sub = split?.sub != null ? await P.market.sub(split.sub) : null;
        if (split) await loadPlans([String(split.plan)]);
        if (!live) return;
        set(split && { split, sub, holds: sub && seatHolds(split, sub) });
        setError(null);
      } catch (e) {
        if (live) setError(errText(e));
      }
    };
    void read();
    const t = setInterval(() => document.visibilityState === "visible" && void read(), 6000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [id, n]);
  return { data, error, again: () => again((x) => x + 1) };
}
export const SEATS = Array.from({ length: SPLIT.maxSeats - SPLIT.minSeats + 1 }, (_, i) => String(i + SPLIT.minSeats));
