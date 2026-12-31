/**
 * "No gain, no rent": which agents offer it, this visitor's rentals of that kind, and how the finished ones ended. All of it is read from
 * the chain. Who gets the rent is worked out here only to say it; the contract does its own sum.
 */
import { useEffect, useSyncExternalStore } from "react";
import { JariError, inRental, nextCall, standing, startOf, type AgentRef, type GainAgent, type GainEnd, type GainRental, type Offer, type Standing, type Trades } from "@jari/sdk";
import { P } from "./chain";
import type { AgentRow } from "./nodes";
import { pageOf } from "./paymentPage";
import { buy } from "./purchase";
import { gainRuns } from "./recorded";
import { hasPaid, nowSecs, paying, readyWallet, refreshWallet, stillOnline, wallet, type Step } from "./seat";

type Ref = Pick<AgentRef, "owner" | "n">;
/** One of this visitor's rentals. `now`: what the calls that count have made so far, while the rent still waits in the contract. */
export interface Mine {
  rental: GainRental;
  now: Standing | null;
  /** When the last of its calls that has no result yet ends. */
  waits: number | null;
}
interface State {
  agents: Record<string, GainAgent | null>;
  mine: Mine[];
  ended: Record<string, GainEnd[]>;
}
let state: State = { agents: {}, mine: [], ended: {} };
const watchers = new Set<() => void>();
const set = (p: Partial<State>) => {
  state = { ...state, ...p };
  watchers.forEach((w) => w());
};
const useStore = () => useSyncExternalStore((w) => (watchers.add(w), () => watchers.delete(w)), () => state);
const keyOf = (r: Ref) => `${r.owner}/${r.n}`;
const same = (a: Ref, b: Ref) => keyOf(a) === keyOf(b);
const every = (ms: number, job: () => unknown) => {
  const t = setInterval(() => document.visibilityState === "visible" && void job(), ms);
  return () => clearInterval(t);
};

// ---------------------------------------------------------------- who offers it
const wanted = new Map<string, Ref>();
/** A ledger that doesn't answer is asked again and again, for up to a minute. Nobody should wait that long in front of an empty box. */
const PATIENCE = 8_000;
let reading: Promise<void> | null = null;
/** All that are on the page, in one question. */
const readAgents = (): Promise<void> => {
  const refs = [...wanted.values()];
  const keep = (of: (i: number) => GainAgent | null) => set({ agents: { ...state.agents, ...Object.fromEntries(refs.map((r, i) => [keyOf(r), of(i)])) } });
  return (reading ??= P.gain!.agents(refs)
    // not read: then it can still be rented the other way
    .then((got) => keep((i) => got[i]), () => keep((i) => state.agents[keyOf(refs[i])] ?? null))
    .finally(() => (reading = null)));
};
/** undefined: not read yet. null: it isn't offered this way. */
export function useGain(ref: Ref | null | undefined): GainAgent | null | undefined {
  const { agents } = useStore();
  const key = ref ? keyOf(ref) : "";
  useEffect(() => {
    if (!ref || !P.gain) return;
    wanted.set(key, ref);
    // the tiles of one page ask in the same moment; one that comes while an older question is under way asks right after it
    const first = setTimeout(() => void readAgents().then(() => void (state.agents[key] === undefined && readAgents())), 50);
    // until then it can be rented the other way
    const late = setTimeout(() => state.agents[key] === undefined && set({ agents: { ...state.agents, [key]: null } }), PATIENCE);
    const stop = every(15_000, readAgents);
    return () => (clearTimeout(first), clearTimeout(late), stop());
  }, [key]);
  return P.gain ? (ref ? agents[key] : undefined) : null;
}
/** The offer for just this long. One that is shorter than the time between two calls could hold none of them, so it isn't shown, whoever makes it. */
export const offerFor = (g: GainAgent | null | undefined, trades: Pick<Trades, "every"> | undefined, secs: number, now: number): Offer | null =>
  (g?.made && trades && now > g.blind && secs >= trades.every && g.offers.find((o) => o.secs === secs)) || null;
/** Can it be rented this way at all? */
export const offersIt = (g: GainAgent | null | undefined, trades: Pick<Trades, "every"> | undefined) => Boolean(trades && g?.offers.some((o) => o.secs >= trades.every));

/** The next call that would start in this rental, or null if it is over before that. */
export const nextIn = (r: Pick<GainRental, "startsAt" | "endsAt">, trades: Pick<Trades, "every" | "from">, now: number) => {
  const at = nextCall(trades, now);
  return inRental(r, { startsAt: startOf(at) }) ? at : null;
};

