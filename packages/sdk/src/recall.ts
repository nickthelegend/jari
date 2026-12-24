/**
 * A record's events, worked out again from plain transactions. Public servers drop events after about a week. Horizon has none at
 * all, but it keeps every transaction, and together these hold all that the contract hashed:
 *   - a call's seal, size and length, and later its coin, direction and salt, are arguments of the agent's own transactions;
 *   - the time is the ledger's;
 *   - its two prices are arguments of Reflector's own transactions, one every five minutes;
 *   - the result and the account follow from them, by the contract's arithmetic.
 *
 * Nothing in here has to be believed. The ledger keeps, for each transaction, a hash over what the contract returned and
 * published; every rebuilt event is checked against that, and the whole list folds to the contract's running hash.
 */
import { BondClient } from "./bond.js";
import { StrKey, TransactionBuilder, scValToNative, xdr } from "@stellar/stellar-sdk";
import { sha256Hex } from "./horizon.js";
import { RECORD, REFLECTOR_TESTNET, eventKey, foldEvents, listOf, readAgent, readCalls, startOf, toCalls, wholeFrom, type AgentRecord, type AgentRef, type CallList, type SavedEvent } from "./record.js";
import { sv } from "./scval.js";
import { patient, type Chain } from "./tx.js";

/** What a call is worth after costs, by the contract's rule: every part rounded against the agent, never less than minus its size. */
export function outcome(size: bigint, up: boolean, from: bigint, to: bigint): bigint {
  const x = size * (up ? to - from : from - to);
  const gain = x >= 0n ? x / from : -((-x + from - 1n) / from);
  const net = gain - (size + RECORD.cost - 1n) / RECORD.cost;
  return net < -size ? -size : net;
}

const secs = (t: string) => Date.parse(t) / 1000;
/** Every record behind a Horizon address, oldest first, 200 at a time. `after`: from this ledger on. */
async function* pages<T extends { paging_token: string }>(chain: Chain, path: string, after: number): AsyncGenerator<T[]> {
  for (let cursor = String(BigInt(after) << 32n); ; ) {
    const res = await patient(async () => {
      const r = await fetch(`${chain.net.horizonUrl}${path}?order=asc&limit=200&cursor=${cursor}`, { signal: AbortSignal.timeout(30_000) });
      if (!r.ok) throw new Error(`Horizon ${path}: HTTP ${r.status}`);
      return (await r.json()) as { _embedded: { records: T[] } };
    });
    const { records } = res._embedded;
    if (records.length) yield records;
    if (records.length < 200) return;
    cursor = records.at(-1)!.paging_token;
  }
}

/** Reflector's prices as it published them, from its own transactions. It keeps them itself for a day only. */
export class FeedHistory {
  private readonly seen = new Map<number, Map<string, bigint>>();
  private until = 0;
  private more: AsyncGenerator<{ paging_token: string; transaction_successful: boolean; function: string; parameters?: { value: string }[] }[]> | null = null;
  private assets: string[] = [];
  /** `after`: a ledger before the first price that will be asked for. */
  constructor(private readonly chain: Chain, private readonly after: number, private readonly feed = REFLECTOR_TESTNET) {}

  private async next(): Promise<boolean> {
    if (!this.more) {
      const admin = await this.chain.read(this.feed, "admin", [], (v) => String(scValToNative(v)));
      this.assets = await this.chain.read(this.feed, "assets", [], (v) => (scValToNative(v) as [string, string][]).map(([, name]) => name));
      this.more = pages(this.chain, `/accounts/${admin}/operations`, this.after);
    }
    const { value, done } = await this.more.next().catch((e) => {
      this.more = null; // a reader that failed says "no more" ever after: the next one begins again
      throw e;
    });
    for (const o of done ? [] : value) {
      const [to, fn, update, at] = (o.parameters ?? []).map((p) => scValToNative(xdr.ScVal.fromXDR(p.value, "base64")));
      if (!o.transaction_successful || to !== this.feed || fn !== "set_price") continue;
      // one bit an asset, and a price for every bit that is set
      const { mask, prices } = update as { mask: Uint8Array; prices: bigint[] };
      let i = 0;
      this.until = Number(at) / 1000;
      this.seen.set(this.until, new Map(this.assets.flatMap((name, n) => ((mask[n >> 3] >> (n & 7)) & 1 ? [[name, BigInt(prices[i++])] as const] : []))));
    }
    return !done;
  }
  /** 14 decimals. 0n: Reflector published none for this coin at this time. null: its transactions don't reach that far here. */
  async price(coin: string, tick: number): Promise<bigint | null> {
    while (this.until < tick && (await this.next()));
    return this.seen.get(tick)?.get(coin) ?? (this.until < tick ? null : 0n);
  }
}

