/**
 * Budget instances: upload the budget wasm once (skipped when the code is
 * already on chain), deploy a fresh owner -> agent budget with caps, fund it.
 * Used by scripts/new-budget.ts (the long-lived demo budget) and by the e2e
 * (a fresh budget per run, so Revoke can always be shown).
 */
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { Address, Operation, xdr, type Keypair } from "@stellar/stellar-sdk";
import { BudgetClient, capsScVal, sv, toUnits, type Caps, type Chain } from "../packages/sdk/src/index.ts";
import { ROOT } from "./lib.ts";

export const BUDGET_WASM = `${ROOT}packages/contracts/target/wasm32v1-none/release/pumasi_budget.wasm`;

export interface TxRec {
  label: string;
  hash: string;
  ledger: number;
}

export interface NewBudget {
  contract: string;
  wasmHash: string;
  uploadTx: string;
  uploadLedger: number;
  deployTx: string;
  deployLedger: number;
  deployedAt: string;
  owner: string;
  agent: string;
  token: string;
  caps: Caps;
  fundTx?: TxRec;
  funded?: string;
}

/** Caps of the demo budgets, in 7-decimal USDC units. */
export function demoCaps(): Caps {
  const U = toUnits;
  return {
    perDay: U("20"),
    perProviderDay: U("8"),
    perKind: { job: U("4"), swap: U("5"), channel: U("2"), sub: U("1"), task: U("1"), buy: U("1") },
  };
}

async function codeOnChain(chain: Chain, hashHex: string): Promise<boolean> {
  const key = xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: Buffer.from(hashHex, "hex") }));
  const res = await chain.server.getLedgerEntries(key);
  return res.entries.length > 0;
}

/**
 * Upload the budget wasm if its code is not on chain yet. `known` is a
 * previous upload of the same hash (reused, so the record keeps the tx that
 * actually put the code on chain).
 */
export async function uploadBudgetWasm(chain: Chain, deployer: Keypair, known?: { wasmHash: string; uploadTx: string; uploadLedger: number }) {
  const wasm = readFileSync(BUDGET_WASM);
  const wasmHash = createHash("sha256").update(wasm).digest("hex");
  if (known && known.wasmHash === wasmHash && (await codeOnChain(chain, wasmHash))) return { wasmHash, uploadTx: known.uploadTx, uploadLedger: known.uploadLedger };
  const up = await chain.submit(deployer, Operation.uploadContractWasm({ wasm }), { label: "budget: upload wasm" });
  return { wasmHash, uploadTx: up.hash, uploadLedger: up.ledger };
}

export async function deployBudget(
  chain: Chain,
  o: { deployer: Keypair; owner: Keypair; agent: string; token: string; caps: Caps; fund?: bigint; known?: { wasmHash: string; uploadTx: string; uploadLedger: number } },
): Promise<NewBudget> {
  const up = await uploadBudgetWasm(chain, o.deployer, o.known);
  const dep = await chain.submit(
    o.deployer,
    Operation.createCustomContract({
      address: new Address(o.deployer.publicKey()),
      wasmHash: Buffer.from(up.wasmHash, "hex"),
      salt: randomBytes(32),
      constructorArgs: [sv.address(o.owner.publicKey()), sv.address(o.agent), sv.address(o.token), capsScVal(o.caps)],
    }),
    { label: "budget: deploy" },
  );
  const contract = Address.fromScVal(dep.returnValue).toString();
  const b: NewBudget = {
    contract,
    ...up,
    deployTx: dep.hash,
    deployLedger: dep.ledger,
    deployedAt: new Date().toISOString(),
    owner: o.owner.publicKey(),
    agent: o.agent,
    token: o.token,
    caps: o.caps,
  };
  if (o.fund && o.fund > 0n) {
    const r = await new BudgetClient(chain, contract).fund(o.owner, o.fund);
    b.fundTx = { label: `budget.fund(owner -> ${contract.slice(0, 6)}…, ${o.fund} units)`, hash: r.hash, ledger: r.ledger };
    b.funded = o.fund.toString();
  }
  return b;
}
