/**
 * "No gain, no rent": the rent waits in a contract (packages/contracts/gain) and goes back when the agent's calls made no
 * money in that time. The agent seals through this contract, so that it knows them all, and shows each call there once it ends.
 */
import type { Keypair, xdr } from "@stellar/stellar-sdk";
import { BaseClient, none } from "./contracts/base.js";
import { entryKey } from "./keep.js";
import { RECORD, eventsOf, type AgentRef } from "./record.js";
import { big, hex, native, num, sv, type Hex } from "./scval.js";
import { type Chain, type SubmitOptions, type Submitted } from "./tx.js";

/** The contract's rules, the same numbers as in its code. */
export const GAIN = {
  /** After a rental, the time there is for a call that proves there was none past the contract. */
  proof: 86_400,
  maxOffers: 4,
  maxSecs: 31 * 86_400,
  /** 500 of the 10,000 an agent starts with. */
  minFloor: 5_000_000_000n,
} as const;

export interface Offer {
  secs: number;
  price: bigint;
  /** What the sizes of the calls have to add up to, or the rent goes back. */
  floor: bigint;
}
export interface GainAgent {
  bonded: boolean;
  offers: Offer[];
  /** The number the record gives its next call, if none goes past the contract. */
  next: number;
  /** Calls that came through the contract, and how many of them have a result there. */
  made: number;
  done: number;
  /** A call that didn't come through may have started up to this time. It can be rented after it. */
  blind: number;
}
/** A call as the contract keeps it. `place`: they are counted 0, 1, 2... there, whatever their numbers in the record. */
export interface GainCall {
  place: number;
  index: number;
  seal: Hex;
  size: bigint;
  startsAt: number;
  endsAt: number;
  /** The last moment to show it. After that it lost its whole size. */
  openBy: number;
  blind: number;
  /** All results up to this one, and all sizes. Only right once it has a result: its place is under the agent's `done`. */
  gain: bigint;
  sizes: bigint;
}
/** Who pays, and which of their own rentals it is: 0, 1, 2... */
export interface RentalId {
  who: string;
  k: number;
}
/** An agent's rentals, as far as somebody has followed them. The public server tells of the last week or so. */
export interface RentalsSeen {
  /** Up to this ledger. */
  ledger: number;
  ids: RentalId[];
}
export interface GainRental extends RentalId {
  owner: string;
  n: number;
  offer: Offer;
  startsAt: number;
  endsAt: number;
  /** The place of the first call that can count. */
  from: number;
  /** null until it is settled. true: the owner got the rent. */
  earned: boolean | null;
}

/** A rental that is over: who got the rent, and what the calls that counted made and were worth together. */
export interface GainEnd extends RentalId {
  earned: boolean;
  price: bigint;
  gain: bigint;
  size: bigint;
  tx: string;
  at: number;
}
/** If the agent makes no money, the rent can be taken back by this moment at the latest: its last call may run for 12 hours, and has 3 to be opened. */
export const backBy = (endsAt: number) => endsAt + RECORD.maxHold + RECORD.openFor;

/** Is this call the renter's? One that started before they paid isn't, though it still runs: it doesn't count, and they don't see it. */
export const inRental = (r: Pick<GainRental, "startsAt" | "endsAt">, c: { startsAt: number }) => c.startsAt >= r.startsAt && c.startsAt < r.endsAt;

const nowSecs = () => Math.floor(Date.now() / 1000);
const tag = (name: string, ...rest: xdr.ScVal[]) => sv.vec([sv.symbol(name), ...rest]);
const agentKey = (a: Pick<AgentRef, "owner" | "n">) => tag("Agent", sv.address(a.owner), sv.u32(a.n));
const offerArg = (o: Offer) => sv.struct({ secs: sv.u64(o.secs), price: sv.i128(o.price), floor: sv.u64(o.floor) });
const toOffer = (o: { secs: unknown; price: unknown; floor: unknown }): Offer => ({ secs: num(o.secs), price: big(o.price), floor: big(o.floor) });