interface Tx {
  paging_token: string;
  hash: string;
  ledger: number;
  successful: boolean;
  created_at: string;
  envelope_xdr: string;
  result_xdr: string;
}
type Rebuilt = { kind: SavedEvent["kind"]; data: xdr.ScVal };

/** The hash the ledger keeps for a transaction: sha256 over what it returned and the events it published. */
const said = (t: Tx) => /"invoke_host_function":\{"success":"([0-9a-f]{64})"/.exec(JSON.stringify(xdr.TransactionResult.fromXDR(t.result_xdr, "base64")))?.[1];
const wouldSay = (a: AgentRecord, returned: xdr.ScVal, events: Rebuilt[]) =>
  sha256Hex(
    new xdr.InvokeHostFunctionSuccessPreImage({
      returnValue: returned,
      events: events.map(
        (e) =>
          new xdr.ContractEvent({
            ext: xdr.ExtensionPoint.v0(),
            contractId: new xdr.ContractId(StrKey.decodeContract(a.contract)),
            type: xdr.ContractEventType.contract,
            body: xdr.ContractEventBody.v0(new xdr.ContractEventV0({ topics: [sv.symbol("call"), sv.symbol(e.kind), sv.address(a.owner), sv.u32(a.n)], data: e.data })),
          }),
      ),
    }).toXDR(),
  );

/**
 * Whose transactions hold its calls, and the contract they are sent to. An agent with a stake seals through its bond, with the same arguments.
 * One that can be rented with "No gain, no rent" seals through that contract too, with one argument more.
 */
async function senderOf(chain: Chain, a: AgentRecord): Promise<{ account: string; contract: string } | null> {
  if (!StrKey.isValidContract(a.signer)) return { account: a.signer, contract: a.contract };
  const b = await new BondClient(chain, a.signer).agent(a).catch(() => null);
  return b && { account: b.operator, contract: a.signer };
}

/**
 * The events of an agent that come after `have`, from Horizon alone. It stops at the first one that isn't in the agent's own
 * transactions: anybody who has a call's salt may open it. A miss that somebody else posted needs no transaction; it has "" for one.
 */
export async function rebuildEvents(chain: Chain, a: AgentRecord, have: SavedEvent[] = [], now = Math.floor(Date.now() / 1000)): Promise<SavedEvent[]> {
  const before = toCalls(have, 0);
  let made = before.length;
  let account = have.reduce((x, e) => (e.kind === "commit" ? x : BigInt((scValToNative(xdr.ScVal.fromXDR(e.data, "base64")) as unknown[])[e.kind === "miss" ? 2 : 7] as bigint)), RECORD.account as bigint);
  const open = before.filter((c) => c.state === "sealed").map((c) => ({ index: c.index, size: c.size, start: c.startsAt, end: c.endsAt }));
  const known = new Set(have.map((e) => e.tx));
  const out: SavedEvent[] = [];
  const add = (events: Rebuilt[], tx: string, ledger: number) => out.push(...events.map((e) => ({ kind: e.kind, data: e.data.toXDR("base64"), tx, ledger })));
  /** Every call whose time to be opened was over at `at` has lost its whole size. */
  const overdue = (at: number): Rebuilt[] => {
    const lost: Rebuilt[] = [];
    while (open.length && at > open[0].end + RECORD.openFor) {
      const c = open.shift()!;
      account -= c.size;
      lost.push({ kind: "miss", data: sv.vec([sv.u32(c.index), sv.u64(c.size), sv.u64(account)]) });
    }
    return lost;
  };
  let feed: FeedHistory | undefined;
  const from = have.find((e) => e.kind === "commit" && Number((scValToNative(xdr.ScVal.fromXDR(e.data, "base64")) as unknown[])[0]) === open[0]?.index)?.ledger;

  const by = await senderOf(chain, a);
  if (!by) return out;
  const through = [...chain.kinds].flatMap(([id, kind]) => (kind === "gain" ? [id] : []));

  for await (const page of pages<Tx>(chain, `/accounts/${by.account}/transactions`, have.at(-1)?.ledger ?? 0)) {
    for (const t of page) {
      if (!t.successful || known.has(t.hash)) continue;
      const read = TransactionBuilder.fromXDR(t.envelope_xdr, chain.net.passphrase);
      const [op] = ("innerTransaction" in read ? read.innerTransaction : read).operations;
      if (op.type !== "invokeHostFunction" || op.func.type !== "hostFunctionTypeInvokeContract") continue;
      const call = op.func.invokeContract;
      const [owner, n, ...rest] = call.args.map((v) => scValToNative(v));
      const [to, fn, at] = [StrKey.encodeContract(call.contractAddress.toXDR().subarray(-32)), String(call.functionName), secs(t.created_at)];
      if ((to !== by.contract && !(through.includes(to) && fn === "commit")) || owner !== a.owner || n !== a.n) continue;
      feed ??= new FeedHistory(chain, from ?? t.ledger);
      if (fn === "commit" || fn === "miss") {
        const lost = overdue(at);
        const events = [...lost];
        if (fn === "commit") {
          const [index, seal, size, hold] = rest as [number, Uint8Array, bigint, bigint];
          const start = startOf(at);
          if (index !== made) return out;
          events.push({ kind: "commit", data: sv.vec([sv.u32(index), sv.bytes32(seal), sv.u64(size), sv.u64(at), sv.u64(start), sv.u64(start + Number(hold))]) });
          open.push({ index: made++, size: BigInt(size), start, end: start + Number(hold) });
        }
        if (wouldSay(a, sv.void(), events) === said(t)) add(events, t.hash, t.ledger);
        else if (lost.length && wouldSay(a, sv.void(), events.slice(lost.length)) === said(t)) {
          add(lost, "", t.ledger); // somebody else had posted these before
          add(events.slice(lost.length), t.hash, t.ledger);
        } else return out;
      } else if (fn === "reveal") {
        const [coin, up, salt] = rest as [string, boolean, Uint8Array];
        const c = open.shift();
        if (!c) return out;
        const prices = [await feed.price(coin, c.start), await feed.price(coin, c.end)];
        if (prices.includes(null)) return out;
        const [p, q] = prices.every(Boolean) ? (prices as bigint[]) : [0n, 0n];
        const result = p ? outcome(c.size, up, p, q) : 0n;
        account += result;
        const events: Rebuilt[] = [{ kind: "reveal", data: sv.vec([sv.u32(c.index), sv.symbol(coin), sv.bool(up), sv.bytes32(salt), sv.i128(p), sv.i128(q), sv.i128(result), sv.u64(account)]) }];
        if (wouldSay(a, by.contract === a.contract ? sv.i128(result) : sv.void(), events) === said(t)) add(events, t.hash, t.ledger);
        else if (by.contract !== a.contract && wouldSay(a, sv.void(), []) === said(t)) add(events, "", t.ledger); // somebody had opened it in the record before
        else return out;
      }
    }
  }
  if (foldEvents([...have, ...out]) !== a.chain) add(overdue(now), "", out.at(-1)?.ledger ?? have.at(-1)?.ledger ?? 0);
  return out;
}

/** readCalls, and what the public server has dropped comes from transactions. For somebody who can wait: it can take some seconds. */
export async function recallCalls(chain: Chain, ref: AgentRef, saved: SavedEvent[] = []): Promise<CallList> {
  let best = await readCalls(chain, ref, saved);
  const a = best.proven ? null : await readAgent(chain, ref);
  if (!a) return best;
  // a server that is a ledger behind lacks only the end; one that has dropped calls leaves a hole after the copy
  const served = best.events;
  for (const have of [wholeFrom(best.calls) ? best.events : saved, []]) {
    const events = [...have, ...(await rebuildEvents(chain, a, have))];
    if (foldEvents(events) !== a.chain) {
      // it ended at a call that isn't there: what the server still has comes after the hole
      const known = new Set(events.map(eventKey));
      events.push(...served.filter((e) => !known.has(eventKey(e))));
    }
    const list = listOf(events, a);
    if (list.proven) return list;
    if (list.calls.length > best.calls.length) best = list;
  }
  return best;
}
