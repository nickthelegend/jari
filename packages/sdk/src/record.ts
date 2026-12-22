/**
 * A trading agent's record: its totals, its calls, and the checks that make it worth reading.
 *
 * Everything comes from the `record` contract (packages/contracts/record). The totals are one ledger entry; the calls are
 * the contract's events. Stellar's public servers keep events for about a week, so older ones come from a saved copy, and
 * it doesn't matter who saved it: the contract keeps a running hash of every event, and a copy that leaves out a loss,
 * changes one or swaps two doesn't fold to it.
 */
import { Account, Address, BASE_FEE, Operation, SorobanDataBuilder, StrKey, TransactionBuilder, rpc, scValToNative, xdr, type Keypair } from "@stellar/stellar-sdk";
import { BaseClient } from "./contracts/base.js";
import { payWith, spendable } from "./fee-bump.js";
import { sha256Hex } from "./horizon.js";
import { big, hex, native, num, sv, type Hex } from "./scval.js";
import { topUp } from "./top-up.js";
import { feeFor, patient, type Chain, type Submitted } from "./tx.js";

/** The contract's rules, the same numbers as in its code. Times are seconds, amounts have 7 decimals. */
export const RECORD = {
  coins: ["BTC", "ETH", "SOL", "XLM"],
  /** Reflector writes a price every 300 s, the average of the 300 s before it. */
  tick: 300,
  minHold: 1_800,
  maxHold: 43_200,
  /** After a call ends, the time there is to open it. */
  openFor: 10_800,
  maxOpen: 3,
  /** The pretend account every agent starts with: 10,000. */
  account: 100_000_000_000n,
  /** The cost of a call: one part in 1,000 of its size. */
  cost: 1_000n,
  /** Under this many finished calls it is too early to tell. */
  enough: 30,
} as const;
/** Reflector's testnet feed: "External CEXs & DEXs, Testnet" on https://developers.stellar.org/docs/data/oracles/oracle-providers */
export const REFLECTOR_TESTNET = "CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63";
export type Coin = (typeof RECORD.coins)[number];

/** One owner's agent number n, in one record contract. */
export interface AgentRef {
  contract: string;
  owner: string;
  n: number;
}

export type CallState = "sealed" | "opened" | "missed" | "no price";

/** What everyone can see about a call from the moment it is made. */
export interface SealedCall {
  index: number;
  seal: Hex;
  /** Part of the pretend account at stake. */
  size: bigint;
  /** The two prices that decide it. */
  startsAt: number;
  endsAt: number;
  /** The last moment to open it. After that it is missed. */
  openBy: number;
}

export interface AgentRecord extends AgentRef {
  name: string;
  /** The account that commits, and pays its own fees. */
  signer: string;
  firstAt: number | null;
  lastAt: number | null;
  made: number;
  won: number;
  lost: number;
  missed: number;
  /** Calls Reflector had no price for. They change nothing else. */
  noPrice: number;
  /** Calls with a result: won, lost or missed. */
  finished: number;
  account: bigint;
  /** account minus the 10,000 it started with, and the same in percent. */
  result: bigint;
  resultPct: number;
  /** The worst fall from a high, in percent. */
  worstFallPct: number;
  open: SealedCall[];
  /** Missed calls nobody has posted yet. They are already counted in every number above. */
  unposted: number;
  /** The running hash over every event. */
  chain: Hex;
  /** true under 30 finished calls. */
  tooEarly: boolean;
}

export interface Call extends SealedCall {
  state: CallState;
  /** The size as a percent of the account when the call was made. */
  sizePct: number;
  committedAt: number;
  commitTx: string;
  /** Only once it is opened. */
  coin?: Coin;
  up?: boolean;
  salt?: Hex;
  startPrice?: number;
  endPrice?: number;
  /** After costs. A missed call loses its whole size. */
  result?: bigint;
  resultPct?: number;
  /** The account after it. */
  account?: bigint;
  /** The transaction that opened it, or posted it as missed. */
  closeTx?: string;
}

/** One event as it is saved: the contract's own bytes, and where they were seen. */
export interface SavedEvent {
  kind: "commit" | "reveal" | "miss";
  /** The event's data, XDR in base64. The running hash covers exactly these bytes. */
  data: string;
  tx: string;
  ledger: number;
}

