/**
 * Friends who pay for one subscription together. The split contract is the subscriber; everyone keeps their own wallet and
 * gets their own access. Nothing here is remembered by this page: it is all read from the chain.
 */
import { useEffect, useState } from "react";
import { SPLIT, partOf, seatHolds, sv, toUnits, type Plan, type SeatHolds, type Split, type Sub } from "@jari/sdk";
import { ASKING, loadPlans, nowSecs, paying, readyWallet, refreshSubs, refreshWallet, stillOnline, wallet, type Step } from "./seat";
import { P, errText, forget, useChain } from "./chain";
import { buy } from "./purchase";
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
  const tx = await buy(`split/start/${plan.id}/${periods}/${seats}`, {
    terms: () => nowSecs() + WAIT,
    ready: async () => {
      await readyWallet(partOf(plan.pricePerPeriod, periods, seats), step);
      await stillOnline(r);
    },
    pay: async (until) => {
      step({ id: "split", note: "Paying your part" });
      return paying(step, () => P.split!.start(wallet(), { plan: plan.id, periods, seats, until }));
    },
    show: ({ hash }) => step({ id: "split", note: "Your part is paid", ok: true, hash }),
  });
  after();
  return tx.returnValue;
}
/** Nobody pays into a seat whose agent is away. `r` is null when its owner's server doesn't answer. */
const here = (r: AgentRow | null) => (r ? stillOnline(r) : Promise.reject(new Error("Its computer is off. Nothing was paid.")));
export const joinSplit = (s: Split, r: AgentRow | null, step: (s: Step) => void) =>
  onSplit(`${s.id}/join`, "Paying your part", "You're in", step, (c) => c.join(wallet(), s.id), async () => {
    await readyWallet(s.part, step);
    await here(r);
  });
export const buyPlace = (s: Split, seller: string, asks: bigint, r: AgentRow | null, step: (s: Step) => void) =>
  onSplit(`${s.id}/buy/${seller}/${asks}`, "Buying the place", "It's yours", step, (c) => c.buy(wallet(), s.id, seller, asks), async () => {
    await readyWallet(asks, step);
    await here(r);
  });
/** One transaction on a split. `what` names the split and what is done to it. Without `ready` it works whether or not the agent is online. */
export async function onSplit(what: string, note: string, did: string, step: (s: Step) => void, job: (c: NonNullable<typeof P.split>) => Promise<{ hash: string }>, ready?: () => Promise<void>): Promise<string> {
  const tx = await buy(`split/${what}`, {
    ready,
    pay: async () => {
      step({ id: "split", note });
      return paying(step, () => job(P.split!));
    },
    show: ({ hash }) => step({ id: "split", note: did, ok: true, hash }),
  });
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
