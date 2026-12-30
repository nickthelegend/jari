/** Six lies to our live contracts, from a new throwaway wallet with test money. Each one is sent, refused, and stays on the ledger.
 *  pnpm cheat          prints the refusals with their links
 *  pnpm cheat --save   writes them to runs/ too, where pnpm verify checks them again */
import { Keypair } from "@stellar/stellar-sdk";
import { Cheater, LIES, NotRefused } from "../packages/sdk/src/index.ts";
import { ROOT, jari, writeJson } from "./lib.ts";

const p = jari(), at = new Date().toISOString(), wallet = Keypair.random(), c = new Cheater(p, wallet);
const link = (hash: string) => `${p.chain.net.explorer}/tx/${hash}`;
console.log(`A new wallet: ${wallet.publicKey()}`);
const txs: { label: string; hash: string; ledger: number; expect: "success" | "failed"; reason?: string }[] = (await c.prepare((s) => console.log(`  ${s}`))).map((t) => ({ ...t, expect: "success" as const }));
let wrong = 0;
for (const l of LIES)
  try {
    const r = await c.tell(l.id);
    txs.push({ label: `Refused: ${l.lie.toLowerCase()}`, hash: r.hash, ledger: r.ledger, expect: "failed", ...(l.error && { reason: `${r.by} expected` }) });
    console.log(`refused  ${l.lie.padEnd(26)} ${r.by.padEnd(18)} ${link(r.hash)}`);
  } catch (e) {
    wrong++;
    console.log(`${e instanceof NotRefused && e.worked ? "IT WORKED" : "PROBLEM"}  ${l.lie}: ${(e as Error).message}${e instanceof NotRefused ? `  ${link(e.hash)}` : ""}`);
  }
if (!wrong && process.argv.includes("--save")) {
  const file = `runs/cheat-${at.replace(/[:.]/g, "-")}.json`;
  writeJson(`${ROOT}${file}`, { kind: "jari-cheat", network: "testnet", at, note: "Our own test wallet. The six refused calls were sent on purpose.", wallet: wallet.publicKey(), txs });
  console.log(`Saved ${file}`);
}
console.log(wrong ? `\n${wrong} of ${LIES.length} were not refused as expected` : `\nAll ${LIES.length} refused`);
process.exit(wrong ? 1 : 0);
