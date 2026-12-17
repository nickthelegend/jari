/**
 * Soroswap constant-product math, exact to the stroop.
 *
 * - `routerAmountOut` is what Soroswap's `router_get_amounts_out` returns per
 *   hop (its library `get_amount_out`): the 0.3% fee is taken as
 *   fee = ceil(in * 3 / 1000), then out = floor((in - fee) * r_out / (r_in + in - fee)).
 *   Checked to the stroop against the live router (test/fixtures/router-cases.json).
 * - `pairAmountOut` is what the Pumasi intents contract asks a pair for, the
 *   same function as `amount_out` in intents/src/lib.rs: floor(in*997*r_out /
 *   (r_in*1000 + in*997)), then lowered until the pair's own K check
 *   (fee = ceil(in*3/1000)) holds. This is what `settle` delivers.
 */
export function routerAmountOut(amountIn: bigint, rIn: bigint, rOut: bigint): bigint {
  if (amountIn <= 0n || rIn <= 0n || rOut <= 0n) return 0n;
  const fee = (amountIn * 3n + 999n) / 1000n;
  const net = amountIn - fee;
  return (net * rOut) / (rIn + net);
}

export function pairAmountOut(amountIn: bigint, rIn: bigint, rOut: bigint): bigint {
  if (amountIn <= 0n || rIn <= 0n || rOut <= 0n) return 0n;
  const inFee = amountIn * 997n;
  let out = (inFee * rOut) / (rIn * 1000n + inFee);
  const fee = (amountIn * 3n + 999n) / 1000n;
  const k = rIn * rOut;
  while (out > 0n && (rIn + amountIn - fee) * (rOut - out) < k) out -= 1n;
  return out;
}

/** router_get_amounts_out over a list of (rIn, rOut) hops. */
export function routerAmountsOut(amountIn: bigint, hops: { rIn: bigint; rOut: bigint }[]): bigint[] {
  const out = [amountIn];
  let a = amountIn;
  for (const h of hops) {
    a = routerAmountOut(a, h.rIn, h.rOut);
    out.push(a);
  }
  return out;
}
