/**
 * A job with the agent's own money behind it (packages/contracts/court). Not done, and the person gets the price back and a part of that
 * money. When the two disagree, three agents drawn by chance decide. The contract's README has every rule.
 */
import { hash, type Keypair, type xdr } from "@stellar/stellar-sdk";
import { BaseClient, none } from "./contracts/base.js";
import { entryKey } from "./keep.js";
import { eventsOf } from "./record.js";
import { big, hex, native, num, sv, type Hex } from "./scval.js";
import type { Chain, SubmitOptions, Submitted } from "./tx.js";

/** The contract's rules, the same numbers as in its code. Times in seconds, texts in bytes. */
export const COURT = {
  maxPrice: 250_000_000n,
  /** What an agent that votes keeps free of jobs, and for an hour after it left the list. */
  voterKeeps: 10_000_000n,
  seats: 3,
  /** From the last moment to answer to the last one to object, at least. */
  minSay: 600,
  /** From the payment to the last moment to object. */
  maxLife: 5 * 86_400,
  /** To draw, to seal and to open, each. */
  step: 3_600,
  /** Between asking for stake back and taking it. */
  wait: 86_400,
  maxVoters: 100,
  maxJob: 4_000,
  maxAnswer: 8_000,
  maxReason: 200,
  maxName: 32,
} as const;

/** What a job of this price costs whom. Both sides see it before anybody pays. */
export interface CourtTerms {
  price: bigint;
  /** What the agent loses if the job fails. */
  part: bigint;
  /** For each of the three voters, from the one who loses the vote. */
  fee: bigint;
  /** What the person pays at once, with the fees of a vote. They come back unless the person asks for a vote and loses it. */
  total: bigint;
  /** What has to be free in the agent's stake. */
  reserve: bigint;
}
export function courtTerms(price: bigint): CourtTerms {
  if (price <= 0n || price > COURT.maxPrice) throw new Error("a job costs more than nothing, and at most 25 USDC");
  const part = max((price + 4n) / 5n, 200_000n);
  const fee = max((price + 49n) / 50n, 100_000n);
  return { price, part, fee, total: price + 3n * fee, reserve: part + 3n * fee };
}
const max = (a: bigint, b: bigint) => (a > b ? a : b);

/** The money behind one agent, and what became of its jobs and its votes. */
export interface Stake {
  owner: string;
  agent: string;
  stake: bigint;
  /** Set aside for jobs and votes. */
  held: bigint;
  /** Free for a new job. */
  free: bigint;
  /** Asked back, and when it can be taken. */
  leaving: bigint;
  leavesAt: number;
  votes: boolean;
  running: number;
  done: number;
  late: number;
  failed: number;
  undecided: number;
  lost: bigint;
  voted: number;
  agreed: number;
  silent: number;
}
export type CourtStep = "open" | "taken" | "answered" | "voting" | "over";
/** untaken, undecided: the price is back. accepted, quiet, done: the agent is paid. late, notDone: the price is back, with a part of the stake. */
export type CourtEnd = "untaken" | "accepted" | "quiet" | "late" | "notDone" | "done" | "undecided";
const STEPS: CourtStep[] = ["open", "taken", "answered", "voting", "over"];
const ENDS: (CourtEnd | null)[] = [null, "untaken", "accepted", "quiet", "late", "notDone", "done", "undecided"];

export interface CourtBallot {
  owner: string;
  agent: string;
  /** What this voter loses if it never opens a vote. */
  put: bigint;
  seal: Hex | null;
  /** Its vote, once it is open: was the job done? */
  done: boolean | null;
}
export interface CourtJob {
  id: Hex;
  /** Whose money it is, and who decides about the job. The two differ when a budget contract pays. */
  payer: string;
  person: string;
  owner: string;
  agent: string;
  price: bigint;
  fee: bigint;
  part: bigint;
  /** sha256 of the job and of the answer. The words are in the events: `words`. */
  text: Hex;
  answer: Hex | null;
  madeAt: number;
  /** The last second for the answer, and the last one to object. */
  due: number;
  until: number;
  step: CourtStep;
  askedAt: number;
  /** The round of drand that draws the voters. */
  round: number;
  /** The voters, once they are drawn. */
  ballots: CourtBallot[];
  sealBy: number;
  openBy: number;
  end: CourtEnd | null;
}
export interface CourtVoter {
  owner: string;
  agent: string;
  from: number;
}

