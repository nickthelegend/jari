/**
 * The live Soroswap pair graph, read straight from ledger entries: the
 * factory's TotalPairs and PairAddressesNIndexed(i), then each pair's
 * instance storage (token_0, token_1, reserve_0, reserve_1) in batches of 200
 * keys per getLedgerEntries call. Cached with a TTL; `refresh` re-reads the
 * reserves of the pairs a route uses right before bidding or settling.
 */
import { Address, Contract, nativeToScVal, rpc, scValToNative, xdr } from "@stellar/stellar-sdk";

export interface PairState {
  index: number;
  pair: string;
  token0: string;
  token1: string;
  reserve0: bigint;
  reserve1: bigint;
  /** Ledger the pair's instance entry was last modified in. */
  lastModified: number;
}

export interface GraphSnapshot {
  factory: string;
  /** Latest ledger reported by RPC when the reserves were read. */
  ledger: number;
  takenAt: string;
  pairs: PairState[];
}

const BATCH = 200;

function factoryIndexKey(factory: string, i: number): xdr.LedgerKey {
  return xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: new Address(factory).toScAddress(),
      key: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("PairAddressesNIndexed"), nativeToScVal(i, { type: "u32" })]),
      durability: xdr.ContractDataDurability.persistent,
    }),
  );
}

function instanceStorage(entry: rpc.Api.LedgerEntryResult): Map<string, any> {
  const m = new Map<string, any>();
  const inst = (entry.val as any).contractData.val.instance;
  for (const e of inst.storage ?? []) {
    const k = scValToNative(e.key);
    m.set(Array.isArray(k) ? k.join(":") : String(k), scValToNative(e.val));
  }
  return m;
}

function contractOfInstanceKey(entry: rpc.Api.LedgerEntryResult): string {
  return Address.fromScAddress((entry.key as any).contractData.contract).toString();
}

export class PairGraph {
  pairs = new Map<string, PairState>();
  /** token -> pairs touching it */
  byToken = new Map<string, PairState[]>();
  ledger = 0;
  loadedAt = 0;

  constructor(
    readonly server: rpc.Server,
    readonly factory: string,
    readonly ttlMs = 60_000,
  ) {}

  static fromSnapshot(server: rpc.Server, s: GraphSnapshot): PairGraph {
    const g = new PairGraph(server, s.factory, Number.POSITIVE_INFINITY);
    g.setPairs(s.pairs.map((p) => ({ ...p, reserve0: BigInt(p.reserve0), reserve1: BigInt(p.reserve1) })), s.ledger);
    return g;
  }

  snapshot(only?: string[]): GraphSnapshot {
    const keep = only ? new Set(only) : null;
    return {
      factory: this.factory,
      ledger: this.ledger,
      takenAt: new Date(this.loadedAt || Date.now()).toISOString(),
      pairs: [...this.pairs.values()].filter((p) => !keep || keep.has(p.pair)),
    };
  }

  private setPairs(list: PairState[], ledger: number) {
    this.pairs.clear();
    this.byToken.clear();
    for (const p of list) this.pairs.set(p.pair, p);
    for (const p of list) {
      for (const t of [p.token0, p.token1]) {
        if (!this.byToken.has(t)) this.byToken.set(t, []);
        this.byToken.get(t)!.push(p);
      }
    }
    this.ledger = ledger;
    this.loadedAt = Date.now();
  }

  get stale(): boolean {
    return Date.now() - this.loadedAt > this.ttlMs;
  }

  /** Load every pair the factory lists (cached for ttlMs). */
  async load(force = false): Promise<this> {
    if (!force && this.pairs.size && !this.stale) return this;
    const f = await this.server.getLedgerEntries(new Contract(this.factory).getFootprint());
    if (!f.entries.length) throw new Error(`Soroswap factory ${this.factory} not found on this network`);
    const total = Number(instanceStorage(f.entries[0]).get("TotalPairs") ?? 0);
    const addrs: string[] = new Array(total);
    for (let i = 0; i < total; i += BATCH) {
      const keys = Array.from({ length: Math.min(BATCH, total - i) }, (_, j) => factoryIndexKey(this.factory, i + j));
      const r = await this.server.getLedgerEntries(...keys);
      for (const e of r.entries) {
        const k = scValToNative((e.key as any).contractData.key) as [string, number];
        addrs[k[1]] = scValToNative((e.val as any).contractData.val);
      }
    }
    const list: PairState[] = [];
    let ledger = 0;
    const found = addrs.map((a, i) => ({ a, i })).filter((x) => x.a);
    for (let i = 0; i < found.length; i += BATCH) {
      const chunk = found.slice(i, i + BATCH);
      const r = await this.server.getLedgerEntries(...chunk.map((x) => new Contract(x.a).getFootprint()));
      ledger = Math.max(ledger, r.latestLedger);
      const byAddr = new Map(r.entries.map((e) => [contractOfInstanceKey(e), e]));
      for (const x of chunk) {
        const e = byAddr.get(x.a);
        if (!e) continue;
        const s = instanceStorage(e);
        // Soroswap pair instance keys: 0 token_0, 1 token_1, 2 reserve_0, 3 reserve_1
        list.push({ index: x.i, pair: x.a, token0: s.get("0"), token1: s.get("1"), reserve0: BigInt(s.get("2") ?? 0), reserve1: BigInt(s.get("3") ?? 0), lastModified: e.lastModifiedLedgerSeq ?? 0 });
      }
    }
    this.setPairs(list, ledger);
    return this;
  }

  /** Re-read reserves of `pairs` (one RPC call per 200 pairs). */
  async refresh(pairs: string[]): Promise<number> {
    const uniq = [...new Set(pairs)];
    let ledger = 0;
    for (let i = 0; i < uniq.length; i += BATCH) {
      const chunk = uniq.slice(i, i + BATCH);
      const r = await this.server.getLedgerEntries(...chunk.map((a) => new Contract(a).getFootprint()));
      ledger = Math.max(ledger, r.latestLedger);
      for (const e of r.entries) {
        const a = contractOfInstanceKey(e);
        const p = this.pairs.get(a);
        if (!p) continue;
        const s = instanceStorage(e);
        p.reserve0 = BigInt(s.get("2") ?? 0);
        p.reserve1 = BigInt(s.get("3") ?? 0);
        p.lastModified = e.lastModifiedLedgerSeq ?? p.lastModified;
      }
    }
    this.ledger = Math.max(this.ledger, ledger);
    return ledger;
  }

  pairFor(a: string, b: string): PairState | undefined {
    return (this.byToken.get(a) ?? []).find((p) => (p.token0 === a && p.token1 === b) || (p.token0 === b && p.token1 === a));
  }
}
