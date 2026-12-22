/**
 * Every step a new visitor, a new owner and a new agent take, at storage prices far above today's. The step costs are
 * the network's own, from `pnpm costs` on Dec 22 2026 with 1 KB for 30 days at 126 test XLM; storage is nearly all of
 * them, so they grow with its price. A wallet starts with the faucet's 10,000 and may be topped up four times, ever.
 */
import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { FEE_LIMIT, FEE_MARGIN, feeFor, topUpsFor } from "../../src/index.js";
import walked from "../fixtures/visitor-walk.json";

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

// ---------------------------------------------------------------- the same, from real transactions
type Name = keyof typeof walked.steps;
const REAL: [Name, string][] = [
  ["usdc", "Buy test USDC"],
  ["rent", "Rent a trading agent"],
  ["start", "Start a split"],
  ["join", "Join it"],
  ["join last", "Join as the last one, which starts the subscription"],
  ["cancel", "Vote to cancel, the vote that decides"],
  ["take", "Take your share"],
  ["commit", "An agent seals a call"],
  ["reveal", "An agent opens a call"],
];
/** What a recorded step costs at another storage price: its rent follows the price, the rest of its fee doesn't. */
const at = (name: Name, price: number) => {
  const s = walked.steps[name];
  return feeFor(BigInt(Math.round(s.charged - s.rent + (s.rent * price) / s.kb30)));
};
const cell = (name: Name, price: number) => {
  const { cost, resource } = at(name, price);
  const xlm = Number(cost) / 1e7;
  return `${xlm < 0.01 ? "under 0.01" : xlm < 1 ? xlm.toFixed(2) : xlm < 10 ? xlm.toFixed(1) : Math.round(xlm).toLocaleString("en-US")}${resource > FEE_LIMIT ? " (bump)" : ""}`;
};
/** The rows of the table in TESTING.md. */
const row = ([name, what]: [Name, string]) => `| ${what} | ${cell(name, 0.2)} | ${cell(name, walked.steps[name].kb30)} | ${[500, 1_500, 4_000].map((p) => cell(name, p)).join(" | ")} | [`;

describe("the steps of a real visit, on a dearer day", () => {
  it("a step's rent follows the price: the same step, half an hour apart", () => {
    // starting a split at 18:12:42 UTC, when 1 KB cost 180.061 (09a56f1f…)
    const { rent, kb30 } = walked.steps.start;
    expect((rent / kb30) * 180.061).toBeCloseTo(157_554_471, -5);
  });
  it("everything a trading agent does for a call is free of rent", () => {
    for (const s of [walked.steps.commit, walked.steps.reveal]) expect(s).toMatchObject({ rent: 0 });
  });
  it.each([500, 1_500, 4_000])("at %i XLM per KB one wallet can take every step on the faucet's first 10,000", (price) => {
    const all = REAL.reduce((n, [name]) => n + at(name, price).resource, 0n);
    expect(topUpsFor(all - 99_900_000_000n)).toBe(0);
  });
  it("above that the faucet's top-ups carry it: one at 16,000, three at 60,000, and no more than four", () => {
    const more = (price: number) => topUpsFor(at("join last", price).resource - 99_900_000_000n);
    expect([15_000, 16_000, 60_000, 100_000].map(more)).toEqual([0, 1, 3, undefined]);
  });
  it("is the table in TESTING.md", () => {
    const doc = readFileSync(new URL("../../../../TESTING.md", import.meta.url), "utf8");
    for (const r of REAL) expect(doc).toContain(row(r) + walked.steps[r[0]].hash.slice(0, 8));
  });
});
if (process.env.PRINT_TABLE) console.log(REAL.map((r) => `${row(r)}${walked.steps[r[0]].hash.slice(0, 8)}](https://stellar.expert/explorer/testnet/tx/${walked.steps[r[0]].hash}) |`).join("\n")); // to renew TESTING.md

describe("every write goes one way", () => {
  it("only three files hand a transaction to the network: the fee bump, the top-up, and the one that puts a refusal on chain", () => {
    const root = new URL("../../../", import.meta.url).pathname;
    const found: string[] = [];
    const look = (dir: string) => {
      for (const e of readdirSync(dir, { withFileTypes: true }))
        if (e.isDirectory()) look(`${dir}/${e.name}`);
        else if (/\.tsx?$/.test(e.name) && /\.(sendTransaction|submitTransaction|sendAsyncTransaction)\(/.test(readFileSync(`${dir}/${e.name}`, "utf8"))) found.push(`${dir}/${e.name}`.slice(decodeURIComponent(root).length));
    };
    for (const p of ["agent", "cli", "mcp", "node", "pay", "sdk", "solver-sdk", "trader", "web"]) look(`${decodeURIComponent(root)}${p}/src`);
    expect(found.sort()).toEqual(["sdk/src/fee-bump.ts", "sdk/src/top-up.ts", "sdk/src/tx.ts"]);
  });
});
