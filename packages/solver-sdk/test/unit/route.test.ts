import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { rpc } from "@stellar/stellar-sdk";
import { MAX_HOPS, MAX_LEGS, PairGraph, enumeratePaths, evaluate, pairAmountOut, pathForTokens, plan, splitLegs, toPlan } from "../../src/index.js";

const snap = JSON.parse(readFileSync(new URL("../fixtures/graph-snapshot.json", import.meta.url), "utf8"));
const server = new rpc.Server("https://soroban-testnet.stellar.org"); // never called: graphs come from fixtures
const g = PairGraph.fromSnapshot(server, snap);
const USDC = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";
const XLM = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
const AMT = 50_000_000n;

describe(`route search on the testnet graph (snapshot at ledger ${snap.ledger}, ${snap.pairs.length} pairs)`, () => {
  const direct = plan(g, "direct", USDC, XLM, AMT, [USDC, XLM]);
  const split = plan(g, "split", USDC, XLM, AMT, [USDC, XLM]);
  const graph = plan(g, "graph", USDC, XLM, AMT, [USDC, XLM]);

  it("direct = one leg over the reference path, exact contract math", () => {
    const p = g.pairFor(USDC, XLM)!;
    const [rIn, rOut] = p.token0 === USDC ? [p.reserve0, p.reserve1] : [p.reserve1, p.reserve0];
    expect(direct.legs).toHaveLength(1);
    expect(direct.legs[0].pairs).toEqual([p.pair]);
    expect(direct.expectedOut).toBe(pairAmountOut(AMT, rIn, rOut));
  });
  it("graph >= split >= direct", () => {
    expect(split.expectedOut).toBeGreaterThanOrEqual(direct.expectedOut);
    expect(graph.expectedOut).toBeGreaterThanOrEqual(split.expectedOut);
  });
  for (const [name, p] of [["direct", direct], ["split", split], ["graph", graph]] as const) {
    it(`${name}: legs add up to amount_in, <= ${MAX_LEGS} legs, <= ${MAX_HOPS} hops, every leg ends at XLM`, () => {
      expect(p.legs.reduce((a, l) => a + l.amountIn, 0n)).toBe(AMT);
      expect(p.legs.length).toBeLessThanOrEqual(MAX_LEGS);
      for (const l of p.legs) {
        expect(l.pairs.length).toBeGreaterThan(0);
        expect(l.pairs.length).toBeLessThanOrEqual(MAX_HOPS);
        expect(l.tokens[0]).toBe(USDC);
        expect(l.tokens[l.tokens.length - 1]).toBe(XLM);
      }
      expect(p.legs.reduce((a, l) => a + l.expectedOut, 0n)).toBe(p.expectedOut);
    });
  }
  it("enumerated paths are simple and within 3 hops", () => {
    const paths = enumeratePaths(g, USDC, XLM, 3);
    expect(paths.length).toBeGreaterThan(1);
    for (const path of paths) {
      const toks = [path.hops[0].tokenIn, ...path.hops.map((h) => h.tokenOut)];
      expect(new Set(toks).size).toBe(toks.length);
      expect(path.hops.length).toBeLessThanOrEqual(3);
    }
  });
});

// A tiny synthetic graph where splitting must win and legs share a pair.
function tiny(): PairGraph {
  const A = USDC, B = XLM, C = "CCUUDM434BMZMYWYDITHFXHDMIVTGGD6T2I5UKNX5BSLXLW7HVR4MCGZ";
  return PairGraph.fromSnapshot(server, {
    factory: "x",
    ledger: 1,
    takenAt: "",
    pairs: [
      { index: 0, pair: "P_AB", token0: A, token1: B, reserve0: 1_000_000_000n, reserve1: 1_000_000_000n, lastModified: 1 },
      { index: 1, pair: "P_AC", token0: A, token1: C, reserve0: 1_000_000_000n, reserve1: 1_000_000_000n, lastModified: 1 },
      { index: 2, pair: "P_CB", token0: C, token1: B, reserve0: 1_000_000_000n, reserve1: 1_000_000_000n, lastModified: 1 },
    ] as any,
  });
}

describe("split legs (synthetic graph)", () => {
  const t = tiny();
  it("a large order splits over two routes and beats the best single route", () => {
    const amount = 500_000_000n;
    const p = plan(t, "graph", USDC, XLM, amount, [USDC, XLM]);
    const single = toPlan(t, [{ amountIn: amount, path: pathForTokens(t, [USDC, XLM])! }]);
    expect(p.legs.length).toBe(2);
    expect(p.expectedOut).toBeGreaterThan(single.expectedOut);
  });
  it("legs that share a pair are evaluated in order, the second seeing the first's swap", () => {
    const path = pathForTokens(t, [USDC, XLM])!;
    const both = evaluate(t, [{ amountIn: 100_000_000n, path }, { amountIn: 100_000_000n, path }]);
    expect(both.outs[1]).toBeLessThan(both.outs[0]);
    const once = evaluate(t, [{ amountIn: 200_000_000n, path }]);
    // two sequential swaps through one pair pay the fee twice on the same curve: within a few stroops of one swap
    expect(both.total).toBeLessThanOrEqual(once.total + 2n);
  });
  it("small orders stay on one leg", () => {
    expect(splitLegs(t, [pathForTokens(t, [USDC, XLM])!], 1_000n).legs).toHaveLength(1);
  });
});
