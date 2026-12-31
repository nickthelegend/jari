/** Keep public transaction identifiers, never the job text, credentials or signed envelope. */
export type PurchaseKind = "seat" | "gain" | "start" | "place" | "limit" | { job: string };
export interface Pending {
  kind: PurchaseKind;
  hashes: string[];
  until: number;
}
export const pendingKey = (wallet: string, path: string) => `jari.pending.v1/${wallet}/${path}`;
export function pending(key: string): Pending | null {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null");
  } catch {
    return null;
  }
}

export const changed = "jari-payment";
const active = new Map<string, Pending>();
export const recovering = (key: string) => active.has(key) ? null : pending(key);

/** A retry by this same SDK call can replace a rejected transaction. Another
 * page must wait for the ledger before offering a new purchase. */
export function journal(key: string, kind: PurchaseKind, signal: AbortSignal) {
  let mine: Pending | undefined;
  function release(known = false) {
    if (!mine || active.get(key) !== mine) return;
    active.delete(key);
    if (known) clearPending(key, mine);
    window.dispatchEvent(new Event(changed));
  }
  signal.addEventListener("abort", () => release(), { once: true });
  return {
    beforeSend(hashes: string[], until: number) {
      signal.throwIfAborted();
      const previous = pending(key);
      if (previous && previous.hashes[0] !== mine?.hashes[0]) throw new Error("Checking your payment");
      mine = { kind, hashes, until };
      try {
        localStorage.setItem(key, JSON.stringify(mine));
      } catch {
        throw new Error("Allow browser storage to protect your payment.");
      }
      active.set(key, mine);
    },
    release,
  };
}

export function clearPending(key: string, attempt: Pending) {
  if (pending(key)?.hashes[0] === attempt.hashes[0]) localStorage.removeItem(key);
}

type Result = { status: string; latestLedgerCloseTime: number; oldestLedgerCloseTime?: number } | null;
export function verdict(results: Result[], until: number) {
  if (results.some((r) => r?.status === "SUCCESS")) return "paid";
  if (results.some((r) => r?.status === "FAILED")) return "failed";
  // A missing hash before expiry or an unavailable RPC proves nothing.
  if (!results.length || !results.every((r) => r?.status === "NOT_FOUND" && r.latestLedgerCloseTime > until + 20)) return "waiting";
  // The signed transaction lasts 120 seconds. A lookup beyond RPC retention
  // can rule out a future charge, but cannot rule out a past payment.
  return results.some((r) => (r?.oldestLedgerCloseTime ?? 0) > until - 120) ? "unknown" : "expired";
}