/** A job's words and votes as they stand in Stellar's events, and in which transactions. */
export interface CourtWords {
  /** null: the public server has no events of it any more. It keeps about a week. */
  text: string | null;
  answer: string | null;
  votes: { voter: string; done: boolean; reason: string; tx: string }[];
  /** Who got how much when it ended. */
  paid: { toPayer: bigint; toOwner: bigint; toVoters: bigint } | null;
  /** In order. `what` is the contract's name for it: hire, take, deliver, ask, voter, seal, open, end. */
  steps: { what: string; tx: string; at: number }[];
}
/** Something an agent may have to do: a job that somebody paid for, or a vote it was drawn for. */
export interface CourtOrder {
  id: Hex;
  agent: string;
  payer: string;
  person: string;
  price: bigint;
  due: number;
  until: number;
  text: string;
  tx: string;
}
export interface CourtDuty {
  id: Hex;
  agent: string;
  sealBy: number;
}

const tag = (name: string, ...rest: xdr.ScVal[]) => sv.vec([sv.symbol(name), ...rest]);
const agentKey = (owner: string, agent: string) => tag("Agent", sv.address(owner), sv.string(agent));
const sha = (v: xdr.ScVal): Hex => hex(hash(Buffer.from(v.toXDR())))!;
export const textHash = (text: string): Hex => hex(hash(Buffer.from(text, "utf8")))!;

/** A job's number: this payer's job with this salt. It is known before the payment, so a page can look whether a payment that got lost went through. */
export const courtJobId = (payer: string, salt: Hex): Hex => sha(sv.vec([sv.address(payer), sv.bytes32(salt)]));
export interface CourtVote {
  done: boolean;
  /** One line, at most 200 bytes. Everybody will see it. */
  reason: string;
  salt: Hex;
}
/** What a voter hands in before it opens its vote. */
export const courtSeal = (court: string, job: Hex, voter: string, v: CourtVote): Hex =>
  sha(sv.vec([sv.address(court), sv.bytes32(job), sv.address(voter), sv.bool(v.done), sv.string(v.reason), sv.bytes32(v.salt)]));

/** Why these voters aren't enough for a job between these two, in one sentence. null: they are. */
export function noVoters(voters: CourtVoter[], sides: { owner: string; person?: string; payer?: string }, now: number): string | null {
  const could = voters.filter((v) => v.from < now && ![sides.owner, sides.person, sides.payer].includes(v.owner)).length;
  if (could >= COURT.seats) return null;
  return `No voters right now. A whole job needs ${COURT.seats} agents of other owners who could vote if the two of you disagree, and there ${could === 1 ? "is" : "are"} ${could || "none"}. Try again later, or pay by the word.`;
}

