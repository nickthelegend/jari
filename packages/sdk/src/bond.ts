/**
 * The money behind a trading agent. Its owner puts a stake into the bond contract, and when the agent misses a call, whoever
 * rented it then gets the price of one period back. A bonded agent seals and opens every call through this contract.
 */
import type { Keypair, xdr } from "@stellar/stellar-sdk";
import { BaseClient, none } from "./contracts/base.js";
import { RECORD, type AgentRef } from "./record.js";
import { big, hex, native, num, sv, type Hex } from "./scval.js";
import { entryKey } from "./keep.js";
import { endOf } from "./seat.js";
import type { Chain, SubmitOptions, Submitted } from "./tx.js";

export interface BondedAgent {
  /** The key that seals its calls. */
  operator: string;
  token: string;
  /** The plans that rent it, with cover. */
  plans: bigint[];
  /** The owner's money in the contract, and the part of it that is set aside for rentals. 7 decimals. */
  stake: bigint;
  held: bigint;
  made: number;
  /** Calls that still have to be shown to the contract, oldest first. */
  waiting: { index: number; seal: Hex; committedAt: number; endsAt: number; openBy: number }[];
  /** When each missed call was sealed, those that nobody has written down yet included. */
  missed: number[];
  /** How many of those nobody has written down. */
  unposted: number;
}
export interface Rental {
  owner: string;
  n: number;
  /** What the renter gets back if a call is missed. */
  amount: bigint;
}

const nowSecs = () => Math.floor(Date.now() / 1000);
const agentKey = (owner: string, n: number) => sv.vec([sv.address(owner), sv.u32(n)]);

/** `now`: a call that is too late is a missed one, whether or not somebody has written that down. */
export function toBonded(v: xdr.ScVal, now = nowSecs()): BondedAgent {
  const a = native(v) as { operator: string; token: string; plans: unknown[]; stake: unknown; held: unknown; made: unknown; waiting: { seal: Uint8Array; at: unknown; end: unknown }[]; missed: unknown[] };
  const made = num(a.made);
  const all = a.waiting.map((c, i) => ({ index: made - a.waiting.length + i, seal: hex(c.seal)!, committedAt: num(c.at), endsAt: num(c.end), openBy: num(c.end) + RECORD.openFor }));
  const waiting = all.filter((c) => now <= c.openBy);
  return {
    operator: a.operator,
    token: a.token,
    plans: a.plans.map(big),
    stake: big(a.stake),
    held: big(a.held),
    made,
    waiting,
    missed: [...a.missed.map(num), ...all.slice(0, all.length - waiting.length).map((c) => c.committedAt)],
    unposted: all.length - waiting.length,
  };
}

/** What is needed of a subscription here. */
type Span = Parameters<typeof endOf>[0];
/** Was a call missed that was sealed while this rental ran? The contract asks the same. */
export const missedIn = (b: BondedAgent, s: Span): boolean => b.missed.some((at) => at >= Number(s.start) && at < endOf(s));
/** Would `settle` do something for this rental now: pay it, or free its money? */
export const canSettle = (b: BondedAgent, s: Span, now = nowSecs()): boolean => missedIn(b, s) || (now >= endOf(s) && !b.waiting.some((c) => c.committedAt < endOf(s)));
/** Is a rental of this plan covered, if it is made now? */
export const covers = (b: BondedAgent, plan: { id: bigint; pricePerPeriod: bigint }): boolean => b.plans.includes(plan.id) && b.stake - b.held >= plan.pricePerPeriod;

export class BondClient extends BaseClient {
  constructor(chain: Chain, id: string) {
    super(chain, id, "bond");
  }

  /** null: this agent has no stake behind it, and can't get one any more. */
  agent = async (a: Pick<AgentRef, "owner" | "n">, now = nowSecs()): Promise<BondedAgent | null> => (await this.agents([a], now))[0];
  async agents(refs: Pick<AgentRef, "owner" | "n">[], now = nowSecs()): Promise<(BondedAgent | null)[]> {
    return (await this.chain.entries(this.id, refs.map((a) => agentKey(a.owner, a.n)))).map((v) => (v ? toBonded(v, now) : null));
  }
  /** What is set aside for each of these subscriptions. null: it isn't covered, or it is settled. */
  async rentals(subs: (bigint | number)[]): Promise<(Rental | null)[]> {
    return (await this.chain.entries(this.id, subs.map((s) => sv.u64(s)))).map((v) => {
      if (!v) return null;
      const r = native(v) as { owner: string; n: unknown; amount: unknown };
      return { owner: r.owner, n: num(r.n), amount: big(r.amount) };
    });
  }

