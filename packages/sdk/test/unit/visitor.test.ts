/**
 * Every step a new visitor, a new owner and a new agent take, at storage prices far above today's. The step costs are
 * the network's own, from `pnpm costs` on Dec 22 2026 with 1 KB for 30 days at 126 test XLM; storage is nearly all of
 * them, so they grow with its price. A wallet starts with the faucet's 10,000 and may be topped up four times, ever.
 */
import { describe, expect, it } from "vitest";
import { FEE_MARGIN, topUpsFor } from "../../src/index.js";

const PRICE = 126;
const COST = { limit: 114, subscribe: 87, listed: 106, plan: 90, budget: 104, note: 0.01 };
const JOURNEYS: Record<string, (keyof typeof COST)[]> = {
  "a person who asks once, then takes a seat and rates it": ["limit", "subscribe", "note"],
  "a person who tries all three agents both ways": ["limit", "limit", "limit", "subscribe", "subscribe", "subscribe"],
  "an owner with three agents": ["listed", "plan", "plan", "plan", "plan", "plan", "plan"],
  "someone who gives their AI agent a budget": ["budget"],
  "that agent, asking three others": ["limit", "limit", "limit"],
};
const xlm = (n: number) => BigInt(Math.round(n * 1e7));
/** What `Chain.submit` does before each step: enough for the step and its margin, or top-ups first. */
function walk(steps: (keyof typeof COST)[], price: number) {
  let have = xlm(9_990);
  let used = 0;
  for (const s of steps) {
    const cost = xlm((COST[s] * price) / PRICE);
    const need = (cost * (100n + FEE_MARGIN)) / 100n;
    if (need > have) {
      const n = topUpsFor(need - have, used);
      if (n === undefined) return { stuckAt: s, used };
      used += n;
      have += BigInt(n) * 99_990_000_000n;
    }
    have -= cost;
  }
  return { used };
}

describe("a new wallet gets through", () => {
  it.each([500, 1_500, 4_000].flatMap((price) => Object.keys(JOURNEYS).map((who) => [price, who] as const)))("at %i XLM per KB: %s", (price, who) => {
    const got = walk(JOURNEYS[who], price);
    expect(got).not.toHaveProperty("stuckAt");
    expect(got.used).toBeLessThanOrEqual(4);
  });
  it("needs no top-up at today's price, and says when a price is out of reach", () => {
    for (const steps of Object.values(JOURNEYS)) expect(walk(steps, PRICE)).toEqual({ used: 0 });
    expect(walk(["limit"], 60_000)).toEqual({ stuckAt: "limit", used: 0 });
  });
});
