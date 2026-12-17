/**
 * Captures the solver-sdk fixtures from testnet (read-only):
 *  - graph-snapshot.json: every Soroswap pair (tokens + reserves) and the ledger it was read at;
 *  - router-cases.json: router_get_amounts_out for several paths and amounts, each
 *    kept only if the reserves of its pairs did not change between our read and the router's.
 *
 *   pnpm --filter @pumasi/solver-sdk fixtures
 */
import { writeFileSync } from "node:fs";
import { scValToNative } from "@stellar/stellar-sdk";
import { Chain, TESTNET, sv } from "@pumasi/sdk";
import { PairGraph, enumeratePaths, pathForTokens, rankPaths } from "../src/index.js";

const chain = new Chain({ readAccount: "GAURBHL4NWIORDYGNHYLXOUIRHRQDJUY7KF27TVYBPGNBH7WKIE2SYTU" });
const g = await new PairGraph(chain.server, TESTNET.soroswap.factory).load(true);
const USDC = TESTNET.usdc.sac;
const XLM = TESTNET.xlm;
const out = (n: string, v: unknown) => writeFileSync(new URL(`./fixtures/${n}`, import.meta.url), JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x), 1) + "\n");

out("graph-snapshot.json", { note: "Every Soroswap testnet pair read from ledger entries (factory PairAddressesNIndexed + pair instance storage).", ...g.snapshot() });

const direct = pathForTokens(g, [USDC, XLM])!;
const all3 = enumeratePaths(g, USDC, XLM, 3);
const ranked = rankPaths(g, all3, 50_000_000n);
const picks = [direct, ranked[0].path, ...ranked.filter((r) => r.path.hops.length === 3).slice(0, 2).map((r) => r.path), ...ranked.slice(5, 7).map((r) => r.path)];
const cases: any[] = [];
for (const path of picks) {
  const tokens = [path.hops[0].tokenIn, ...path.hops.map((h) => h.tokenOut)];
  for (const amount of [10_000n, 1_000_000n, 50_000_000n, 1_000_000_000n]) {
    const pairs = path.hops.map((h) => h.pair);
    const before = pairs.map((p) => g.pairs.get(p)!.lastModified);
    let res: bigint[];
    try {
      res = await chain.read(TESTNET.soroswap.router, "router_get_amounts_out", [sv.i128(amount), sv.addresses(tokens)], (v) => (scValToNative(v) as bigint[]).map(BigInt));
    } catch (e) {
      // the router refuses amounts that round to 0 on some hop (Error(Contract, #512)); not a case for exact math
      console.log(`router refused ${amount} on a ${pairs.length}-hop path: ${(e as Error).message.split(":").pop()}`);
      continue;
    }
    await g.refresh(pairs);
    const after = pairs.map((p) => g.pairs.get(p)!.lastModified);
    if (before.join() !== after.join()) {
      console.log("reserves moved, skipping one case");
      continue;
    }
    cases.push({
      tokens,
      pairs,
      amountIn: amount,
      reserves: pairs.map((p) => ({ pair: p, token0: g.pairs.get(p)!.token0, reserve0: g.pairs.get(p)!.reserve0, reserve1: g.pairs.get(p)!.reserve1, lastModified: g.pairs.get(p)!.lastModified })),
      routerAmountsOut: res,
    });
  }
}
out("router-cases.json", { note: "Soroswap router_get_amounts_out (simulated on testnet) with the reserves of every pair on the path, unchanged between the two reads.", router: TESTNET.soroswap.router, ledger: g.ledger, cases });
console.log(`snapshot: ${g.pairs.size} pairs at ledger ${g.ledger}; ${cases.length} router cases`);
