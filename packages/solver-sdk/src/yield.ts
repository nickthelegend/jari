/**
 * Yield intents: a solver picks a Blend v2 pool for parked funds. The pick
 * is the candidate with the highest estimated supply APR for the intent's
 * token, from each pool's own reserve data and interest-rate curve (read
 * live; Blend v2 math: utilisation, the three-slope curve with ir_mod, then
 * the lenders' share after the backstop take rate). The contract supplies
 * the funds and measures the result against the benchmark pool's b_rate.
 */
import { scValToNative } from "@stellar/stellar-sdk";
import type { Keypair } from "@stellar/stellar-sdk";
import { sv, type Chain, type IntentsClient } from "@pumasi/sdk";

export interface PoolEstimate {
  pool: string;
  listed: boolean;
  utilization: number;
  borrowApr: number;
  supplyApr: number;
  bRate: string;
  error?: string;
}

const S7 = 1e7;
const S12 = 1e12;

/**
 * Blend v2 borrow APR for a reserve at utilisation `u` (config values in 7
 * decimals), as the pool computes it: below the target, base = r_base +
 * u/target x r_one; up to 95%, base = r_base + r_one + slope x r_two; both
 * times ir_mod. Above 95% the r_three slope is added on top of the 95% rate
 * without ir_mod.
 */
export function blendBorrowApr(u: number, c: { r_base: number; r_one: number; r_two: number; r_three: number; util: number }, irMod: number): number {
  const target = c.util / S7;
  const base = c.r_base / S7;
  const one = c.r_one / S7;
  const two = c.r_two / S7;
  const three = c.r_three / S7;
  if (u <= target) return ((u / target) * one + base) * irMod;
  if (u <= 0.95) return (((u - target) / (0.95 - target)) * two + one + base) * irMod;
  return ((u - 0.95) / 0.05) * three + (two + one + base) * irMod;
}

export async function estimatePool(chain: Chain, pool: string, token: string): Promise<PoolEstimate> {
  try {
    const res: any = await chain.read(pool, "get_reserve", [sv.address(token)], (v) => scValToNative(v));
    const cfg: any = await chain.read(pool, "get_config", [], (v) => scValToNative(v));
    const d = res.data;
    const c = res.config;
    const supplied = (Number(d.b_supply) * Number(d.b_rate)) / S12;
    const borrowed = (Number(d.d_supply) * Number(d.d_rate)) / S12;
    const u = supplied > 0 ? borrowed / supplied : 0;
    const borrowApr = blendBorrowApr(u, { r_base: Number(c.r_base), r_one: Number(c.r_one), r_two: Number(c.r_two), r_three: Number(c.r_three), util: Number(c.util) }, Number(d.ir_mod) / S7);
    const supplyApr = borrowApr * u * (1 - Number(cfg.bstop_rate) / S7);
    return { pool, listed: Boolean(c.enabled), utilization: u, borrowApr, supplyApr, bRate: String(d.b_rate) };
  } catch (e) {
    return { pool, listed: false, utilization: 0, borrowApr: 0, supplyApr: 0, bRate: "0", error: (e as Error).message.slice(0, 160) };
  }
}

/** Estimate every candidate and take the yield intent into the best one. */
export async function takeYield(o: { chain: Chain; intents: IntentsClient; keypair: Keypair; id: bigint; pools: string[]; log?: (event: string, f: Record<string, unknown>) => void }) {
  const log = o.log ?? ((event, f) => console.log(JSON.stringify({ at: new Date().toISOString(), event, ...f })));
  const y = await o.intents.yieldIntent(o.id);
  if (y.status !== "Open") throw new Error(`yield intent #${o.id} is ${y.status}`);
  const est = await Promise.all(o.pools.map((p) => estimatePool(o.chain, p, y.token)));
  log("yield_plan", { intent: o.id.toString(), token: y.token, candidates: est });
  const best = est.filter((e) => e.listed && !e.error).sort((a, b) => b.supplyApr - a.supplyApr)[0];
  if (!best) throw new Error(`no candidate pool lists ${y.token}`);
  const r = await o.intents.takeYield(o.keypair, o.id, best.pool, { label: `take_yield #${o.id}` });
  log("yield_take", { intent: o.id.toString(), pool: best.pool, supplyApr: best.supplyApr, hash: r.hash, ledger: r.ledger, latencyMs: r.latencyMs });
  return { pool: best.pool, estimates: est, hash: r.hash, ledger: r.ledger, latencyMs: r.latencyMs };
}
