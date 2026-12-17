/**
 * Route search and split legs over a PairGraph.
 *
 * A path is a list of pairs walked from token_in to token_out (1..=3 hops,
 * no token visited twice). `splitLegs` divides amount_in into chunks and
 * gives each chunk to the path with the best marginal output given the
 * reserves the earlier chunks already moved (legs run one after another in
 * the intents contract, and a pair shared by two legs sees the first leg's
 * swap). The final plan is re-evaluated leg by leg with the contract's exact
 * per-hop formula, so `expectedOut` is what `settle` will measure if the
 * reserves do not move in between.
 */
import { pairAmountOut } from "./math.js";
import type { PairGraph, PairState } from "./graph.js";

export interface Hop {
  pair: string;
  tokenIn: string;
  tokenOut: string;
}
export interface Path {
  hops: Hop[];
}
export interface PlannedLeg {
  amountIn: bigint;
  pairs: string[];
  tokens: string[];
  expectedOut: bigint;
}
export interface Plan {
  legs: PlannedLeg[];
  expectedOut: bigint;
  /** Reserve ledger the plan was computed at. */
  ledger: number;
}

export const MAX_HOPS = 3;
export const MAX_LEGS = 4;

type Reserves = Map<string, { r0: bigint; r1: bigint; t0: string }>;

function reservesOf(g: PairGraph): Reserves {
  const m: Reserves = new Map();
  for (const p of g.pairs.values()) m.set(p.pair, { r0: p.reserve0, r1: p.reserve1, t0: p.token0 });
  return m;
}

/** Output of `amount` through `path`, applying each hop to `res` when `apply` is set. */
export function walk(path: Path, amount: bigint, res: Reserves, apply = false): bigint {
  let a = amount;
  for (const h of path.hops) {
    const r = res.get(h.pair);
    if (!r) return 0n;
    const zeroIn = h.tokenIn === r.t0;
    const [rIn, rOut] = zeroIn ? [r.r0, r.r1] : [r.r1, r.r0];
    const out = pairAmountOut(a, rIn, rOut);
    if (apply) {
      if (zeroIn) res.set(h.pair, { ...r, r0: r.r0 + a, r1: r.r1 - out });
      else res.set(h.pair, { ...r, r1: r.r1 + a, r0: r.r0 - out });
    }
    a = out;
    if (a <= 0n) return 0n;
  }
  return a;
}

/** Every simple path from `from` to `to` with at most `maxHops` hops over pairs with liquidity. */
export function enumeratePaths(g: PairGraph, from: string, to: string, maxHops = MAX_HOPS): Path[] {
  const out: Path[] = [];
  const live = (p: PairState) => p.reserve0 > 0n && p.reserve1 > 0n;
  const dfs = (tok: string, hops: Hop[], seen: Set<string>) => {
    if (hops.length && tok === to) {
      out.push({ hops: [...hops] });
      return;
    }
    if (hops.length === maxHops) return;
    for (const p of g.byToken.get(tok) ?? []) {
      if (!live(p)) continue;
      const next = p.token0 === tok ? p.token1 : p.token0;
      if (seen.has(next)) continue;
      seen.add(next);
      hops.push({ pair: p.pair, tokenIn: tok, tokenOut: next });
      dfs(next, hops, seen);
      hops.pop();
      seen.delete(next);
    }
  };
  dfs(from, [], new Set([from]));
  return out;
}

/** Path through the given token list (e.g. an intent's ref_path), or null if a pair is missing. */
export function pathForTokens(g: PairGraph, tokens: string[]): Path | null {
  const hops: Hop[] = [];
  for (let i = 0; i + 1 < tokens.length; i++) {
    const p = g.pairFor(tokens[i], tokens[i + 1]);
    if (!p) return null;
    hops.push({ pair: p.pair, tokenIn: tokens[i], tokenOut: tokens[i + 1] });
  }
  return { hops };
}

