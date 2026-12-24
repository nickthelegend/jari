/**
 * Two to four people pay for one subscription together (packages/contracts/split). Each keeps their own wallet and gets
 * their own access; nobody shares a password. The split contract is the market's subscriber, so the subscription itself
 * is read, claimed and cancelled as any other.
 *
 * An entry whose storage time ran out is put away by the network, not deleted. It can still be read, and the next call
 * that needs it wakes it up in the same transaction and pays for that, so `take` works however long nobody came.
 */
import { xdr, type Keypair } from "@stellar/stellar-sdk";
import { BaseClient, none } from "./contracts/base.js";
import { entryKey } from "./keep.js";
import { big, native, num, opt, sv } from "./scval.js";
import { endOf, periodAt } from "./seat.js";
import { patient, type Chain, type SubmitOptions, type Submitted } from "./tx.js";
import type { Sub } from "./types.js";

export const SPLIT = {
  minSeats: 2,
  maxSeats: 4,
  /** A split waits at most this long for people. */
  maxWait: 30 * 86_400,
} as const;

/** waiting: seats are free. late: the deadline passed and nobody can join. running: subscribed. cancelled: shares to take. */
export type SplitState = "waiting" | "late" | "running" | "cancelled";
export interface SplitMember {
  address: string;
  /** What they ask for their seat, or null when it isn't for sale. */
  asks: bigint | null;
  /** Wants to cancel (while it runs). */
  wantsOut: boolean;
  /** Has taken their share of what came back (once it is cancelled). */
  paidBack: boolean;
}
export interface Split {
  id: bigint;
  plan: bigint;
  periods: number;
  seats: number;
  /** Nobody joins after this time, in seconds. */
  until: number;
  /** What each member pays. */
  part: bigint;
  members: SplitMember[];
  state: SplitState;
  /** The market's subscription, once every seat is paid for. */
  sub: bigint | null;
  /** Each member's share of what came back, once it is cancelled. */
  share: bigint | null;
  /** How many have to want it before it is cancelled. */
  votesNeeded: number;
}

export function toSplit(id: bigint, v: xdr.ScVal, now: number): Split {
  const o = native(v) as Record<string, any>;
  const sub = opt(o.sub, big);
  const share = opt(o.back, big);
  const [seats, marks, until] = [num(o.seats), num(o.marks), Number(big(o.until))];
  const state: SplitState = share !== null ? "cancelled" : sub !== null ? "running" : now > until ? "late" : "waiting";
  return {
    id, plan: big(o.plan), periods: num(o.periods), seats, until, part: big(o.part), state, sub, share,
    votesNeeded: Math.floor(seats / 2) + 1,
    members: (o.members as unknown[]).map((a, i) => {
      const marked = ((marks >> i) & 1) === 1;
      return { address: String(a), asks: big(o.asks[i]) || null, wantsOut: state === "running" && marked, paidBack: state === "cancelled" && marked };
    }),
  };
}

/** What each member of a split pays: the whole price in equal parts, rounded up to the token's last decimal. */
export const partOf = (pricePerPeriod: bigint, periods: number, seats: number) => (pricePerPeriod * BigInt(periods) + BigInt(seats) - 1n) / BigInt(seats);
/** How many of a plan's answers each member may use in a period. A trading agent's calls are not divided: every member sees all of them. */
export const answersEach = (callsPerPeriod: number, seats: number) => Math.floor(callsPerPeriod / seats);

/** What a seat in a running split still holds. Show it before anyone pays for one: a seat can be sold until the very end. */
export interface SeatHolds {
  /** The subscription still runs. false: nothing is left, whatever the seat costs. */
  running: boolean;
  /** When its last period ends, in seconds. */
  endsAt: number;
  /** Seconds left in the period that runs now. */
  secsLeftNow: number;
  /** Whole periods after that one. */
  periodsLeft: number;
  /** What the seat would get back if the split were cancelled now: its part of the periods that haven't begun. */
  ifCancelled: bigint;
}
/** `sub` is the market's subscription behind the split. null when the split doesn't run (yet, or any more). */
export function seatHolds(s: Split, sub: Sub, now = nowSecs()): SeatHolds | null {
  if (s.state !== "running" || sub.id !== s.sub) return null;
  const endsAt = endOf(sub);
  // this computer's clock may be a little behind the ledger that started it
  const at = periodAt(sub, Math.max(now, Number(sub.start)));
  if (at === null) return { running: false, endsAt, secsLeftNow: 0, periodsLeft: 0, ifCancelled: 0n };
  const periodsLeft = sub.periods - at - 1;
  return {
    running: true, endsAt, periodsLeft,
    secsLeftNow: Number(sub.start) + Number(sub.periodSecs) * (at + 1) - now,
    ifCancelled: (BigInt(periodsLeft) * sub.pricePerPeriod) / BigInt(s.seats),
  };
}

