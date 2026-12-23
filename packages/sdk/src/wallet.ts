/** Testnet wallets that need nobody's key: Friendbot money and a USDC trustline. No Node imports. */
import { Asset, BASE_FEE, Keypair, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { strictSendQuote } from "./horizon.js";
import { ANSWER_MS, patient, type Chain, type Payment, type Submitted } from "./tx.js";
import { TESTNET, fromUnits } from "./network.js";

/** Friendbot-funds `address` unless it already exists on chain. Returns true when it was funded now. */
export async function ensureFunded(chain: Chain, address: string): Promise<boolean> {
  const exists = () =>
    patient(() => chain.server.getAccount(address)).then(
      () => true,
      (e: Error) => {
        if (/not found/i.test(e.message)) return false;
        throw e;
      },
    );
  if (await exists()) return false;
  let why = "";
  for (let i = 0; i < 4; i++) {
    // Friendbot now and then takes the request and never answers. Asking twice is safe: an account can be made only once
    const res = await fetch(`${TESTNET.friendbot}/?addr=${encodeURIComponent(address)}`, { signal: AbortSignal.timeout(ANSWER_MS) }).catch((e: Error) => void (why = e.message));
    if (res && !res.ok) why = `HTTP ${res.status}`;
    // the ledger says whether the money came. RPC can be one behind Friendbot, and one missed answer is asked for again
    for (let j = 0; j < (res?.ok ? 15 : 3); j++) {
      if (await exists().catch(() => false)) return true;
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
  throw new Error(`Stellar's faucet didn't answer (${why || "the wallet never showed up"}). Try again in a minute.`);
}

/** Lets a classic account hold Circle's testnet USDC. */
export async function trustUsdc(chain: Chain, kp: Keypair): Promise<Submitted<unknown>> {
  const account = await chain.server.getAccount(kp.publicKey());
  const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: chain.net.passphrase })
    .addOperation(Operation.changeTrust({ asset: new Asset(TESTNET.usdc.code, TESTNET.usdc.issuer) }))
    .setTimeout(120)
    .build();
  tx.sign(kp);
  return chain.send(tx, "USDC trustline", undefined, Date.now());
}

/**
 * A new wallet's test USDC, bought with its own Friendbot XLM on Stellar's exchange. The trustline and the trade are one
 * transaction, so either both happen or neither does. Takes at most 2% less than the quote.
 */
export const buyUsdc = (chain: Chain, kp: Keypair, xlm: bigint): Promise<Submitted<unknown>> => chain.once(`${kp.publicKey()} buys test USDC`, (p) => buying(chain, kp, xlm, p));
async function buying(chain: Chain, kp: Keypair, xlm: bigint, p: Payment): Promise<Submitted<unknown>> {
  const t0 = Date.now();
  const usdc = { code: TESTNET.usdc.code, issuer: TESTNET.usdc.issuer };
  const quote = await strictSendQuote("native", xlm, usdc, chain.net.horizonUrl);
  const asset = new Asset(usdc.code, usdc.issuer);
  const account = await patient(() => chain.server.getAccount(kp.publicKey()));
  const path = quote.path.map((p) => (p === "native" ? Asset.native() : new Asset(p.split(":")[0], p.split(":")[1])));
  const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: chain.net.passphrase })
    .addOperation(Operation.changeTrust({ asset }))
    .addOperation(
      Operation.pathPaymentStrictSend({
        sendAsset: Asset.native(),
        sendAmount: fromUnits(xlm),
        destination: kp.publicKey(),
        destAsset: asset,
        destMin: fromUnits((quote.destAmount * 98n) / 100n),
        path,
      }),
    )
    .setTimeout(120)
    .build();
  tx.sign(kp);
  return chain.send(tx, "buy test USDC", undefined, t0, {}, p);
}
