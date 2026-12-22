/** Data entries: up to 64 bytes under a name on somebody's own Stellar account. Only that account can write them, and anyone can read them. */
import { BASE_FEE, Keypair, Operation, TransactionBuilder, xdr } from "@stellar/stellar-sdk";
import { patient, type Chain, type Submitted } from "./tx.js";

export interface NoteOf {
  address: string;
  name: string;
}
/** null = nothing under that name, or no such account. */
export async function readNotes(chain: Chain, of: NoteOf[]): Promise<(Buffer | null)[]> {
  const keys = of.map((o) => xdr.LedgerKey.data(new xdr.LedgerKeyData({ accountId: Keypair.fromPublicKey(o.address).xdrAccountId(), dataName: o.name })));
  const at = new Map(keys.map((k, i) => [k.toXDR("base64"), i]));
  const out: (Buffer | null)[] = of.map(() => null);
  for (let i = 0; i < keys.length; i += 200)
    for (const e of (await patient(() => chain.server.getLedgerEntries(...keys.slice(i, i + 200)))).entries) {
      const j = at.get(e.key.toXDR("base64"));
      if (j !== undefined && e.val.type === "data") out[j] = Buffer.from(e.val.data.dataValue.toBytes());
    }
  return out;
}
export const readNote = async (chain: Chain, address: string, name: string) => (await readNotes(chain, [{ address, name }]))[0];

/** null takes it away. */
export async function writeNote(chain: Chain, kp: Keypair, name: string, value: Buffer | null): Promise<Submitted<unknown>> {
  const tx = new TransactionBuilder(await chain.server.getAccount(kp.publicKey()), { fee: BASE_FEE, networkPassphrase: chain.net.passphrase })
    .addOperation(Operation.manageData({ name, value }))
    .setTimeout(120)
    .build();
  tx.sign(kp);
  return chain.send(tx, `note "${name}"`, undefined, Date.now());
}