/** A place anybody can take now: a free one in a split that waits, or a member's that is for sale. */
export interface FreePlace {
  split: Split;
  price: bigint;
  /** Who sells it. null: it was never taken. */
  seller: string | null;
}
/** Every place `who` could take, newest split first. A seat that is for sale may hold nothing any more: ask `seatHolds`. */
export const freePlaces = (all: Split[], who?: string): FreePlace[] =>
  all
    .filter((s) => !s.members.some((m) => m.address === who))
    .flatMap((split): FreePlace[] =>
      split.state === "waiting" ? [{ split, price: split.part, seller: null }]
      : split.state === "running" ? split.members.flatMap((m) => (m.asks === null ? [] : [{ split, price: m.asks, seller: m.address }]))
      : [],
    )
    .sort((a, b) => Number(b.split.id - a.split.id));

const nowSecs = () => Math.floor(Date.now() / 1000);

export class SplitClient extends BaseClient {
  constructor(chain: Chain, id: string) {
    super(chain, id, "split");
  }

  // ---------------------------------------------------------------- reading

  /** null: there is none with this number, or its last member left. */
  split = async (id: bigint | number, now = nowSecs()): Promise<Split | null> => (await this.splits([id], now))[0];
  async splits(ids: (bigint | number)[], now = nowSecs()): Promise<(Split | null)[]> {
    const got = await this.chain.entries(this.id, ids.map((i) => sv.u64(i)));
    return got.map((v, i) => (v ? toSplit(BigInt(ids[i]), v, now) : null));
  }
  /** How many were ever started. */
  async count(): Promise<number> {
    return num((await this.stored("next")) ?? 0);
  }
  /** Everything there is, oldest first. The ones everybody left are gone. */
  async all(now = nowSecs()): Promise<Split[]> {
    return (await this.splits(Array.from({ length: await this.count() }, (_, i) => i), now)).filter((s) => s !== null);
  }
  /** The ones `who` has a seat in. */
  mine = async (who: string, now = nowSecs()): Promise<Split[]> => (await this.all(now)).filter((s) => s.members.some((m) => m.address === who));
  /** The most people the plan's provider lets it be split by. 0: not at all. */
  async allowed(plan: bigint | number): Promise<number> {
    const [v] = await this.chain.entries(this.id, [sv.vec([sv.symbol("allow"), sv.u64(plan)])]);
    return v ? num(native(v)) : 0;
  }

  private async stored(name: string): Promise<unknown> {
    const [e] = (await patient(() => this.chain.server.getLedgerEntries(entryKey(this.id, xdr.ScVal.scvLedgerKeyContractInstance())))).entries;
    if (e?.val.type !== "contractData" || e.val.contractData.val.type !== "scvContractInstance") throw new Error("the split contract isn't on the ledger");
    const got = e.val.contractData.val.instance.storage?.find((x: xdr.ScMapEntry) => native(x.key) === name);
    return got ? native(got.val) : undefined;
  }

  // ---------------------------------------------------------------- writing

  /** The plan's provider lets it be split by up to `seats` people. 0 stops new splits. */
  allow(provider: Keypair, plan: bigint | number, seats: number, opts?: SubmitOptions<null>): Promise<Submitted<null>> {
    return this.send(provider, "allow", [sv.u64(plan), sv.u32(seats)], none, opts);
  }
  /** Start one and pay the first part. Returns its number. `until` is in seconds, at most 30 days ahead. */
  start(who: Keypair, a: { plan: bigint | number; periods: number; seats: number; until: number }, opts?: SubmitOptions<bigint>): Promise<Submitted<bigint>> {
    return this.send(who, "start", [sv.address(who.publicKey()), sv.u64(a.plan), sv.u32(a.periods), sv.u32(a.seats), sv.u64(a.until)], big, opts);
  }
  /** Take a seat and pay a part. The last one starts the subscription. */
  join(who: Keypair, id: bigint | number, opts?: SubmitOptions<null>): Promise<Submitted<null>> {
    return this.send(who, "join", [sv.address(who.publicKey()), sv.u64(id)], none, opts);
  }
  /** Before it is full, and after the deadline: leave with the whole part. After it is cancelled: take the share of what came back. Returns the amount. */
  take(who: Keypair, id: bigint | number, opts?: SubmitOptions<bigint>): Promise<Submitted<bigint>> {
    return this.send(who, "take", [sv.address(who.publicKey()), sv.u64(id)], big, opts);
  }
  /** Say that you want to cancel, or no longer. Returns true when this was the vote that cancelled it. */
  vote(who: Keypair, id: bigint | number, cancel = true, opts?: SubmitOptions<boolean>): Promise<Submitted<boolean>> {
    return this.send(who, "vote", [sv.address(who.publicKey()), sv.u64(id), sv.bool(cancel)], Boolean, opts);
  }
  /** Put your seat up for sale, or take it off with 0. */
  ask(who: Keypair, id: bigint | number, price: bigint, opts?: SubmitOptions<null>): Promise<Submitted<null>> {
    return this.send(who, "ask", [sv.address(who.publicKey()), sv.u64(id), sv.i128(price)], none, opts);
  }
  /** Buy a member's seat at the price they ask. The money goes to them. The contract sells a seat that holds nothing any more, so show `seatHolds` first. */
  buy(who: Keypair, id: bigint | number, from: string, price: bigint, opts?: SubmitOptions<null>): Promise<Submitted<null>> {
    return this.send(who, "buy", [sv.address(who.publicKey()), sv.u64(id), sv.address(from), sv.i128(price)], none, opts);
  }
}
