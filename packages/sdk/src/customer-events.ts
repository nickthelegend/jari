/** Public settlement receipts. The market stores totals, the court stores jobs by hash,
 * and gain has no index of its renters. Preserve their event ids before RPC expires them. */
import { StrKey } from "@stellar/stellar-sdk";
import type { Jari } from "./deployments.js";
import { hex, native, sv } from "./scval.js";

/** The server archives positive payments. Clients check the amounts again on Stellar. */
export const paidAmount = (amount: bigint) => amount > 0n;

export interface Settlements {
  market: Record<string, string>;
  jobs: Record<string, string>;
  rents: { owner: string; n: number; who: string; k: number; tx: string }[];
}
export interface Archive extends Settlements {
  contracts: string[];
  from: number;
  through: number;
}
export const venues = (c: Jari) => [c.market.id, c.court?.id, c.gain?.id].filter((v): v is string => !!v);

const hash = (v: unknown) => typeof v === "string" && /^[0-9a-f]{64}$/.test(v);
const address = (v: unknown) => typeof v === "string" && (StrKey.isValidEd25519PublicKey(v) || StrKey.isValidContract(v));
const u32 = (v: number) => Number.isInteger(v) && v >= 0 && v <= 0xffffffff;
const object = (v: unknown) => v !== null && typeof v === "object" && !Array.isArray(v);
const rentalKey = (r: Settlements["rents"][number]) => r.who + ":" + r.k;

/** Check every field before using an untrusted file for contract lookups or serving it. */
export function validArchive(c: Jari, value: unknown): value is Archive {
  const a = value as Archive;
  const ids = venues(c);
  if (!object(a) || Object.keys(a).length !== 6 || !Array.isArray(a.contracts) ||
      a.contracts.length !== ids.length || !ids.every((id, i) => a.contracts[i] === id) ||
      !u32(a.from) || !a.from || !u32(a.through) || a.through < a.from ||
      !object(a.market) || !object(a.jobs) || !Array.isArray(a.rents)) return false;
  for (const [key, tx] of Object.entries(a.market)) {
    const id = /^(?:channel|sub)(0|[1-9]\d{0,19})$/.exec(key);
    if (!id || BigInt(id[1]) > 0xffffffffffffffffn || !hash(tx)) return false;
  }
  if (!Object.entries(a.jobs).every(([id, tx]) => hash(id) && hash(tx))) return false;
  const seen = new Set<string>();
  for (const r of a.rents) {
    if (!object(r) || Object.keys(r).length !== 5 || !address(r.owner) || !address(r.who) ||
        !u32(r.n) || !u32(r.k) || !hash(r.tx) || seen.has(rentalKey(r))) return false;
    seen.add(rentalKey(r));
  }
  return true;
}

/** A rental has a single ledger key even if a server lists it before its real event. */
export function combine(prior: Archive | null, next: Archive): Archive {
  if (!prior) return next;
  const rents = new Map(prior.rents.map((r) => [rentalKey(r), r]));
  for (const r of next.rents) rents.set(rentalKey(r), r);
  return {
    contracts: next.contracts, from: prior.from,
    through: prior.through + 1 === next.from ? next.through : prior.through,
    market: { ...prior.market, ...next.market }, jobs: { ...prior.jobs, ...next.jobs }, rents: [...rents.values()],
  };
}

/** A page may be empty even when more ledgers remain. Stop at the server's cursor,
 * never infer coverage from the number of events. One scan serves every agent. */
async function range(c: Jari, from: number, through: number): Promise<Archive> {
  const contracts = venues(c);
  const out: Archive = { contracts, from, through: from - 1, market: {}, jobs: {}, rents: [] };
  const topics = [["channel", "settle", "*"], ["sub", "claim", "*"], ["court", "end", "*", "*"], ["gain", "settle", "*", "*"]]
    .map((path) => path.map((t) => t === "*" ? t : sv.symbol(t).toXDR("base64")));
  const filters = [{ type: "contract" as const, contractIds: contracts, topics }];
  let cursor: string | undefined;
  for (let i = 0; i < 30 && out.through < through; i++) {
    const page = await c.chain.server.getEvents({ filters, ...(cursor ? { cursor } : { startLedger: from, endLedger: through + 1 }), limit: 1000 });
    for (const e of page.events) {
      if (e.ledger < from || e.ledger > through) continue;
      const id = e.contractId?.toString();
      const [kind, , key, n] = e.topic.map(native);
      const data = native(e.value);
      if (id === c.market.id && (kind === "sub" || (kind === "channel" && paidAmount(data.delta)))) out.market[kind + key] = e.txHash;
      if (id === c.court?.id && kind === "court" && paidAmount(data[2])) out.jobs[hex(key)!] = e.txHash;
      if (id === c.gain?.id && kind === "gain" && data[2]) out.rents.push({ owner: key, n, who: data[0], k: data[1], tx: e.txHash });
    }
    if (!page.cursor || page.cursor === cursor) break;
    cursor = page.cursor;
    // A full page might stop part way through its last ledger.
    const ledger = Number(BigInt(cursor.split("-")[0]) >> 32n);
    out.through = Math.min(through, page.latestLedger, ledger - (page.events.length === 1000 ? 1 : 0));
  }
  return out;
}

/** RPC scans at most 10,000 ledgers per request. Commit ranges in ledger order,
 * stopping at the first hole even when a later request already succeeded. */
export async function settlements(c: Jari, from: number, through: number): Promise<Archive> {
  const out: Archive = { contracts: venues(c), from, through: from - 1, market: {}, jobs: {}, rents: [] };
  const size = 10_000;
  for (let start = from; start <= through; start += 3 * size) {
    const batch = [];
    for (let lo = start; lo <= through && batch.length < 3; lo += size) {
      batch.push(range(c, lo, Math.min(through, lo + size - 1)).catch(() => null));
    }
    for (const part of await Promise.all(batch)) {
      if (!part) return out;
      Object.assign(out.market, part.market);
      Object.assign(out.jobs, part.jobs);
      out.rents.push(...part.rents);
      out.through = part.through;
      if (part.through < Math.min(through, part.from + size - 1)) return out;
    }
  }
  return out;
}

/** Writers must either cover the entire interval or leave the last file alone. */
export async function advanceArchive(c: Jari, prior: Archive | null): Promise<Archive> {
  if (prior && !validArchive(c, prior)) throw new Error("The saved settlements do not match this deployment.");
  const { oldestLedger, latestLedger } = await c.chain.server.getHealth();
  // A rebuild without a checkpoint can attest only to the retained window.
  const from = prior ? prior.through + 1 : Math.max(oldestLedger, c.deployment.contracts.market.deployLedger);
  if (from < oldestLedger) throw new Error(`RPC no longer has ledger ${from}. Its history starts at ${oldestLedger}.`);
  if (prior && prior.through === latestLedger) return prior;
  if (from > latestLedger) throw new Error("RPC is behind the settlement list.");
  const next = await settlements(c, from, latestLedger);
  if (next.through !== latestLedger) throw new Error(`The scan reached ledger ${next.through} of ${latestLedger}.`);
  const result = combine(prior, next);
  if (!validArchive(c, result)) throw new Error("The settlement list is invalid for this deployment.");
  return result;
}