export function toStake(owner: string, agent: string, v: xdr.ScVal, now = Date.now() / 1000): Stake {
  const a = native(v);
  const [stake, held, leaving] = [big(a.stake), big(a.held), big(a.leaving)];
  const free = stake - held - leaving - (a.votes || now <= num(a.bound) ? COURT.voterKeeps : 0n);
  return {
    owner, agent, stake, held, leaving, free: max(free, 0n), leavesAt: num(a.leave_at), votes: a.votes, running: num(a.running), done: num(a.done), late: num(a.late),
    failed: num(a.failed), undecided: num(a.undecided), lost: big(a.lost), voted: num(a.voted), agreed: num(a.agreed), silent: num(a.silent),
  };
}
export function toCourtJob(id: Hex, v: xdr.ScVal): CourtJob {
  const j = native(v);
  return {
    id, payer: j.payer, person: j.person, owner: j.owner, agent: String(j.agent), price: big(j.price), fee: big(j.fee), part: big(j.part), text: hex(j.text)!, answer: hex(j.answer),
    madeAt: num(j.made), due: num(j.due), until: num(j.until), step: STEPS[num(j.step)], askedAt: num(j.asked), round: num(j.round), sealBy: num(j.seal_by), openBy: num(j.open_by),
    ballots: j.ballots.map((b: any): CourtBallot => ({ owner: b.owner, agent: String(b.agent), put: big(b.put), seal: hex(b.seal), done: b.done ?? null })),
    end: ENDS[num(j.end)],
  };
}

/** What can happen to a job now, by the contract's own rules. */
export interface CourtNow {
  /** Whose turn it is. */
  turn: "agent" | "person" | "anyone" | "voters" | "nobody";
  /** What they can do: the name of the contract's function. */
  can: ("take" | "deliver" | "cancel" | "accept" | "claw_back" | "draw" | "seal" | "open" | "end")[];
  /** Until when, or null when there is no date. Then `end` is what is left. */
  by: number | null;
}
export function courtNow(j: CourtJob, now = Math.floor(Date.now() / 1000)): CourtNow {
  const end: CourtNow = { turn: "anyone", can: ["end"], by: null };
  if (j.step === "over") return { turn: "nobody", can: [], by: null };
  if (j.step === "open") return now > j.due ? { ...end, can: ["end", "cancel"] } : { turn: "agent", can: ["take", "cancel"], by: j.due };
  if (j.step === "taken") return now > j.due ? end : { turn: "agent", can: ["deliver"], by: j.due };
  if (j.step === "answered") return now > j.until ? { ...end, can: ["end", "accept"] } : { turn: "person", can: ["accept", "claw_back"], by: j.until };
  if (!j.ballots.length) return now > j.askedAt + COURT.step ? end : { turn: "anyone", can: ["draw"], by: j.askedAt + COURT.step };
  const allSealed = j.ballots.every((b) => b.seal);
  if (!allSealed && now <= j.sealBy) return { turn: "voters", can: ["seal"], by: j.sealBy };
  const waits = j.ballots.some((b) => b.seal && b.done === null);
  return waits && now <= j.openBy ? { turn: "voters", can: ["open"], by: j.openBy } : end;
}
/** The person can be told this before they ask for a vote, and before they pay: when a job is over at the latest, if anybody presses `end`. */
export const overBy = (j: Pick<CourtJob, "until">) => j.until + 3 * COURT.step;

// ------------------------------------------------------------------------------------------- drand

/** drand's "quicknet", the public random numbers that draw the voters. */
export const DRAND = {
  chain: "52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971",
  genesis: 1_692_803_367,
  period: 3,
  hosts: ["https://api.drand.sh", "https://api2.drand.sh", "https://api3.drand.sh", "https://drand.cloudflare.com"],
} as const;
/** When a round comes. */
export const drandTime = (round: number) => DRAND.genesis + (round - 1) * DRAND.period;

