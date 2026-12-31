import { afterEach, expect, it, vi } from "vitest";
import { clearPending, journal, pending, pendingKey, recovering, verdict } from "../../src/data/pending";

afterEach(() => vi.unstubAllGlobals());

it("keeps interrupted hashes by wallet and route and guards against a stale cleanup", () => {
  const data = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (k: string) => data.get(k), setItem: (k: string, v: string) => data.set(k, v), removeItem: (k: string) => data.delete(k) });
  vi.stubGlobal("window", new EventTarget());
  const key = pendingKey("a", "/work");
  const page = new AbortController();
  const a = journal(key, "seat", page.signal);
  a.beforeSend(["outer", "inner"], 100);
  const previous = pending(key)!;
  expect(pending(pendingKey("b", "/work"))).toBeNull();
  expect(recovering(key)).toBeNull();
  a.beforeSend(["new"], 200);
  page.abort();
  clearPending(key, previous);
  expect(recovering(key)?.hashes).toEqual(["new"]);
  expect(() => journal(key, "seat", new AbortController().signal).beforeSend(["next"], 300)).toThrow("Checking your payment");
  clearPending(key, recovering(key)!);
  expect(pending(key)).toBeNull();
});
it("waits for all missing hashes past the ledger deadline and accepts either confirmed hash", () => {
  const missing = { status: "NOT_FOUND", latestLedgerCloseTime: 121 };
  expect(verdict([missing, null], 100)).toBe("waiting");
  expect(verdict([missing], 101)).toBe("waiting");
  expect(verdict([{ ...missing, latestLedgerCloseTime: 321 }], 300)).toBe("expired");
  expect(verdict([{ ...missing, latestLedgerCloseTime: 321, oldestLedgerCloseTime: 210 }], 300)).toBe("unknown");
  expect(verdict([missing, { ...missing, status: "SUCCESS" }], 100)).toBe("paid");
  expect(verdict([{ ...missing, status: "FAILED" }], 100)).toBe("failed");
});
