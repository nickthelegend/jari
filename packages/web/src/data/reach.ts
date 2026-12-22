/**
 * Before a button that Stellar charges for: can this wallet pay the fee? Storage on testnet gets dearer by the hour, so the
 * answer is worked out from the fee of this minute, what the wallet has, and how often the faucet has helped it already.
 */
import { useEffect, useState } from "react";
import { FIRST_XLM, feeFor, reachOf, spendable, topUpsUsed, type Reach } from "@jari/sdk";
import { P } from "./chain";
import { TO_BUY, useSeat, wallet } from "./seat";

/** `usdc` is the price: a wallet without it buys some with its XLM first. */
export function useReach(fee: bigint | null, usdc: bigint): Reach | null {
  const { xlm, usdc: holds } = useSeat();
  const buys = (holds ?? 0n) < usdc;
  const [reach, setReach] = useState<Reach | null>(null);
  useEffect(() => {
    if (!fee) return setReach(null);
    let live = true;
    const me = wallet().publicKey();
    const needs = feeFor(fee).resource + (buys ? TO_BUY : 0n);
    (async () => {
      // a wallet that isn't on the ledger yet gets the faucet's first 10,000 when the button is pressed
      const has = await spendable(P.chain.server, me).catch((e: Error) => (/not found/i.test(e.message) ? FIRST_XLM : Promise.reject(e)));
      return reachOf(needs, has, needs > has ? await topUpsUsed(me, P.chain.net.horizonUrl) : 0);
    })().then(
      (r) => live && setReach(r),
      () => live && setReach(null), // it can't be read now: paying looks again, and says so
    );
    return () => {
      live = false;
    };
  }, [fee, xlm, buys]);
  return reach;
}
/** Nobody should press a button that can't work. */
export const outOfReach = (r: Reach | null) => r === "new wallet" || r === "nobody";
