/** Page lifecycle only. No RPC or chain simulation. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PaymentPage } from "../../src/data/paymentPage";

beforeEach(() => {
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("document", Object.assign(new EventTarget(), { visibilityState: "visible" }));
  vi.stubGlobal("location", { pathname: "/team" });
  vi.stubGlobal("navigator", { onLine: true });
});
afterEach(() => vi.unstubAllGlobals());

it("does not queue an offline click for reconnect", () => {
  const stopped = vi.fn();
  const p = new PaymentPage(() => {}, stopped);
  vi.stubGlobal("navigator", { onLine: false });
  expect(() => p.check()).toThrow("You're offline. Nothing was paid.");
  vi.stubGlobal("navigator", { onLine: true });
  window.dispatchEvent(new Event("online"));
  expect(() => p.check(["later"])).toThrow();
  expect(p.hashes.size).toBe(0);
  expect(stopped).toHaveBeenCalledOnce();
});
it.each(["offline", "pagehide", "route"])("stops permanently on %s, even mid-preparation", (event) => {
  const p = new PaymentPage(() => {}, () => {});
  p.check();
  if (event === "route") location.pathname = "/agents";
  else window.dispatchEvent(new Event(event));
  window.dispatchEvent(new Event("online"));
  expect(() => p.check(["later"])).toThrow();
  expect(p.hashes.size).toBe(0);
});
it("goes on while the visitor looks at another tab", () => {
  const stopped = vi.fn();
  const p = new PaymentPage(() => {}, stopped);
  Object.assign(document, { visibilityState: "hidden" });
  document.dispatchEvent(new Event("visibilitychange"));
  p.check(["sent"]);
  expect([...p.hashes]).toEqual(["sent"]);
  expect(stopped).not.toHaveBeenCalled();
});
it("never claims nothing moved once a transaction might have been sent", () => {
  const p = new PaymentPage(() => {}, () => {});
  p.check(["submitted"]);
  window.dispatchEvent(new Event("offline"));
  expect(() => p.check()).toThrow("Payment status unknown");
  expect([...p.hashes]).toEqual(["submitted"]);
});

import { interruptedCost, type Limit } from "../../src/data/seat";
it("separates a signature for one answer from a whole limit's settlement", () => {
  const t = { cost: "10000", limit: "1" };
  expect(interruptedCost(t, { channel: "1" } as Limit)).toBe("0.001 USDC signed for this answer. Limit still open.");
  expect(interruptedCost(t, { closed: { paid: "30000", back: "470000" } } as Limit)).toContain("Limit settled: 0.003 USDC. Refunded: 0.047 USDC.");
});
it("forgets a confirmed send before a later interruption", () => {
  const page = new PaymentPage(() => {}, () => {});
  page.check(["settled"]);
  page.shown();
  page.committed = true;
  page.stop(true);
  expect(page.signal.reason.message).not.toContain("unknown");
});