// ---------------------------------------------------------------- this visitor's own
let turn = 0;
/** Always a new question. Its answer comes back too: the page itself may already have a newer one. */
export async function refreshGains(): Promise<Mine[]> {
  if (!P.gain) return [];
  const my = ++turn;
  const rentals = await P.gain.mine(wallet().publicKey());
  // Never hide a still-running rental behind eight newer ones.
  const all = rentals.filter((r, i) => i >= rentals.length - 8 || r.endsAt > nowSecs());
  const mine = await Promise.all(
    all.map(async (rental): Promise<Mine> => {
      if (rental.earned !== null) return { rental, now: null, waits: null };
      const a = await P.gain!.agent(rental);
      if (!a) return { rental, now: null, waits: null };
      const calls = await P.gain!.calls(rental, Math.max(0, Math.min(a.done, rental.from - 1)), a.made);
      const open = calls.filter((c) => c.place >= a.done && c.startsAt < rental.endsAt);
      return { rental, now: standing(rental, a, calls), waits: open.length ? Math.max(...open.map((c) => c.endsAt)) : null };
    }),
  );
  // one that was asked before a payment and answers after it mustn't bring the old state back
  if (my === turn) set({ mine });
  return mine;
}
let looking: Promise<unknown> | null = null;
/** For everything that only looks: the tiles of one page and the clock share the question that is under way, or was answered just now. */
const look = () => (looking ??= refreshGains().catch(() => {}).finally(() => setTimeout(() => (looking = null), 3000)));
/** Newest first. `ref`: only those of one agent. */
export function useGains(ref?: Ref | null): Mine[] {
  const { mine } = useStore();
  const open = mine.some((m) => m.rental.earned === null);
  useEffect(() => void look(), []);
  useEffect(() => (open ? every(15_000, look) : undefined), [open]);
  return mine.filter((m) => !ref || same(m.rental, ref)).reverse();
}
export const runs = (m: Mine, now = nowSecs()) => now < m.rental.endsAt;
/** Its calls can still be read by this visitor: the last one may run on after the rental. */
export const reads = (m: Mine, now = nowSecs()) => m.rental.earned === null && (runs(m, now) || m.now?.is === "running");

const SAYS: Record<string, string> = {
  NotOffered: "Its owner has just changed this offer. Nothing was paid.",
  NotReady: "It can't be rented this way for some minutes. Nothing was paid.",
};
export async function rentWithOffer(r: AgentRow, ref: Ref, offer: Offer, step: (s: Step) => void): Promise<void> {
  await buy(`gain/${keyOf(ref)}/${offer.secs}`, {
    terms: () => offer,
    ready: async () => {
      await readyWallet(offer.price, step);
      await stillOnline(r);
      // it is theirs already: an earlier press went through, and this page hadn't heard
      if ((await refreshGains()).some((m) => same(m.rental, ref) && runs(m))) return { hash: "" };
    },
    pay: async (terms) => {
      step({ id: "seat", note: "Renting it" });
      return paying(step, (P) => P.gain!.rent(wallet(), { owner: ref.owner, n: ref.n, offer: terms }), "gain").catch((e) => {
        throw e instanceof JariError && SAYS[e.detail.name ?? ""] ? new Error(SAYS[e.detail.name!]) : e;
      });
    },
    show: (tx: { hash: string }) => step({ id: "seat", note: "You rent it", ok: true, ...(tx.hash && { hash: tx.hash }) }),
  });
  hasPaid();
  // it is paid: a server that is silent now mustn't make this look like a payment that failed
  await refreshGains().then(() => pageOf(step)?.shown(), () => {});
  void refreshWallet();
}
/** The owner's program sends the rent back by itself. This is for when that is off, or slow. */
export async function takeRentBack({ rental, now }: Mine, step: (s: Step) => void): Promise<void> {
  await buy(`gain/back/${rental.k}`, {
    ready: async () => {
      if ((await P.gain!.rental(rental))?.earned !== null) return { hash: "" };
    },
    pay: async () => {
      step({ id: "back", note: "Getting it back" });
      return paying(step, (P) => P.gain!.settle(wallet(), rental, now!.next));
    },
    show: (tx: { hash: string }) => step({ id: "back", note: "It's back", ok: true, ...(tx.hash && { hash: tx.hash }) }),
  });
  await Promise.all([refreshGains(), readEnded(rental)]).catch(() => {});
  void refreshWallet();
}

// ---------------------------------------------------------------- how they ended
/** The public server forgets after a week. Those of our own test came with the page (`pnpm record:gain`). */
async function readEnded(ref: Ref) {
  const got = await P.gain!.ended(ref);
  set({ ended: { ...state.ended, [keyOf(ref)]: got } });
}
export function useEnded(ref: Ref | null): GainEnd[] {
  const { ended } = useStore();
  const key = ref ? keyOf(ref) : "";
  useEffect(() => {
    if (!ref || !P.gain) return;
    const look = () => readEnded(ref).catch(() => {});
    void look();
    return every(60_000, look);
  }, [key]);
  const live = ended[key] ?? [];
  const saved = ref ? gainRuns.filter((r) => same(r, ref)).flatMap((r) => r.ended) : [];
  return [...live, ...saved.filter((s) => !live.some((l) => l.who === s.who && l.k === s.k))].sort((a, b) => b.at - a.at);
}