export function toGainAgent(v: xdr.ScVal): GainAgent {
  const a = native(v);
  return { bonded: a.bonded, offers: a.offers.map(toOffer), next: num(a.next), made: num(a.made), done: num(a.done), blind: num(a.blind) };
}
export function toGainCall(place: number, v: xdr.ScVal): GainCall {
  const c = native(v);
  return {
    place, index: num(c.index), seal: hex(c.seal)!, size: big(c.size), startsAt: num(c.start), endsAt: num(c.end), openBy: num(c.end) + RECORD.openFor,
    blind: num(c.blind), gain: big(c.sum.gain), sizes: big(c.sum.size),
  };
}
export function toGainRental({ who, k }: RentalId, v: xdr.ScVal): GainRental {
  const r = native(v);
  return { who, k, owner: r.owner, n: num(r.n), offer: toOffer(r.offer), startsAt: num(r.start), endsAt: num(r.end), from: num(r.from), earned: r.earned ?? null };
}

/** The sum of the calls that count so far, and what `settle` would do with the rental now. */
export interface Standing {
  /**
   * running: it isn't over, or one of its calls still waits. unproven: it made money, and a later call has to show that none
   * went past the contract. earned: the owner gets the rent. back: the renter does.
   */
  is: "running" | "unproven" | "earned" | "back";
  gain: bigint;
  size: bigint;
  /** The place of the first call that starts at or after its end: what `settle` has to be told. */
  next: number;
}
/** The contract's own rules, for a page or a program that wants to know before it asks. `calls`: those from the place before `r.from` on. */
export function standing(r: GainRental, a: GainAgent, calls: GainCall[], now = nowSecs()): Standing {
  const mine = calls.filter((c) => c.place >= r.from);
  const after = mine.find((c) => c.startsAt >= r.endsAt);
  const next = after?.place ?? a.made;
  const counted = mine.filter((c) => c.place < next);
  const before = calls.find((c) => c.place === r.from - 1);
  let [gain, size, sum] = [0n, 0n, { gain: before?.gain ?? 0n, sizes: before?.sizes ?? 0n }];
  for (const c of counted) {
    if (c.place < a.done) {
      gain += c.gain - sum.gain;
      size += c.sizes - sum.sizes;
      sum = c;
    } else if (now > c.openBy) {
      gain -= c.size;
      size += c.size;
    }
  }
  // the contract adds up in order, so a call from before the rental that has no result yet holds it up too
  const open = calls.some((c) => c.place >= a.done && c.place < next && now <= c.openBy);
  const is = (): Standing["is"] => {
    if (now < r.endsAt || open) return "running";
    if (gain <= 0n || size < r.offer.floor) return "back";
    if (after) return after.blind < r.startsAt && after.startsAt <= r.endsAt + GAIN.proof ? "earned" : "back";
    return a.blind >= r.startsAt || now >= r.endsAt + GAIN.proof ? "back" : "unproven";
  };
  return { is: is(), gain, size, next };
}

export class GainClient extends BaseClient {
  constructor(chain: Chain, id: string) {
    super(chain, id, "gain");
  }

