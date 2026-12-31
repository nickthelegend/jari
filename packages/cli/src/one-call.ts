/**
 * One sealed call of somebody's trading agent, for one payment over x402. Any x402 client can do it; this one also looks at
 * the chain: before it pays, that the seal on offer is the one on Stellar, and afterwards, that the call is what was sealed.
 */
import type { Keypair } from "@stellar/stellar-sdk";
import { decodePaymentRequiredHeader, encodePaymentSignatureHeader } from "@x402/core/http";
import type { PaymentRequired, PaymentRequirements } from "@x402/core/types";
import { createEd25519Signer } from "@x402/stellar";
import { ExactStellarScheme } from "@x402/stellar/exact/client";
import { AskError, TESTNET, X402_NETWORK, callPath, checkCall, fromUnits, readAgent, seeCalls, tokenBalance, type CallMessage, type CallOnSale, type Jari, type SoldCall } from "@jari/sdk";
import type { OnlineAgent } from "./online.js";

export interface Bought {
  call: CallMessage;
  /** Contract units, and the payment. Both null when this wallet had bought the call before and only read it again. */
  paid: string | null;
  tx: string | null;
}
const usd = (v: string | bigint) => fromUnits(BigInt(v));
type Seller = Pick<OnlineAgent, "card" | "url" | "owner" | "info">;

async function get(a: Seller, payment?: string): Promise<{ res: Response; body: any }> {
  const res = await fetch(`${a.url.replace(/\/$/, "")}${callPath(a.card.id)}`, { headers: payment ? { "payment-signature": payment } : {}, signal: AbortSignal.timeout(payment ? 120_000 : 20_000) });
  return { res, body: await res.json() };
}
const refused = (res: Response, body: any) => new AskError(body?.code ?? `http_${res.status}`, body?.error ?? `The agent's computer answered HTTP ${res.status}.`);

/** What is on sale now, compared with the chain. Costs nothing. */
export async function offer(c: Jari, a: Seller): Promise<{ need: PaymentRequired; terms: PaymentRequirements; sale: CallOnSale }> {
  const { res, body } = await get(a).catch(() => {
    throw new AskError("unreachable", "The agent's computer can't be reached. Nothing was paid.");
  });
  const header = res.headers.get("payment-required");
  if (res.status !== 402 || !header) throw refused(res, body);
  const need = decodePaymentRequiredHeader(header);
  const terms = need.accepts.find((t) => t.scheme === "exact" && t.network === X402_NETWORK);
  const sale = terms?.extra as unknown as CallOnSale | undefined;
  if (!terms || terms.asset !== TESTNET.usdc.sac || terms.payTo !== a.owner || sale?.agent !== a.card.id) throw new Error(`${a.card.name}'s terms aren't a payment of test USDC to its owner. Nothing was paid.`);
  const record = a.card.trades?.record;
  const sealed = record && record.owner === a.owner ? (await readAgent(c.chain, record))?.open.find((o) => o.index === sale.call) : null;
  if (!sealed || sealed.seal !== sale.seal || String(sealed.size) !== sale.size || sealed.startsAt !== sale.startsAt || sealed.endsAt !== sale.endsAt) throw new Error(`Call ${sale.call} on offer isn't the one that is sealed on Stellar. Nothing was paid.`);
  return { need, terms, sale };
}

/** Pays for the call that is on sale, and never more than `max`. A call this wallet has already is read again for free. */
export async function buyCall(c: Jari, a: Seller, key: Keypair, max: bigint, say: (step: "wants" | "pays", what: { call: number; usdc: string }) => void = () => {}): Promise<Bought> {
  const { need, terms, sale } = await offer(c, a);
  const what = { call: sale.call, usdc: terms.amount };
  say("wants", what);
  const again = async () => (await seeCalls({ url: a.url, info: a.info, agent: a.card.id, key, one: { who: key.publicKey(), call: sale.call } })).calls[0];
  const had = await again().catch((e: Error) => {
    if (e instanceof AskError && e.code === "not_bought") return null;
    throw e;
  });
  if (had) return { call: await sealed(c, had, sale, null), paid: null, tx: null };

  if (BigInt(terms.amount) > max) throw new Error(`${a.card.name}'s call ${sale.call} costs ${usd(terms.amount)} USDC, and the most you allowed is ${usd(max)}. Nothing was paid.`);
  const has = await tokenBalance(c.chain, TESTNET.usdc.sac, key.publicKey()).catch(() => 0n);
  if (has < BigInt(terms.amount)) throw new Error(`The purse holds ${usd(has)} USDC, and call ${sale.call} costs ${usd(terms.amount)}. Its owner fills it in a terminal: jari purse 0.50`);
  const signer = new ExactStellarScheme(createEd25519Signer(key.secret(), X402_NETWORK), { url: c.chain.net.rpcUrl, horizonUrl: c.chain.net.horizonUrl });
  const payment = encodePaymentSignatureHeader({ ...(await signer.createPaymentPayload(need.x402Version, terms)), accepted: terms, resource: need.resource });

  say("pays", what);
  const got = await get(a, payment).catch(() => null);
  // it may be paid, and the answer lost: whoever paid can ask for the call again
  if (!got || got.body?.code === "unsure") {
    for (let i = 0; i < 6; i++) {
      await new Promise((r) => setTimeout(r, 10_000));
      const m = await again().catch((e: Error) => (e instanceof AskError && !["not_bought", "returned"].includes(e.code) ? null : Promise.reject(e)));
      if (m) return { call: await sealed(c, m, sale, null), paid: terms.amount, tx: null };
    }
    throw new Error(got?.body?.error ?? `The agent's computer stopped answering after the payment was sent. Buy the call again in a few minutes: it is never paid twice. If you never get it, the money comes back when the call ends.`);
  }
  if (!got.res.ok) throw refused(got.res, got.body);
  const { call, paid, tx } = got.body as SoldCall;
  return { call: await sealed(c, call, sale, tx), paid, tx };
}
/** The coin, the direction and the salt have to give the hash on Stellar. A seller who sends something else is found out here. */
async function sealed(c: Jari, m: CallMessage, sale: CallOnSale, tx: string | null): Promise<CallMessage> {
  const wrong = m?.index !== sale.call || m.hash !== sale.seal ? "it is another call" : await checkCall(c.chain, m);
  if (wrong) throw new Error(`What came isn't the call that is sealed on Stellar: ${wrong}. Don't use it.${tx ? ` You paid for it: ${TESTNET.explorer}/tx/${tx}` : ""}`);
  return m;
}