export interface CallList {
  calls: Call[];
  /** The list folds to the contract's running hash: nothing is left out or changed. */
  proven: boolean;
  /** The events behind it, to save. */
  events: SavedEvent[];
}

// ------------------------------------------------------------------ the seal

export interface SealParts extends AgentRef {
  index: number;
  coin: string;
  up: boolean;
  salt: Hex;
}

/** The hash an agent commits to. It covers the contract, the owner, the agent's number and the call's number. */
export function sealOf(p: SealParts): Hex {
  const v = sv.vec([sv.address(p.contract), sv.address(p.owner), sv.u32(p.n), sv.u32(p.index), sv.symbol(p.coin), sv.bool(p.up), sv.bytes32(p.salt)]);
  return sha256Hex(v.toXDR());
}

/** When a call made at `at` would start: the first price whose five minutes all lie ahead. */
export const startOf = (at: number) => (Math.floor(at / RECORD.tick) + 2) * RECORD.tick;

// ------------------------------------------------------------------ the totals

const BOOK = 280;
const agentKey = (owner: string, n: number) => sv.vec([sv.address(owner), sv.u32(n)]);

/** One agent's stored bytes: ten u64, the running hash, and three places for open calls, all little-endian. */
export function toAgentRecord(ref: AgentRef, v: xdr.ScVal, now: number): AgentRecord {
  const [signer, name, raw] = scValToNative(v) as [string, string, Uint8Array];
  const b = Buffer.from(raw);
  if (b.length !== BOOK) throw new Error(`a record has ${BOOK} bytes, this one ${b.length}`);
  const at = (i: number) => b.readBigUInt64LE(i * 8);
  const n = (i: number) => Number(at(i));
  const open: SealedCall[] = [];
  for (let i = 0; i < n(9); i++) {
    const o = 112 + i * 56;
    const end = Number(b.readBigUInt64LE(o + 48));
    open.push({ index: n(2) - n(9) + i, seal: b.subarray(o, o + 32).toString("hex"), size: b.readBigUInt64LE(o + 32), startsAt: Number(b.readBigUInt64LE(o + 40)), endsAt: end, openBy: end + RECORD.openFor });
  }
  // a miss that nobody has posted is a miss all the same
  let [account, peak, fall, missed] = [at(6), at(7), at(8), n(4)];
  const late = open.filter((c) => now > c.openBy);
  for (const c of late) {
    account -= c.size;
    missed++;
    const f = ((peak - account) * 10_000n + peak - 1n) / peak;
    if (f > fall) fall = f;
  }
  const waiting = open.slice(late.length);
  const [made, won, noPrice] = [n(2), n(3), n(5)];
  const finished = made - waiting.length - noPrice;
  const result = account - RECORD.account;
  return {
    ...ref,
    name,
    signer,
    firstAt: n(0) || null,
    lastAt: n(1) || null,
    made,
    won,
    lost: finished - won - missed,
    missed,
    noPrice,
    finished,
    account,
    result,
    resultPct: pct(result, RECORD.account),
    worstFallPct: Number(fall) / 100,
    open: waiting,
    unposted: late.length,
    chain: b.subarray(80, 112).toString("hex"),
    tooEarly: finished < RECORD.enough,
  };
}

/** Percent with two decimals, always rounded down: a gain never looks larger than it is, nor a loss smaller. */
function pct(part: bigint, whole: bigint): number {
  const x = part * 10_000n;
  const q = x / whole;
  return Number(x < 0n && x % whole !== 0n ? q - 1n : q) / 100;
}

const nowSecs = () => Math.floor(Date.now() / 1000);

/** One agent's totals, or null when there is no such agent. */
export async function readAgent(chain: Chain, ref: AgentRef, now = nowSecs()): Promise<AgentRecord | null> {
  const [v] = await chain.entries(ref.contract, [agentKey(ref.owner, ref.n)]);
  if (v) return toAgentRecord(ref, v, now);
  return (await asleep(chain, ref)) ? asleepError(ref) : null;
}

