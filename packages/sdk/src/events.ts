/**
 * Event readers. Each Jari event is published with two static topic symbols
 * (e.g. "swap", "settled") followed by its #[topic] fields; the remaining
 * fields are the event's data map. `readEvents` pulls a contract's events
 * from Soroban RPC (about 7 days of history) and decodes them into records
 * keyed by `name` ("swap.settled", "budget.spend", ...).
 */
import { StrKey, rpc, scValToNative, xdr } from "@stellar/stellar-sdk";
import type { Chain } from "./tx.js";
import { big, num } from "./scval.js";

/** Names of the #[topic] fields after the two static topics, per event. */
export const TOPIC_FIELDS: Record<string, string[]> = {
  // registry
  "registry.reporter": ["contract"],
  "registry.register": ["who", "role"],
  "registry.record": ["who"],
  // intents
  "swap.post": ["id"],
  "swap.bid": ["id"],
  "swap.settled": ["id"],
  "swap.expire": ["id"],
  "swap.cancel": ["id"],
  "yield.post": ["id"],
  "yield.take": ["id"],
  "yield.close": ["id"],
  "yield.factory": [],
  "yield.cancel": ["id"],
  // escrow
  "job.open": ["id"],
  "job.deliver": ["id"],
  "job.attest": ["id"],
  "job.release": ["id"],
  "job.fail": ["id"],
  "job.expire": ["id"],
  "task.post": ["id"],
  "task.claim": ["id"],
  "task.submit": ["id"],
  "task.accept": ["id"],
  "task.reject": ["id"],
  "task.dispute": ["id"],
  "task.resolve": ["id"],
  "task.forfeit": ["id"],
  "task.cancel": ["id"],
  "buy.lock": ["id"],
  "buy.reveal": ["id"],
  "buy.refund": ["id"],
  // referee
  "referee.post": ["id", "provider"],
  "referee.handin": ["id"],
  "referee.check": ["id"],
  // record; the data is a list, which record.ts reads
  "agent.open": ["owner", "n"],
  "call.commit": ["owner", "n"],
  "call.reveal": ["owner", "n"],
  "call.miss": ["owner", "n"],
  // split; the data is [who, amount]
  "split.change": ["id", "what"],
  // market
  "plan.list": ["id"],
  "sub.start": ["id"],
  "sub.claim": ["id"],
  "sub.cancel": ["id"],
  "resale.buy": ["plan"],
  "channel.open": ["id"],
  "channel.settle": ["id"],
  "channel.topup": ["id"],
  "channel.closing": ["id"],
  "channel.closed": ["id"],
  // budget
  "budget.fund": [],
  "budget.spend": ["kind"],
  "budget.caps": [],
  "budget.revoke": [],
  "budget.sweep": [],
  "budget.collect": [],
};

export interface JariEvent {
  /** "swap.settled", "budget.spend", ... */
  name: string;
  contract: string;
  /** Topic fields and data fields, merged, with native values (bigint for i128/u64). */
  fields: Record<string, any>;
  ledger: number;
  txHash: string;
  id: string;
  closedAt: string;
}

export function decodeEvent(contract: string, topics: xdr.ScVal[], value: xdr.ScVal, meta: { ledger: number; txHash: string; id: string; closedAt: string }): JariEvent | null {
  if (topics.length < 2) return null;
  const t = topics.map((x) => scValToNative(x));
  if (typeof t[0] !== "string" || typeof t[1] !== "string") return null;
  const name = `${t[0]}.${t[1]}`;
  const names = TOPIC_FIELDS[name];
  if (!names) return null;
  const fields: Record<string, any> = {};
  names.forEach((n, i) => (fields[n] = t[2 + i]));
  const data = scValToNative(value);
  if (data && typeof data === "object" && !Array.isArray(data) && !(data instanceof Uint8Array)) Object.assign(fields, data);
  return { name, contract, fields, ...meta };
}

/** Every Jari event of `contracts` from `startLedger` (inclusive), oldest first. */
export async function readEvents(chain: Chain, contracts: string[], startLedger: number, opts: { names?: string[]; limit?: number } = {}): Promise<JariEvent[]> {
  const out: JariEvent[] = [];
  let cursor: string | undefined;
  const want = opts.names ? new Set(opts.names) : null;
  const limit = opts.limit ?? 10_000;
  for (let page = 0; page < 50; page++) {
    const req: rpc.Api.GetEventsRequest = cursor
      ? { filters: [{ type: "contract", contractIds: contracts }], cursor, limit: 200 }
      : { filters: [{ type: "contract", contractIds: contracts }], startLedger, limit: 200 };
    const res = await chain.server.getEvents(req);
    for (const e of res.events) {
      const ev = decodeEvent(e.contractId?.toString() ?? "", e.topic, e.value, { ledger: e.ledger, txHash: e.txHash, id: e.id, closedAt: e.ledgerClosedAt });
      if (ev && (!want || want.has(ev.name))) out.push(ev);
    }
    if (res.events.length < 200 || out.length >= limit) break;
    cursor = res.cursor;
  }
  return out.slice(0, limit);
}

