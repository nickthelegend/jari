/**
 * Horizon strict-send quotes. The raw response body is kept byte for byte:
 * its sha256 is the `quote_hash` a swap intent puts on chain, so anyone can
 * re-hash the stored JSON and compare.
 */
import { hash } from "@stellar/stellar-sdk";
import { TESTNET } from "./network.js";
import { toUnits } from "./network.js";
import { ANSWER_MS, patient } from "./tx.js";

export type HorizonAsset = "native" | { code: string; issuer: string };

export interface StrictSendQuote {
  /** Best destination amount over every path Horizon returned, in 7-decimal units. */
  destAmount: bigint;
  /** Intermediate assets of the best path ("native" or CODE:ISSUER). */
  path: string[];
  /** The exact response body. */
  raw: string;
  /** sha256(raw), hex. */
  sha256: string;
  url: string;
  fetchedAt: string;
  /** Number of paths Horizon returned. */
  paths: number;
}

function assetParams(prefix: string, a: HorizonAsset): Record<string, string> {
  if (a === "native") return { [`${prefix}_asset_type`]: "native" };
  const type = a.code.length <= 4 ? "credit_alphanum4" : "credit_alphanum12";
  return { [`${prefix}_asset_type`]: type, [`${prefix}_asset_code`]: a.code, [`${prefix}_asset_issuer`]: a.issuer };
}

function assetString(a: { asset_type: string; asset_code?: string; asset_issuer?: string }): string {
  return a.asset_type === "native" ? "native" : `${a.asset_code}:${a.asset_issuer}`;
}

export function sha256Hex(data: string | Uint8Array): string {
  return Buffer.from(hash(Buffer.from(data))).toString("hex");
}

/** GET /paths/strict-send for exactly `amount` (7-decimal units) of `from`, into `to`. */
export async function strictSendQuote(from: HorizonAsset, amount: bigint, to: HorizonAsset, horizonUrl: string = TESTNET.horizonUrl): Promise<StrictSendQuote> {
  const whole = amount / 10_000_000n;
  const frac = (amount % 10_000_000n).toString().padStart(7, "0");
  const params = new URLSearchParams({ ...assetParams("source", from), source_amount: `${whole}.${frac}` });
  params.set("destination_assets", to === "native" ? "native" : `${to.code}:${to.issuer}`);
  const url = `${horizonUrl}/paths/strict-send?${params}`;
  return patient(async () => {
    const res = await fetch(url, { signal: AbortSignal.timeout(ANSWER_MS) });
    const raw = await res.text();
    if (!res.ok) throw new Error(`Horizon strict-send refused (HTTP ${res.status}): ${raw.slice(0, 300)}`);
    return parseStrictSend(raw, url);
  });
}

/** Pick the best path out of a raw strict-send response body. */
export function parseStrictSend(raw: string, url = ""): StrictSendQuote {
  const body = JSON.parse(raw) as { _embedded?: { records?: { destination_amount: string; path: any[] }[] } };
  const records = body._embedded?.records ?? [];
  if (!records.length) throw new Error(`Horizon returned no strict-send path${url ? " for " + url : ""}`);
  let best = records[0];
  for (const r of records) if (toUnits(r.destination_amount) > toUnits(best.destination_amount)) best = r;
  return {
    destAmount: toUnits(best.destination_amount),
    path: best.path.map(assetString),
    raw,
    sha256: sha256Hex(raw),
    url,
    fetchedAt: new Date().toISOString(),
    paths: records.length,
  };
}

/** Horizon /transactions/<hash>: { successful, ledger } or null when Horizon does not know it. */
export async function horizonTx(hashHex: string, horizonUrl: string = TESTNET.horizonUrl): Promise<{ successful: boolean; ledger: number; created_at: string; fee_charged: string } | null> {
  return patient(async () => {
    const res = await fetch(`${horizonUrl}/transactions/${hashHex}`, { signal: AbortSignal.timeout(ANSWER_MS) });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`Horizon /transactions/${hashHex}: HTTP ${res.status}`);
    return (await res.json()) as { successful: boolean; ledger: number; created_at: string; fee_charged: string };
  });
}