/**
 * Every agent an owner ever started, the stopped ones too. The contract numbers them 0, 1, 2... and leaves no gap, so
 * the list ends at the first number that was never used.
 */
export async function agentsOf(chain: Chain, contract: string, owner: string, now = nowSecs()): Promise<AgentRecord[]> {
  const out: AgentRecord[] = [];
  for (let from = 0; ; from += 20) {
    const got = await chain.entries(contract, Array.from({ length: 20 }, (_, i) => agentKey(owner, from + i)));
    for (const [i, v] of got.entries()) {
      const ref = { contract, owner, n: from + i };
      if (v) out.push(toAgentRecord(ref, v, now));
      else if (got.slice(i).some(Boolean) || (await asleep(chain, ref))) asleepError(ref);
      else return out;
    }
  }
}

/** An entry whose storage time ran out is put away by the network, not deleted. Saying "no such agent" would hide it. */
async function asleep(chain: Chain, ref: AgentRef): Promise<boolean> {
  const op = chain.call(ref.contract, "miss", [sv.address(ref.owner), sv.u32(ref.n)]);
  const tx = new TransactionBuilder(new Account(chain.readAccount, "0"), { fee: BASE_FEE, networkPassphrase: chain.net.passphrase }).addOperation(op).setTimeout(30).build();
  const sim = await patient(() => chain.server.simulateTransaction(tx));
  return !("error" in sim && /Error\(Contract, #1\)/.test(sim.error));
}
function asleepError(ref: AgentRef): never {
  throw new Error(`agent ${ref.n} of ${ref.owner} has a record, but its storage time ran out. Any call to it wakes it up again`);
}

// ------------------------------------------------------------------ the calls

const KINDS = new Set(["commit", "reveal", "miss"]);
const eventKey = (e: SavedEvent) => `${e.kind} ${(scValToNative(xdr.ScVal.fromXDR(e.data, "base64")) as unknown[])[0]}`;

/** The events of one agent that the public server still has, oldest first. `since` skips the ledgers before it. */
export async function recordEvents(chain: Chain, ref: AgentRef, since = 0): Promise<SavedEvent[]> {
  const topic = [sv.symbol("call").toXDR("base64"), "*", sv.address(ref.owner).toXDR("base64"), sv.u32(ref.n).toXDR("base64")];
  const filters = [{ type: "contract" as const, contractIds: [ref.contract], topics: [topic] }];
  const { oldestLedger, latestLedger } = await patient(() => chain.server.getHealth());
  const out: SavedEvent[] = [];
  let cursor: string | undefined;
  // a page can be empty and still not be the last one: the server looks through a limited stretch of ledgers each time
  const startLedger = Math.min(Math.max(oldestLedger + 20, since), latestLedger);
  for (;;) {
    const res = await patient(() => chain.server.getEvents(cursor ? { filters, cursor, limit: 1000 } : { filters, startLedger, limit: 1000 }));
    for (const e of res.events) {
      const kind = String(scValToNative(e.topic[1]));
      if (KINDS.has(kind)) out.push({ kind: kind as SavedEvent["kind"], data: e.value.toXDR("base64"), tx: e.txHash, ledger: e.ledger });
    }
    if (!res.cursor || res.cursor === cursor || ledgerOf(res.cursor) >= latestLedger) return out;
    cursor = res.cursor;
  }
}
/** A cursor starts with ledger << 32. */
const ledgerOf = (cursor: string) => Number(BigInt(cursor.split("-")[0]) >> 32n);

/** Fold events the way the contract does. */
export function foldEvents(events: SavedEvent[]): Hex {
  return events.reduce((h, e) => sha256Hex(Buffer.concat([Buffer.from(h, "hex"), Buffer.from(e.data, "base64")])), "00".repeat(32));
}

/** Turn events into calls, oldest first. `now` decides which sealed calls are already missed. */
export function toCalls(events: SavedEvent[], now: number): Call[] {
  const calls = new Map<number, Call>();
  let account: bigint = RECORD.account;
  for (const e of events) {
    const d = scValToNative(xdr.ScVal.fromXDR(e.data, "base64")) as any[];
    const index = num(d[0]);
    if (e.kind === "commit") {
      const [, seal, size, at, start, end] = d;
      calls.set(index, { index, state: "sealed", seal: hex(seal)!, size: big(size), sizePct: pct(big(size), account), committedAt: num(at), startsAt: num(start), endsAt: num(end), openBy: num(end) + RECORD.openFor, commitTx: e.tx });
      continue;
    }
    const c = calls.get(index);
    const loss = e.kind === "miss" ? -big(d[1]) : big(d[6]);
    account = big(d[e.kind === "miss" ? 2 : 7]);
    if (!c) continue; // its commit is older than the events we have
    Object.assign(c, { result: loss, resultPct: pct(loss, c.size), account, closeTx: e.tx, state: "missed" });
    if (e.kind === "reveal") {
      const [, coin, up, salt, a, b] = d;
      const void_ = big(a) === 0n;
      Object.assign(c, { coin, up, salt: hex(salt)!, state: void_ ? "no price" : "opened", ...(void_ ? {} : { startPrice: Number(a) / 1e14, endPrice: Number(b) / 1e14 }) });
    }
  }
  for (const c of calls.values()) if (c.state === "sealed" && now > c.openBy) Object.assign(c, { state: "missed", result: -c.size, resultPct: -100 });
  return [...calls.values()];
}

/**
 * An agent's calls, newest first. Give it a saved copy to see calls older than a week; `proven` says whether the list
 * folds to the hash on chain.
 */
export async function readCalls(chain: Chain, ref: AgentRef, saved: SavedEvent[] = [], now = nowSecs()): Promise<CallList> {
  const record = await readAgent(chain, ref, now);
  if (!record) return { calls: [], proven: true, events: [] };
  const seen = await recordEvents(chain, ref, saved.at(-1)?.ledger);
  const have = new Set(saved.map(eventKey));
  const events = [...saved, ...seen.filter((e) => !have.has(eventKey(e)))];
  return { calls: toCalls(events, now).reverse(), proven: foldEvents(events) === record.chain, events };
}

// ------------------------------------------------------------------ a call as a renter gets it

/** What a trader sends its owner's server, and the server its renters, right after the commit is on the ledger. */
export interface CallMessage {
  v: 1;
  /** The agent's folder name in agents/. */
  agent: string;
  record: AgentRef;
  index: number;
  coin: Coin;
  up: boolean;
  salt: Hex;
  hash: Hex;
  /** 7 decimals, in the agent's pretend account. */
  size: string;
  committedAt: number;
  startsAt: number;
  endsAt: number;
  openBy: number;
  commitTx: string;
  ledger: number;
  why: string | null;
}

/**
 * Does this message say what the agent sealed on chain? null when it does, otherwise what is wrong with it. Throws when
 * the chain can't be read, which says nothing about the message.
 */
export async function checkCall(chain: Chain, m: CallMessage): Promise<string | null> {
  try {
    if (m.v !== 1 || !StrKey.isValidContract(m.record.contract) || !(RECORD.coins as readonly string[]).includes(m.coin) || typeof m.up !== "boolean") return "this isn't a call";
    if (sealOf({ ...m.record, index: m.index, coin: m.coin, up: m.up, salt: m.salt }) !== m.hash) return "the hash doesn't match the coin, the direction and the salt";
  } catch {
    return "this isn't a call";
  }
  const record = await readAgent(chain, m.record);
  if (!record) return "there is no such agent on chain";
  // an open call is in the agent's entry; one that is already closed is in the events
  const c = record.open.find((x) => x.index === m.index) ?? (await readCalls(chain, m.record)).calls.find((x) => x.index === m.index);
  if (!c) return "this call isn't on chain";
  if (c.seal !== m.hash) return "another hash is on chain for this call";
  if (String(c.size) !== m.size || c.startsAt !== m.startsAt || c.endsAt !== m.endsAt || c.openBy !== m.openBy) return "the size or the times aren't the ones on chain";
  return null;
}

// ------------------------------------------------------------------ writing

/** Ledgers close about every five seconds. */
const DAY = 17_280;

export class RecordClient extends BaseClient {
  constructor(chain: Chain, id: string) {
    super(chain, id, "record");
  }
  /** Start the owner's agent number n. `payer` sends and pays; the owner only signs, so it may be busy sending elsewhere. */
  open(payer: Keypair, owner: Keypair, a: { n: number; signer: string; name: string }): Promise<Submitted> {
    return this.send(payer, "open", [sv.address(owner.publicKey()), sv.u32(a.n), sv.address(a.signer), sv.symbol(a.name)], (v) => v, { signers: [owner] });
  }
  commit(signer: Keypair, a: { owner: string; n: number; index: number; seal: Hex; size: bigint; hold: number }): Promise<Submitted> {
    return this.send(signer, "commit", [sv.address(a.owner), sv.u32(a.n), sv.u32(a.index), sv.bytes32(a.seal), sv.u64(a.size), sv.u64(a.hold)], (v) => v);
  }
  /** Anyone with the salt may open a call. Returns what it won or lost, after costs. */
  reveal(payer: Keypair, a: { owner: string; n: number; coin: string; up: boolean; salt: Hex }): Promise<Submitted<bigint>> {
    return this.send(payer, "reveal", [sv.address(a.owner), sv.u32(a.n), sv.symbol(a.coin), sv.bool(a.up), sv.bytes32(a.salt)], big);
  }
  /** Anyone may post the calls whose time to be opened is over. */
  miss(payer: Keypair, a: { owner: string; n: number }): Promise<Submitted> {
    return this.send(payer, "miss", [sv.address(a.owner), sv.u32(a.n)], (v) => v);
  }

  /** The ledger entries of the contract itself, its instance and its code. */
  contractKeys = (wasmHash: Hex): xdr.LedgerKey[] => [
    this.entryKey(xdr.ScVal.scvLedgerKeyContractInstance()),
    xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: Buffer.from(wasmHash, "hex") })),
  ];
  agentKey = (owner: string, n: number): xdr.LedgerKey => this.entryKey(agentKey(owner, n));
  private entryKey(key: xdr.ScVal): xdr.LedgerKey {
    return xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({ contract: new Address(this.id).toScAddress(), key, durability: xdr.ContractDataDurability.persistent }));
  }
  /** How long the network keeps each entry, as its last ledger and roughly when that is. */
  async keptUntil(keys: xdr.LedgerKey[]): Promise<{ ledger: number; at: Date }[]> {
    const got = await patient(() => this.chain.server.getLedgerEntries(...keys));
    return keys.map((k) => {
      const e = got.entries.find((x) => x.key.toXDR("base64") === k.toXDR("base64"));
      if (!e?.liveUntilLedgerSeq) throw new Error("the ledger has no live entry under this key");
      return { ledger: e.liveUntilLedgerSeq, at: new Date(Date.now() + (e.liveUntilLedgerSeq - got.latestLedger) * (86_400_000 / DAY)) };
    });
  }
  /** Pay for storage so that every one of `keys` is kept for `days` from now. Nothing in them changes, and anyone may. */
  async keep(payer: Keypair, keys: xdr.LedgerKey[], days: number, onCost?: (stroops: bigint) => void): Promise<Submitted> {
    const { chain } = this;
    for (let tries = 0; ; tries++) {
      const tx = new TransactionBuilder(await chain.server.getAccount(payer.publicKey()), { fee: BASE_FEE, networkPassphrase: chain.net.passphrase })
        .addOperation(Operation.extendFootprintTtl({ extendTo: Math.ceil(days * DAY) }))
        .setSorobanData(new SorobanDataBuilder().setReadOnly(keys).build())
        .setTimeout(120)
        .build();
      const sim = await patient(() => chain.server.simulateTransaction(tx));
      if (rpc.Api.isSimulationError(sim)) throw chain.simError(sim, "keep");
      const fee = feeFor(BigInt(sim.minResourceFee));
      onCost?.(fee.cost);
      const short = fee.resource + 2n * BigInt(BASE_FEE) - (await spendable(chain.server, payer.publicKey()));
      if (short <= 0n) return chain.send(payWith(payer, tx, sim, Number(fee.resource)), "keep", undefined, Date.now());
      if (tries) throw new Error("this wallet can't pay for the storage");
      await topUp(chain.server, payer.publicKey(), short, { onEach: chain.onTopUp, horizon: chain.net.horizonUrl });
    }
  }
}
