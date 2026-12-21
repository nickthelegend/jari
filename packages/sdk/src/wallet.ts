/** Testnet wallets that need nobody's key: Friendbot money and a USDC trustline. No Node imports. */
import { Asset, BASE_FEE, Keypair, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import type { Chain, Submitted } from "./tx.js";
import { TESTNET } from "./network.js";

/** Friendbot-funds `address` unless it already exists on chain. Returns true when it was funded now. */
export async function ensureFunded(chain: Chain, address: string): Promise<boolean> {
  const exists = () =>
    chain.server.getAccount(address).then(
      () => true,
      (e: Error) => {
        if (/not found/i.test(e.message)) return false;
        throw e;
      },
    );
  if (await exists()) return false;
  const res = await fetch(`${TESTNET.friendbot}/?addr=${encodeURIComponent(address)}`);
  if (!res.ok) {
    // two tabs can ask at once; the second is refused because the account now exists
    if (await exists()) return false;
    throw new Error(`Friendbot could not fund the wallet (HTTP ${res.status}). Try again in a minute.`);
  }
  // Friendbot answers when its tx is in a ledger; RPC can be one behind
  for (let i = 0; i < 15 && !(await exists()); i++) await new Promise((r) => setTimeout(r, 1000));
  return true;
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
