/** Paying for storage: how long the network keeps a ledger entry, and making it longer. Anyone may, and nothing in the entry changes. */
import { Account, Address, BASE_FEE, Operation, SorobanDataBuilder, TransactionBuilder, rpc, xdr, type Keypair } from "@stellar/stellar-sdk";
import { payWith, spendable } from "./fee-bump.js";
import type { Hex } from "./scval.js";
import { topUp } from "./top-up.js";
import { feeFor, patient, type Chain, type Submitted } from "./tx.js";

/** Ledgers in a day: one closes about every five seconds. */
const DAY = 17_280;

/** The ledger key of one of a contract's persistent entries. */
export const entryKey = (contract: string, key: xdr.ScVal): xdr.LedgerKey =>
  xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({ contract: new Address(contract).toScAddress(), key, durability: xdr.ContractDataDurability.persistent }));
/** The contract's instance and its code. */
export const contractKeys = (contract: string, wasmHash: Hex): xdr.LedgerKey[] => [
  entryKey(contract, xdr.ScVal.scvLedgerKeyContractInstance()),
  xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: Buffer.from(wasmHash, "hex") })),
];

/** The last ledger each entry is kept to, and roughly when that is. */
export async function keptUntil(chain: Chain, keys: xdr.LedgerKey[]): Promise<{ ledger: number; at: Date }[]> {
  const got = await patient(() => chain.server.getLedgerEntries(...keys));
  return keys.map((k) => {
    const e = got.entries.find((x) => x.key.toXDR("base64") === k.toXDR("base64"));
    if (!e?.liveUntilLedgerSeq) throw new Error("the ledger has nothing under this key, or its storage time ran out");
    return { ledger: e.liveUntilLedgerSeq, at: new Date(Date.now() + (e.liveUntilLedgerSeq - got.latestLedger) * (86_400_000 / DAY)) };
  });
}

const extend = (chain: Chain, from: Account, keys: xdr.LedgerKey[], days: number) =>
  new TransactionBuilder(from, { fee: BASE_FEE, networkPassphrase: chain.net.passphrase })
    .addOperation(Operation.extendFootprintTtl({ extendTo: Math.ceil(days * DAY) }))
    .setSorobanData(new SorobanDataBuilder().setReadOnly(keys).build())
    .setTimeout(120)
    .build();
/** What keeping them for `days` from now costs at this minute, in stroops. Nothing is signed or sent. */
export async function costToKeep(chain: Chain, keys: xdr.LedgerKey[], days: number): Promise<bigint> {
  const sim = await patient(() => chain.server.simulateTransaction(extend(chain, new Account(chain.readAccount, "0"), keys, days)));
  if (rpc.Api.isSimulationError(sim)) throw chain.simError(sim, "keep");
  return feeFor(BigInt(sim.minResourceFee)).cost;
}

/** Pay so that every one of `keys` is kept for `days` from now. */
export async function keep(chain: Chain, payer: Keypair, keys: xdr.LedgerKey[], days: number, onCost?: (stroops: bigint) => void): Promise<Submitted> {
  for (let tries = 0; ; tries++) {
    const tx = extend(chain, await chain.server.getAccount(payer.publicKey()), keys, days);
    const sim = await patient(() => chain.server.simulateTransaction(tx));
    if (rpc.Api.isSimulationError(sim)) throw chain.simError(sim, "keep");
    const fee = feeFor(BigInt(sim.minResourceFee));
    onCost?.(fee.cost);
    const short = fee.resource + 2n * BigInt(BASE_FEE) - (await spendable(chain.server, payer.publicKey()));
    if (short <= 0n) return chain.send(payWith(payer, tx, sim, Number(fee.resource)), "keep", undefined, Date.now());
    if (tries) throw new Error("this wallet can't pay for the storage");
    await topUp(chain.server, payer.publicKey(), short, { onEach: chain.onTopUp, horizon: chain.net.horizonUrl });
  }
}