/** Candidate paths ranked by output for the full amount (single path, current reserves). */
export function rankPaths(g: PairGraph, paths: Path[], amount: bigint): { path: Path; out: bigint }[] {
  const res = reservesOf(g);
  return paths.map((path) => ({ path, out: walk(path, amount, res) })).filter((x) => x.out > 0n).sort((a, b) => (b.out > a.out ? 1 : b.out < a.out ? -1 : 0));
}

/** Evaluate legs in order with the contract's formula, reserves carried between legs. */
export function evaluate(g: PairGraph, legs: { amountIn: bigint; path: Path }[]): { outs: bigint[]; total: bigint } {
  const res = reservesOf(g);
  const outs = legs.map((l) => walk(l.path, l.amountIn, res, true));
  return { outs, total: outs.reduce((a, b) => a + b, 0n) };
}

/**
 * Greedy split of `amount` over `candidates` in `chunks` pieces; at most
 * MAX_LEGS distinct paths are used. Returns the better of the split and the
 * best single path.
 */
export function splitLegs(g: PairGraph, candidates: Path[], amount: bigint, chunks = 20): Plan {
  if (!candidates.length) return { legs: [], expectedOut: 0n, ledger: g.ledger };
  const ranked = rankPaths(g, candidates, amount);
  if (!ranked.length) return { legs: [], expectedOut: 0n, ledger: g.ledger };
  const single = toPlan(g, [{ amountIn: amount, path: ranked[0].path }]);
  const pool = ranked.slice(0, 12).map((r) => r.path);
  const res = reservesOf(g);
  const alloc = new Map<number, bigint>();
  const n = BigInt(chunks);
  const base = amount / n;
  let rest = amount - base * n;
  for (let c = 0; c < chunks; c++) {
    const piece = base + (rest > 0n ? 1n : 0n);
    if (rest > 0n) rest -= 1n;
    if (piece <= 0n) continue;
    const used = [...alloc.keys()];
    let best = -1;
    let bestOut = -1n;
    for (let i = 0; i < pool.length; i++) {
      if (!alloc.has(i) && used.length >= MAX_LEGS) continue;
      const o = walk(pool[i], piece, res);
      if (o > bestOut) {
        bestOut = o;
        best = i;
      }
    }
    if (best < 0 || bestOut <= 0n) return single;
    walk(pool[best], piece, res, true);
    alloc.set(best, (alloc.get(best) ?? 0n) + piece);
  }
  const split = toPlan(g, [...alloc.entries()].map(([i, a]) => ({ amountIn: a, path: pool[i] })));
  return split.expectedOut > single.expectedOut ? split : single;
}

export function toPlan(g: PairGraph, legs: { amountIn: bigint; path: Path }[]): Plan {
  const ev = evaluate(g, legs);
  return {
    legs: legs.map((l, i) => ({
      amountIn: l.amountIn,
      pairs: l.path.hops.map((h) => h.pair),
      tokens: [l.path.hops[0].tokenIn, ...l.path.hops.map((h) => h.tokenOut)],
      expectedOut: ev.outs[i],
    })),
    expectedOut: ev.total,
    ledger: g.ledger,
  };
}

export type Strategy = "direct" | "split" | "graph";

/** Plan a route for `amount` of `tokenIn` -> `tokenOut` with a strategy. */
export function plan(g: PairGraph, strategy: Strategy, tokenIn: string, tokenOut: string, amount: bigint, refPath: string[]): Plan {
  const ref = pathForTokens(g, refPath);
  if (strategy === "direct") {
    if (!ref) return { legs: [], expectedOut: 0n, ledger: g.ledger };
    return toPlan(g, [{ amountIn: amount, path: ref }]);
  }
  if (strategy === "split") {
    // the reference path plus the best one- and two-hop alternatives
    const alts = rankPaths(g, enumeratePaths(g, tokenIn, tokenOut, 2), amount).slice(0, 3).map((r) => r.path);
    const cands = ref ? [ref, ...alts.filter((p) => p.hops.map((h) => h.pair).join() !== ref.hops.map((h) => h.pair).join())] : alts;
    return splitLegs(g, cands, amount);
  }
  return splitLegs(g, enumeratePaths(g, tokenIn, tokenOut, MAX_HOPS), amount, 40);
}