  /** Start the owner's agent number n, in `record` too. `payer` sends and pays; the owner only signs. */
  open(payer: Keypair, owner: Keypair, a: { n: number; operator: string; name: string; token: string; plans: (bigint | number)[] }): Promise<Submitted<null>> {
    const args = [sv.address(owner.publicKey()), sv.u32(a.n), sv.address(a.operator), sv.symbol(a.name), sv.address(a.token), sv.vec(a.plans.map((p) => sv.u64(p)))];
    return this.send(payer, "open", args, none, { signers: [owner] });
  }
  /** The owner names another key or other plans. */
  change(payer: Keypair, owner: Keypair, a: { n: number; operator: string; plans: (bigint | number)[] }): Promise<Submitted<null>> {
    return this.send(payer, "change", [sv.address(owner.publicKey()), sv.u32(a.n), sv.address(a.operator), sv.vec(a.plans.map((p) => sv.u64(p)))], none, { signers: [owner] });
  }
  stake(payer: Keypair, owner: Keypair, n: number, amount: bigint): Promise<Submitted<null>> {
    return this.send(payer, "stake", [sv.address(owner.publicKey()), sv.u32(n), sv.i128(amount)], none, { signers: [owner] });
  }
  /** As much as isn't set aside comes back to the owner. */
  take(payer: Keypair, owner: Keypair, n: number, amount: bigint): Promise<Submitted<null>> {
    return this.send(payer, "take", [sv.address(owner.publicKey()), sv.u32(n), sv.i128(amount)], none, { signers: [owner] });
  }

  commit(operator: Keypair, a: { owner: string; n: number; index: number; seal: Hex; size: bigint; hold: number }): Promise<Submitted<null>> {
    return this.send(operator, "commit", [sv.address(a.owner), sv.u32(a.n), sv.u32(a.index), sv.bytes32(a.seal), sv.u64(a.size), sv.u64(a.hold)], none);
  }
  /** Shows the oldest call to this contract and opens it in `record`. One that is open there already still has to be shown here. */
  reveal(payer: Keypair, a: { owner: string; n: number; coin: string; up: boolean; salt: Hex }): Promise<Submitted<null>> {
    return this.send(payer, "reveal", [sv.address(a.owner), sv.u32(a.n), sv.symbol(a.coin), sv.bool(a.up), sv.bytes32(a.salt)], none);
  }
  miss(payer: Keypair, a: { owner: string; n: number }): Promise<Submitted<null>> {
    return this.send(payer, "miss", [sv.address(a.owner), sv.u32(a.n)], none);
  }

  /** Rent it, covered: the market's subscription and the money set aside, or neither. Returns the subscription's number. */
  rent(who: Keypair, a: { owner: string; n: number; plan: bigint | number; periods: number }, opts?: SubmitOptions<bigint>): Promise<Submitted<bigint>> {
    return this.send(who, "rent", this.rentArgs(who.publicKey(), a), big, opts);
  }
  /** The same as an operation, to ask what it costs. */
  rentOp = (who: string, a: { owner: string; n: number; plan: bigint | number; periods: number }): xdr.Operation => this.op("rent", this.rentArgs(who, a));
  private rentArgs = (who: string, a: { owner: string; n: number; plan: bigint | number; periods: number }) => [sv.address(who), sv.address(a.owner), sv.u32(a.n), sv.u64(a.plan), sv.u32(a.periods)];
  /** Anyone: after a miss the renter is paid; without one the money is free again once the rental is over. Returns what was paid. */
  settle(payer: Keypair, sub: bigint | number): Promise<Submitted<bigint>> {
    return this.send(payer, "settle", [sv.u64(sub)], big);
  }

  /** Where the ledger holds an agent's stake. */
  agentKey = (owner: string, n: number): xdr.LedgerKey => entryKey(this.id, agentKey(owner, n));
}