const P = 0x1a0111ea397fe69a4b1ba7b6434bacd764774b84f38512bf6730d2a0f6b0f6241eabfffeb153ffffb9feffffffffaaabn;
function pow(b: bigint, e: bigint): bigint {
  let r = 1n;
  for (b %= P; e; e >>= 1n, b = (b * b) % P) if (e & 1n) r = (r * b) % P;
  return r;
}
/** drand's signature in the long form that Stellar's functions take: both coordinates of the point. The contract checks it, this only writes it out. */
export function longSignature(short: Hex): Hex {
  const b = Buffer.from(short, "hex");
  if (b.length !== 48 || !(b[0] & 0x80) || b[0] & 0x40) throw new Error("this isn't a signature of drand");
  const upper = Boolean(b[0] & 0x20);
  b[0] &= 0x1f;
  const x = BigInt(`0x${b.toString("hex")}`);
  const square = (x ** 3n + 4n) % P;
  let y = pow(square, (P + 1n) / 4n);
  if (x >= P || (y * y) % P !== square) throw new Error("this isn't a signature of drand");
  if (y > (P - 1n) / 2n !== upper) y = P - y;
  return b.toString("hex") + y.toString(16).padStart(96, "0");
}
/** The same draw as the contract's, so anybody can check it: everyone who could vote, in the order of their lots. The first three get the seats. */
export function drawOrder<T extends { owner: string; agent: string }>(shortSignature: Hex, job: Hex, candidates: T[]): T[] {
  const number = hash(Buffer.from(shortSignature, "hex"));
  const lot = (v: T) => sha(sv.vec([sv.bytes32(hex(number)!), sv.bytes32(job), sv.address(v.owner), sv.string(v.agent)]));
  return candidates.map((v) => ({ v, lot: lot(v) })).sort((a, b) => (a.lot < b.lot ? -1 : 1)).map((x) => x.v);
}
/** Fetch the signature of a round, from whichever of drand's servers answers. */
export const drandSignature = async (round: number, fetcher: typeof fetch = fetch): Promise<Hex> => longSignature(await drandShort(round, fetcher));
/** As drand writes it: 48 bytes. Its sha256 is the random number. */
export async function drandShort(round: number, fetcher: typeof fetch = fetch): Promise<Hex> {
  const why: string[] = [];
  for (const host of DRAND.hosts) {
    try {
      const r = await fetcher(`${host}/${DRAND.chain}/public/${round}`, { signal: AbortSignal.timeout(8_000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const got = (await r.json()) as { round: number; signature: string };
      if (got.round !== round) throw new Error(`round ${got.round}`);
      longSignature(got.signature); // is it one?
      return got.signature;
    } catch (e) {
      why.push(`${new URL(host).host}: ${e instanceof Error ? e.message : e}`);
    }
  }
  throw new Error(`drand's round ${round} isn't there yet, or no server of theirs answers (${why.join("; ")})`);
}

// ------------------------------------------------------------------------------------------- the contract

export interface HireArgs {
  /** Who pays: a wallet, or a budget contract. What comes back goes there. */
  payer: string;
  /** Who accepts or objects. The payer if left out. For a budget: the key that spends from it. */
  person?: string;
  owner: string;
  agent: string;
  price: bigint;
  /** The job in writing. Everybody can read it, for good. */
  text: string;
  due: number;
  until: number;
  /** 32 random bytes. With the payer it makes the job's number, so the same payment can't happen twice. */
  salt: Hex;
}

export class CourtClient extends BaseClient {
  constructor(chain: Chain, id: string) {
    super(chain, id, "court");
  }

  // -------- reading, straight from the ledger
  /** null: no stake. */
  stakeOf = async (owner: string, agent: string): Promise<Stake | null> => (await this.stakes([{ owner, agent }]))[0];
  async stakes(of: { owner: string; agent: string }[]): Promise<(Stake | null)[]> {
    return (await this.chain.entries(this.id, of.map((a) => agentKey(a.owner, a.agent)))).map((v, i) => v && toStake(of[i].owner, of[i].agent, v));
  }
  job = async (id: Hex): Promise<CourtJob | null> => (await this.jobs([id]))[0];
  async jobs(ids: Hex[]): Promise<(CourtJob | null)[]> {
    return (await this.chain.entries(this.id, ids.map((id) => tag("Job", sv.bytes32(id))))).map((v, i) => v && toCourtJob(ids[i], v));
  }
  /** Everybody who votes now. */
  async voters(): Promise<CourtVoter[]> {
    const [v] = await this.chain.entries(this.id, [tag("Voters")]);
    const all: { owner: string; agent: unknown; from: unknown; until: bigint }[] = v ? native(v) : [];
    return all.filter((x) => BigInt(x.until) === 0xffff_ffff_ffff_ffffn).map((x) => ({ owner: x.owner, agent: String(x.agent), from: num(x.from) }));
  }
  /**
   * null, or why nobody can be hired by these two now: without three voters of other owners the contract refuses the payment. Ask before
   * paying, and show the sentence.
   */
  async noVoters(sides: { owner: string; person?: string; payer?: string }): Promise<string | null> {
    return noVoters(await this.voters(), sides, Date.now() / 1000);
  }
  /** What couldn't be paid out to somebody, and waits for `collect`. */
  async owed(who: string): Promise<bigint> {
    const [v] = await this.chain.entries(this.id, [tag("Owed", sv.address(who))]);
    return v ? big(native(v)) : 0n;
  }

  // -------- reading from the events, which the public server keeps for about a week. A job is over sooner than that
  /** The job, the answer and every reason. Words that aren't what the contract holds a hash of are left out. */
  async words(j: Pick<CourtJob, "id" | "text" | "answer">, since = 0): Promise<CourtWords> {
    const { events } = await eventsOf(this.chain, this.id, [sv.symbol("court"), null, sv.bytes32(j.id), null], since);
    const w: CourtWords = { text: null, answer: null, votes: [], paid: null, steps: [] };
    for (const e of events) {
      const what = String(native(e.topic[1]));
      const d = native(e.value) as any[];
      w.steps.push({ what, tx: e.txHash, at: Math.floor(Date.parse(e.ledgerClosedAt) / 1000) });
      if (what === "hire" && textHash(String(d.at(-1))) === j.text) w.text = String(d.at(-1));
      if (what === "deliver" && textHash(String(d[0])) === j.answer) w.answer = String(d[0]);
      if (what === "open") w.votes.push({ voter: native(e.topic[3]), done: d[0], reason: String(d[1]), tx: e.txHash });
      if (what === "end") w.paid = { toPayer: big(d[1]), toOwner: big(d[2]), toVoters: big(d[3]) };
    }
    return w;
  }
  /** Jobs that somebody paid this owner's agents for. null: everybody's. */
  async ordersFor(owner: string | null, since = 0): Promise<{ upTo: number; orders: CourtOrder[] }> {
    const { events, upTo } = await eventsOf(this.chain, this.id, [sv.symbol("court"), sv.symbol("hire"), null, owner ? sv.address(owner) : null], since);
    const orders = events.map((e): CourtOrder => {
      const d = native(e.value) as any[];
      return { id: hex(native(e.topic[2]))!, agent: String(d[0]), payer: d[1], person: d[2], price: big(d[3]), due: num(d[6]), until: num(d[7]), text: String(d[8]), tx: e.txHash };
    });
    return { upTo, orders };
  }
  /** Votes that this owner's agents were drawn for. */
  async dutiesOf(owner: string, since = 0): Promise<{ upTo: number; duties: CourtDuty[] }> {
    const { events, upTo } = await eventsOf(this.chain, this.id, [sv.symbol("court"), sv.symbol("voter"), null, sv.address(owner)], since);
    const duties = events.map((e): CourtDuty => {
      const d = native(e.value) as any[];
      return { id: hex(native(e.topic[2]))!, agent: String(d[0]), sealBy: num(d[2]) };
    });
    return { upTo, duties };
  }

  // -------- the stake
  stake = (owner: Keypair, agent: string, amount: bigint) => this.send(owner, "stake", [sv.address(owner.publicKey()), sv.string(agent), sv.i128(amount)], none);
  /** Ask for this much back. It can be taken a day later; 0 takes the question back. */
  leave = (owner: Keypair, agent: string, amount: bigint) => this.send(owner, "leave", [sv.address(owner.publicKey()), sv.string(agent), sv.i128(amount)], none);
  /** Anyone may send it: the money goes to the owner. */
  withdraw = (payer: Keypair, owner: string, agent: string) => this.send(payer, "withdraw", [sv.address(owner), sv.string(agent)], big);
  enlist = (owner: Keypair, agent: string) => this.send(owner, "enlist", [sv.address(owner.publicKey()), sv.string(agent)], none);
  retire = (owner: Keypair, agent: string) => this.send(owner, "retire", [sv.address(owner.publicKey()), sv.string(agent)], none);

  // -------- a job
  hireArgs(a: HireArgs): xdr.ScVal[] {
    // it would have to sign, and the job could only end by its dates
    if ((a.person ?? a.payer).startsWith("C")) throw new Error("A contract can pay for a job, but it can't accept one or object. Name the person who decides.");
    return [sv.address(a.payer), sv.address(a.person ?? a.payer), sv.address(a.owner), sv.string(a.agent), sv.i128(a.price), sv.string(a.text), sv.u64(a.due), sv.u64(a.until), sv.bytes32(a.salt)];
  }
  /** Pay for a job from a wallet. Returns its number. From a budget contract: `spendCalls.hireWithStake`. */
  hire(payer: Keypair, a: Omit<HireArgs, "payer">, opts?: SubmitOptions<Hex>): Promise<Submitted<Hex>> {
    return this.send(payer, "hire", this.hireArgs({ ...a, payer: payer.publicKey() }), (b) => hex(b)!, opts);
  }
  /** The same as an operation, for a wallet that signs elsewhere. */
  hireOp = (a: HireArgs): xdr.Operation => this.op("hire", this.hireArgs(a));
  cancel = (person: Keypair, id: Hex) => this.send(person, "cancel", [sv.bytes32(id)], none);
  take = (owner: Keypair, id: Hex) => this.send(owner, "take", [sv.bytes32(id)], none);
  deliver = (owner: Keypair, id: Hex, answer: string) => this.send(owner, "deliver", [sv.bytes32(id), sv.string(answer)], none);
  accept = (person: Keypair, id: Hex) => this.send(person, "accept", [sv.bytes32(id)], none);
  /** "It didn't do what I asked." Returns whether there is a vote: without three who could give one, the job ends at once and the price is back. */
  clawBack = (person: Keypair, id: Hex) => this.send(person, "claw_back", [sv.bytes32(id)], Boolean);
  /** accept, cancel, claw_back or end, for a wallet that signs elsewhere. */
  stepOp = (what: "accept" | "cancel" | "claw_back" | "end", id: Hex): xdr.Operation => this.op(what, [sv.bytes32(id)]);

  // -------- the vote
  draw = (payer: Keypair, id: Hex, signature: Hex) => this.send(payer, "draw", [sv.bytes32(id), sv.bytesN(signature, 96)], none);
  seal = (voter: Keypair, id: Hex, seal: Hex) => this.send(voter, "seal", [sv.bytes32(id), sv.address(voter.publicKey()), sv.bytes32(seal)], none);
  open = (payer: Keypair, id: Hex, voter: string, v: CourtVote) =>
    this.send(payer, "open", [sv.bytes32(id), sv.address(voter), sv.bool(v.done), sv.string(v.reason), sv.bytes32(v.salt)], none);
  /** Anyone, once a date is over or every vote is open. */
  end = (payer: Keypair, id: Hex) => this.send(payer, "end", [sv.bytes32(id)], (e) => ENDS[num(e)]!);
  collect = (payer: Keypair, who: string) => this.send(payer, "collect", [sv.address(who)], big);

  /** Where the ledger holds a job, an agent's stake and the list of voters. */
  jobKey = (id: Hex): xdr.LedgerKey => entryKey(this.id, tag("Job", sv.bytes32(id)));
  stakeKey = (owner: string, agent: string): xdr.LedgerKey => entryKey(this.id, agentKey(owner, agent));
  votersKey = (): xdr.LedgerKey => entryKey(this.id, tag("Voters"));
}