/**
 * The newest events of one kind, newest first. RPC reads at most 10,000 ledgers a call and keeps about seven days, so
 * this walks back a window at a time until it has `want` events or has gone `back` ledgers (17,280 is about a day).
 */
export async function newestEvents(chain: Chain, contract: string, name: string, want: number, back = 60_000): Promise<JariEvent[]> {
  const [a, b] = name.split(".");
  const topics = [[xdr.ScVal.scvSymbol(a), xdr.ScVal.scvSymbol(b)].map((x) => x.toXDR("base64")).concat(TOPIC_FIELDS[name].map(() => "*"))];
  const latest = (await chain.server.getLatestLedger()).sequence;
  const out: JariEvent[] = [];
  for (let end = latest; end > latest - back && out.length < want; end -= 9_000) {
    const res = await chain.server.getEvents({ filters: [{ type: "contract", contractIds: [contract], topics }], startLedger: Math.max(1, end - 9_000), endLedger: end + 1, limit: 1000 }).catch((e: Error) => {
      if (/startLedger|before the oldest|range/i.test(e.message)) return null; // older than RPC keeps
      throw e;
    });
    if (!res) break;
    const got = res.events.flatMap((e) => decodeEvent(e.contractId?.toString() ?? "", e.topic, e.value, { ledger: e.ledger, txHash: e.txHash, id: e.id, closedAt: e.ledgerClosedAt }) ?? []);
    out.push(...got.reverse());
  }
  return out;
}

/** Decode the events of one transaction from its getTransaction result (if RPC still retains it). */
export async function txEvents(chain: Chain, hash: string): Promise<JariEvent[] | null> {
  const res = await chain.server.getTransaction(hash);
  if (res.status === rpc.Api.GetTransactionStatus.NOT_FOUND) return null;
  const out: JariEvent[] = [];
  const groups = (res as rpc.Api.GetSuccessfulTransactionResponse).events?.contractEventsXdr ?? [];
  for (const group of groups) {
    for (const ce of group as any[]) {
      const ev = decodeContractEvent(ce, { ledger: (res as any).ledger, txHash: hash, id: "", closedAt: "" });
      if (ev) out.push(ev);
    }
  }
  return out;
}

/** Decode one raw ContractEvent (from a tx's result meta). */
export function decodeContractEvent(ce: xdr.ContractEvent, meta: { ledger: number; txHash: string; id: string; closedAt: string }): JariEvent | null {
  const e: any = ce;
  const contract = e.contractId ? xdrContractId(e.contractId) : "";
  const v0 = e.body?.v0;
  if (!v0) return null;
  return decodeEvent(contract, v0.topics, v0.data, meta);
}

function xdrContractId(id: any): string {
  // ContractEvent.contractId is a Hash (32 bytes) in the XDR.
  return StrKey.encodeContract(Buffer.from(id.value ?? id.bytes ?? id));
}

/** The `swap.settled` event, typed. */
export interface SwapSettledEvent {
  id: bigint;
  user: string;
  solver: string;
  tokenIn: string;
  tokenOut: string;
  amountIn: bigint;
  quote: bigint;
  signedMin: bigint;
  reference: bigint;
  promisedOut: bigint;
  delivered: bigint;
  surplus: bigint;
  userOut: bigint;
  solverOut: bigint;
  solverBps: number;
  legs: number;
  hops: number;
  ledger: number;
  txHash: string;
}

export function toSwapSettled(e: JariEvent): SwapSettledEvent {
  if (e.name !== "swap.settled") throw new Error(`not a swap.settled event: ${e.name}`);
  const f = e.fields;
  return {
    id: big(f.id),
    user: f.user,
    solver: f.solver,
    tokenIn: f.token_in,
    tokenOut: f.token_out,
    amountIn: big(f.amount_in),
    quote: big(f.quote),
    signedMin: big(f.signed_min),
    reference: big(f.reference),
    promisedOut: big(f.promised_out),
    delivered: big(f.delivered),
    surplus: big(f.surplus),
    userOut: big(f.user_out),
    solverOut: big(f.solver_out),
    solverBps: num(f.solver_bps),
    legs: num(f.legs),
    hops: num(f.hops),
    ledger: num(f.ledger),
    txHash: e.txHash,
  };
}
