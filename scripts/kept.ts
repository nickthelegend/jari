/** How long testnet keeps Jari's contracts, and when somebody has to pay for more. */
import type { xdr } from "@stellar/stellar-sdk";
import { contractKeys, keptUntil, type Chain } from "../packages/sdk/src/index.ts";

export const DAY = 86_400_000;
/** BUMP_AT in packages/contracts/common: these renew themselves, on the caller's bill, once less than this many days are left. */
const RENEWS_AT = 7;
const RENEW = ["market", "registry", "budget", "escrow", "referee", "intents"];

export interface Kept {
  name: string;
  /** Its instance and its code. */
  keys: xdr.LedgerKey[];
  /** Days before the end that the first caller pays. 0: it never renews itself. */
  early: number;
}
/** What Jari runs on. The other three belong to the earlier work. */
export const kept = (deployment: any, names = ["market", "registry", "budget", "record", "split"]): Kept[] =>
  names.map((name) => {
    const c = name === "budget" ? deployment.contracts.budgets.ava : deployment.contracts[name];
    return { name, keys: contractKeys(c.contract, c.wasmHash), early: RENEW.includes(name) ? RENEWS_AT : 0 };
  });
/** When the first of its two entries runs out, and when that costs somebody something. Milliseconds. */
export async function dueOf(chain: Chain, c: Kept): Promise<{ ends: number; due: number }> {
  const ends = Math.min(...(await keptUntil(chain, c.keys)).map((k) => k.at.getTime()));
  return { ends, due: ends - c.early * DAY };
}
