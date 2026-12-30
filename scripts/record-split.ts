/**
 * pnpm record:split <id> <late id> name=hash...: keep a real split between friends as a run, read from Stellar.
 *
 * The transactions come from a run in three browsers. This only writes down what the network says about each one: who sent
 * it, when, and the USDC that moved; and what the contract says about the split now. pnpm verify:jari checks it again.
 */
import { writeFileSync } from "node:fs";
import { TESTNET, horizonTx } from "../packages/sdk/src/index.ts";
import { ROOT, jari } from "./lib.ts";

export interface Moved {
  who: string;
  usdc: string;
}
/** USDC that left (minus) or reached each account in one transaction, and each contract too if asked. */
export async function movedIn(hash: string, contracts = false): Promise<Moved[]> {
  const r = await fetch(`${TESTNET.horizonUrl}/transactions/${hash}/effects?limit=50`);
  if (!r.ok) throw new Error(`Horizon answered ${r.status} for ${hash}`);
  const all = ((await r.json()) as any)._embedded.records as any[];
  if (contracts) return all.flatMap((e) => (e.asset_code === "USDC" && /^(account|contract)_(credited|debited)$/.test(e.type) ? [{ who: e.contract ?? e.account, usdc: `${e.type.endsWith("debited") ? "-" : ""}${e.amount}` }] : []));
  return all.flatMap((e) => (e.asset_code === "USDC" && /^account_(credited|debited)$/.test(e.type) ? [{ who: e.account, usdc: `${e.type === "account_debited" ? "-" : ""}${e.amount}` }] : []));
}
export const plain = (x: unknown) => JSON.parse(JSON.stringify(x, (_, v) => (typeof v === "bigint" ? String(v) : v)));

if (import.meta.url.endsWith(process.argv[1]?.split("/").pop() ?? "-")) {
  const [id, late, ...named] = process.argv.slice(2);
  const { split } = jari();
  const txs: unknown[] = [];
  let last = "";
  for (const a of named) {
    const [name, hash] = a.split("=");
    const tx = (await horizonTx(hash)) as (Awaited<ReturnType<typeof horizonTx>> & { source_account?: string }) | null;
    if (!tx?.successful) throw new Error(`${name}: ${hash} did not succeed`);
    txs.push({ label: `split ${name.startsWith("late") ? late : id}, ${name}`, name, hash, ledger: tx.ledger, expect: "success", at: tx.created_at, from: tx.source_account, moved: await movedIn(hash) });
    last = tx.created_at > last ? tx.created_at : last;
  }
  const file = `runs/split-${last.replace(/[:.]/g, "-")}.json`;
  // the contract drops a split once the last one has taken their money back
  if (await split!.split(BigInt(late))) throw new Error(`split ${late} still holds someone's money`);
  const run = { kind: "jari-split", split: plain(await split!.split(BigInt(id))), lateId: late, txs };
  writeFileSync(`${ROOT}${file}`, `${JSON.stringify(run, null, 2)}\n`);
  console.log(file);
}
