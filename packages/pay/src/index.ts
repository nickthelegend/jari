/**
 * MPP Charge (paymentauth.org draft-stellar-charge) for Pumasi providers,
 * over the real @stellar/mpp + mppx packages:
 *
 *   paywall()     server side: answers 402 with a challenge, and on retry
 *                 verifies and broadcasts the payer's signed SAC transfer
 *                 (pull mode) before the provider does any work.
 *   payingFetch() client side: a fetch that pays 402 challenges with a
 *                 signed SAC transfer from the given key.
 *
 * Keys cross this boundary as S... strings: this package is pinned to the
 * stellar-sdk major @stellar/mpp is built for, the rest of Pumasi is not.
 */
import { randomBytes } from "node:crypto";
import { Keypair } from "@stellar/stellar-sdk";
import { Mppx as ServerMppx, Store, charge as serverCharge } from "@stellar/mpp/charge/server";
import { Mppx as ClientMppx, charge as clientCharge } from "@stellar/mpp/charge/client";
import { Receipt } from "mppx";

export const NETWORK = "stellar:testnet" as const;

export interface PaidRequest {
  url: string;
  method: string;
  headers: Record<string, string | string[] | undefined>;
  body?: Buffer;
}

export interface ChargeReceipt {
  method: string;
  /** The settled transaction hash. */
  reference: string;
  status: string;
  timestamp: string;
}

export type ChargeOutcome =
  | { paid: false; response: Response }
  | { paid: true; receipt: ChargeReceipt; respond: (body: unknown, status?: number) => Response };

export interface Paywall {
  recipient: string;
  currency: string;
  /** `amount` is a decimal string in token units ("0.01" USDC). */
  charge(req: PaidRequest, o: { amount: string; description: string }): Promise<ChargeOutcome>;
}

export function paywall(o: { recipient: string; currency: string; rpcUrl?: string; secretKey?: string }): Paywall {
  const mppx = ServerMppx.create({
    secretKey: o.secretKey ?? randomBytes(32).toString("hex"),
    methods: [serverCharge({ recipient: o.recipient, currency: o.currency, network: NETWORK, rpcUrl: o.rpcUrl, store: Store.memory() })],
  });
  return {
    recipient: o.recipient,
    currency: o.currency,
    async charge(req, c) {
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) if (v !== undefined) headers.set(k, Array.isArray(v) ? v.join(", ") : v);
      const request = new Request(req.url, { method: req.method, headers, body: req.method === "GET" || req.method === "HEAD" ? undefined : req.body ? new Uint8Array(req.body) : undefined });
      const r: any = await (mppx as any).charge({ amount: c.amount, description: c.description })(request);
      if (r.status === 402) return { paid: false, response: r.challenge as Response };
      let receipt: ChargeReceipt | null = null;
      const respond = (body: unknown, status = 200) => {
        const res: Response = r.withReceipt(Response.json(body, { status }));
        return res;
      };
      // the receipt the client will see, decoded from the header withReceipt adds
      const probe: Response = r.withReceipt(new Response(null));
      receipt = readReceipt(probe);
      if (!receipt) throw new Error("MPP: payment verified but no receipt was produced");
      return { paid: true, receipt, respond };
    },
  };
}

export function readReceipt(res: Response): ChargeReceipt | null {
  try {
    const r = Receipt.fromResponse(res) as any;
    return { method: r.method, reference: r.reference, status: r.status, timestamp: r.timestamp };
  } catch {
    return null;
  }
}

export type PayProgress = { type: string; hash?: string; amount?: string; recipient?: string };

/** A fetch that pays MPP Charge challenges from `secret` (pull mode: the server broadcasts). */
export function payingFetch(o: { secret: string; rpcUrl?: string; onProgress?: (e: PayProgress) => void }) {
  const m = ClientMppx.create({
    polyfill: false,
    methods: [clientCharge({ keypair: Keypair.fromSecret(o.secret), mode: "pull", rpcUrl: o.rpcUrl, onProgress: o.onProgress as any })],
  });
  return { fetch: (url: string, init?: RequestInit) => m.fetch(url, init as any) as Promise<Response> };
}