  /** null: it isn't offered here. */
  agent = async (a: Pick<AgentRef, "owner" | "n">): Promise<GainAgent | null> => (await this.agents([a]))[0];
  async agents(refs: Pick<AgentRef, "owner" | "n">[]): Promise<(GainAgent | null)[]> {
    return (await this.chain.entries(this.id, refs.map(agentKey))).map((v) => v && toGainAgent(v));
  }
  /** The calls at these places, `to` left out. */
  async calls(a: Pick<AgentRef, "owner" | "n">, from: number, to: number): Promise<GainCall[]> {
    const places = Array.from({ length: Math.max(0, to - from) }, (_, i) => from + i);
    const got = await this.chain.entries(this.id, places.map((p) => tag("Call", sv.address(a.owner), sv.u32(a.n), sv.u32(p))));
    return got.map((v, i) => {
      if (!v) throw new Error(`the ledger didn't give call ${places[i]}`);
      return toGainCall(places[i], v);
    });
  }
  rental = async (id: RentalId): Promise<GainRental | null> => (await this.rentals([id]))[0];
  async rentals(ids: RentalId[]): Promise<(GainRental | null)[]> {
    return (await this.chain.entries(this.id, ids.map((i) => tag("Rental", sv.address(i.who), sv.u32(i.k))))).map((v, i) => v && toGainRental(ids[i], v));
  }
  /** Everything somebody has rented here, oldest first. */
  async mine(who: string): Promise<GainRental[]> {
    const [v] = await this.chain.entries(this.id, [tag("Rentals", sv.address(who))]);
    return (await this.rentals(Array.from({ length: v ? num(native(v)) : 0 }, (_, k) => ({ who, k })))).filter((r) => r !== null);
  }
  /** Who has rented an agent: what somebody knew before, and what has come since. The contract keeps no list of them, only the events do. */
  async rentalsOf(a: Pick<AgentRef, "owner" | "n">, seen: RentalsSeen = { ledger: 0, ids: [] }): Promise<RentalsSeen> {
    const { events, upTo } = await eventsOf(this.chain, this.id, [sv.symbol("gain"), sv.symbol("rent"), sv.address(a.owner), sv.u32(a.n)], seen.ledger);
    const ids = [...seen.ids];
    for (const e of events) {
      const [who, k] = native(e.value) as [string, number];
      if (!ids.some((i) => i.who === who && i.k === k)) ids.push({ who, k });
    }
    return { ledger: upTo, ids };
  }
  /** An agent's rentals that were settled in the last week or so, newest first: the contract keeps no list of them, only the events do. */
  async ended(a: Pick<AgentRef, "owner" | "n">): Promise<GainEnd[]> {
    const { events } = await eventsOf(this.chain, this.id, [sv.symbol("gain"), sv.symbol("settle"), sv.address(a.owner), sv.u32(a.n)]);
    return events
      .map((e): GainEnd => {
        const [who, k, earned, price, gain, size] = native(e.value) as [string, number, boolean, unknown, unknown, unknown];
        return { who, k, earned, price: big(price), gain: big(gain), size: big(size), tx: e.txHash, at: Math.floor(Date.parse(e.ledgerClosedAt) / 1000) };
      })
      .reverse();
  }
  /** Where a rental stands now, from the ledger. */
  async standing(r: GainRental, now = nowSecs()): Promise<Standing> {
    const a = await this.agent(r);
    if (!a) throw new Error("the ledger didn't give the agent");
    return standing(r, a, await this.calls(r, Math.max(0, Math.min(a.done, r.from - 1)), a.made), now);
  }

  /** The owner offers agent number n, or changes what it is offered for. `payer` sends and pays; the owner only signs. */
  offer(payer: Keypair, owner: Keypair, a: { n: number; bonded: boolean; offers: Offer[] }): Promise<Submitted<null>> {
    return this.send(payer, "offer", [sv.address(owner.publicKey()), sv.u32(a.n), sv.bool(a.bonded), sv.vec(a.offers.map(offerArg))], none, { signers: [owner] });
  }
  /** Seals a call here and in the record, or in neither. */
  commit(signer: Keypair, a: { owner: string; n: number; index: number; seal: Hex; size: bigint; hold: number }): Promise<Submitted<null>> {
    return this.send(signer, "commit", [sv.address(a.owner), sv.u32(a.n), sv.u32(a.index), sv.bytes32(a.seal), sv.u64(a.size), sv.u64(a.hold), sv.address(signer.publicKey())], none);
  }
  /** Shows the oldest call that waits here. It has to be opened in the record as well. Returns its result. */
  show(payer: Keypair, a: { owner: string; n: number; coin: string; up: boolean; salt: Hex }): Promise<Submitted<bigint>> {
    return this.send(payer, "show", [sv.address(a.owner), sv.u32(a.n), sv.symbol(a.coin), sv.bool(a.up), sv.bytes32(a.salt)], big);
  }
  /** Rent it from now on. The price waits in the contract. Returns which of their rentals it is. */
  rent(who: Keypair, a: { owner: string; n: number; offer: Offer }, opts?: SubmitOptions<number>): Promise<Submitted<number>> {
    return this.send(who, "rent", this.rentArgs(who.publicKey(), a), num, opts);
  }
  /** The same as an operation, to ask what it costs. */
  rentOp = (who: string, a: { owner: string; n: number; offer: Offer }): xdr.Operation => this.op("rent", this.rentArgs(who, a));
  private rentArgs = (who: string, a: { owner: string; n: number; offer: Offer }) => [sv.address(who), sv.address(a.owner), sv.u32(a.n), offerArg(a.offer)];
  /** Anyone: the rent goes to whom it belongs. `next` is what `standing` says. Returns whether the owner got it. */
  settle(payer: Keypair, { who, k }: RentalId, next: number): Promise<Submitted<boolean>> {
    return this.send(payer, "settle", [sv.address(who), sv.u32(k), sv.u32(next)], Boolean);
  }

  /** Where the ledger holds an agent. */
  agentKey = (owner: string, n: number): xdr.LedgerKey => entryKey(this.id, agentKey({ owner, n }));
}
