/**
 * One sealed call, bought on its own by another program over x402. What the seller's server and the buyer have to agree on:
 *
 *   GET /calls/next/<agent>                          402, and PAYMENT-REQUIRED: the price and what everybody can see of the call
 *   the same again, with PAYMENT-SIGNATURE           200, and PAYMENT-RESPONSE: the call, before it is opened
 */
import type { CallMessage } from "./record.js";

export const X402_NETWORK = "stellar:testnet";
export const callPath = (agent: string) => `/calls/next/${encodeURIComponent(agent)}`;

/** Part of the terms a buyer accepts, so a payment is for this agent and this call and no other. All of it is public. */
export interface CallOnSale {
  /** The payer needs no XLM: the seller sends the payment. */
  areFeesSponsored: true;
  agent: string;
  call: number;
  /** The hash that is on Stellar. */
  seal: string;
  /** Contract units, as in the seal's transaction. */
  size: string;
  /** Seconds. */
  startsAt: number;
  endsAt: number;
}
/** What the money buys. The same as a renter gets, for one call. */
export interface SoldCall {
  call: CallMessage;
  /** Contract units of USDC, and the transaction that moved them. */
  paid: string;
  tx: string;
}
