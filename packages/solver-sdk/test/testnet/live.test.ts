/** Live testnet, read-only: the pair graph, the router and the recorded settles. */
import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { scValToNative } from "@stellar/stellar-sdk";
import { Chain, IntentsClient, TESTNET, sv } from "@pumasi/sdk";
import { PairGraph, enumeratePaths, pathForTokens, rankPaths, routerAmountsOut, type Path } from "../../src/index.js";

const chain = new Chain();
const USDC = TESTNET.usdc.sac;
const XLM = TESTNET.xlm;
const g = new PairGraph(chain.server, TESTNET.soroswap.factory);

async function routerVsMath(path: Path, amount: bigint) {
  const tokens = [path.hops[0].tokenIn, ...path.hops.map((h) => h.tokenOut)];
  const pairs = path.hops.map((h) => h.pair);
  for (let attempt = 0; attempt < 4; attempt++) {
    await g.refresh(pairs);
    const before = pairs.map((p) => g.pairs.get(p)!.lastModified).join();
    const router = await chain.read(TESTNET.soroswap.router, "router_get_amounts_out", [sv.i128(amount), sv.addresses(tokens)], (v) => (scValToNative(v) as bigint[]).map(BigInt));
    const hops = path.hops.map((h) => {
      const p = g.pairs.get(h.pair)!;
      return h.tokenIn === p.token0 ? { rIn: p.reserve0, rOut: p.reserve1 } : { rIn: p.reserve1, rOut: p.reserve0 };
    });
    const mine = routerAmountsOut(amount, hops);
    await g.refresh(pairs);
    if (pairs.map((p) => g.pairs.get(p)!.lastModified).join() === before) return { router, mine };
  }
  throw new Error("reserves kept moving between reads");
}

describe("live Soroswap graph", () => {
  it("loads every pair the factory lists from ledger entries", async () => {
    await g.load(true);
    expect(g.pairs.size).toBeGreaterThan(1000);
    expect(g.pairFor(USDC, XLM)?.pair).toBe("CCBX3NZTCQLQFSPG7HBOKL4P2RVPOPVFHDNRTOSCCJWBTPL2GHEH7RQS");
  }, 120_000);
  it("router_get_amounts_out equals our math on 1-, 2- and 3-hop paths, now", async () => {
    const ranked = rankPaths(g, enumeratePaths(g, USDC, XLM, 3), 50_000_000n);
    const paths = [pathForTokens(g, [USDC, XLM])!, ranked.find((r) => r.path.hops.length === 2)!.path, ranked.find((r) => r.path.hops.length === 3)!.path];
    for (const path of paths) {
      for (const amount of [1_000_000n, 50_000_000n]) {
        const { router, mine } = await routerVsMath(path, amount);
        expect(mine.map(String)).toEqual(router.map(String));
      }
    }
  }, 120_000);
});

describe("recorded settles", () => {
  const dep = JSON.parse(readFileSync(new URL("../../../../deployments/testnet.json", import.meta.url), "utf8"));
  const intents = new IntentsClient(chain, dep.contracts.intents.contract);
  const runsDir = new URL("../../../../runs/", import.meta.url);
  const runs = readdirSync(runsDir).filter((f) => f.startsWith("hero-")).map((f) => JSON.parse(readFileSync(new URL(f, runsDir), "utf8")));
  it("the plan each winning solver settled with predicted the on-chain `delivered` to the stroop", async () => {
    let n = 0;
    for (const r of runs)
      for (const part of [r.partA, r.partB]) {
        if (!part?.settleTx) continue;
        const i = await intents.intent(BigInt(part.intentId));
        const planned = part.legs.reduce((a: bigint, l: any) => a + BigInt(l.expectedOut), 0n);
        expect(i.delivered).toBe(planned);
        n++;
      }
    expect(n).toBeGreaterThanOrEqual(2);
  }, 60_000);
});
