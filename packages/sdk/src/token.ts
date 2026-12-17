/** Stellar Asset Contract reads (balance) through simulation. */
import type { Chain } from "./tx.js";
import { big, native, sv } from "./scval.js";

export function tokenBalance(chain: Chain, token: string, holder: string): Promise<bigint> {
  return chain.read(token, "balance", [sv.address(holder)], (v) => big(native(v)));
}
