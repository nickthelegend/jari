import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { pairAmountOut, routerAmountOut, routerAmountsOut } from "../../src/index.js";

// router_get_amounts_out simulated on testnet, with the reserves it saw (fixture ledger in the file)
const fx = JSON.parse(readFileSync(new URL("../fixtures/router-cases.json", import.meta.url), "utf8"));

describe("Soroswap math against the real router (testnet fixture)", () => {
  it(`has ${fx.cases.length} recorded cases over 1-3 hop paths`, () => {
    expect(fx.cases.length).toBeGreaterThanOrEqual(12);
    expect(new Set(fx.cases.map((c: any) => c.pairs.length))).toEqual(new Set([1, 2, 3]));
  });
  for (const c of fx.cases) {
    it(`${c.pairs.length}-hop, amount ${c.amountIn}: routerAmountsOut equals router_get_amounts_out to the stroop`, () => {
      const hops = c.reserves.map((r: any, i: number) => {
        const zeroIn = c.tokens[i] === r.token0;
        const r0 = BigInt(r.reserve0), r1 = BigInt(r.reserve1);
        return zeroIn ? { rIn: r0, rOut: r1 } : { rIn: r1, rOut: r0 };
      });
      expect(routerAmountsOut(BigInt(c.amountIn), hops).map(String)).toEqual(c.routerAmountsOut.map(String));
    });
  }
});

describe("pairAmountOut (the intents contract's per-hop formula)", () => {
  const cases: [bigint, bigint, bigint][] = [
    [50_000_000n, 9_864_085_825_240n, 16_739_912_122_106n],
    [1n, 1_000n, 1_000n],
    [999n, 1_000_000n, 3n],
    [10_000_000n, 10_000_000n, 10_000_000n],
    [123_456_789n, 987_654_321n, 555_555_555_555n],
  ];
  for (const [a, rIn, rOut] of cases) {
    it(`in ${a}, reserves ${rIn}/${rOut}: <= the 997/1000 value, passes the pair's K check, one more stroop would not`, () => {
      const lib = (a * 997n * rOut) / (rIn * 1000n + a * 997n);
      const out = pairAmountOut(a, rIn, rOut);
      expect(out).toBeLessThanOrEqual(lib);
      const fee = (a * 3n + 999n) / 1000n;
      expect((rIn + a - fee) * (rOut - out)).toBeGreaterThanOrEqual(rIn * rOut);
      // one more stroop out would break K (or it is already the 997/1000 cap)
      if (out < lib) expect((rIn + a - fee) * (rOut - out - 1n)).toBeLessThan(rIn * rOut);
    });
  }
  it("never pays more than the router quotes for the same hop (the router's ceil fee is the K-check fee)", () => {
    for (const [a, rIn, rOut] of cases) expect(pairAmountOut(a, rIn, rOut)).toBeGreaterThanOrEqual(routerAmountOut(a, rIn, rOut));
  });
  it("returns 0 for empty input or reserves", () => {
    expect(pairAmountOut(0n, 1n, 1n)).toBe(0n);
    expect(pairAmountOut(5n, 0n, 1n)).toBe(0n);
    expect(routerAmountOut(5n, 1n, 0n)).toBe(0n);
  });
});
