/**
 * Ownership check for every Soroswap pair a recorded settle touched:
 *  - stellar.expert's public API names its creator; it must not be one of our
 *    accounts (deployments/testnet.json `accounts`) or contracts;
 *  - it must have been created before our first deploy;
 *  - its wasm must be Soroswap's pair wasm (hash in packages/contracts/vendor/soroswap/SHA256SUMS);
 *  - each of our accounts and contracts holds 0 of its LP token (`balance` on the pair).
 * No keys needed.
 *
 *   tsx scripts/pools-not-ours.ts [--out runs/pools-<iso>.json]
 *
 * --out records the result (the web app reads it for the receipt's pair rows).
 */
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { tokenBalance } from "../packages/sdk/src/index.ts";
import { ROOT, pumasi } from "./lib.ts";
import { recordedPairs } from "./runs.ts";

export interface PairCheck {
  pair: string;
  creator: string;
  created: string;
  wasm: string;
  ok: boolean;
  problems: string[];
  lpHeld: Record<string, string>;
}

export async function checkPools(log = console.log): Promise<{ ok: boolean; rows: PairCheck[] }> {
  const p = pumasi();
  const d = p.deployment;
  const ours: Record<string, string> = { ...d.accounts };
  for (const k of ["registry", "escrow", "intents", "market"] as const) ours[k] = (d.contracts as any)[k].contract;
  for (const [n, b] of Object.entries(d.contracts.budgets)) ours[`budget:${n}`] = b.contract;
  const ourSet = new Set(Object.values(ours));
  const firstDeploy = Math.min(...Object.values(d.contracts).flatMap((c: any) => (c.deployedAt ? [Date.parse(c.deployedAt)] : Object.values(c).map((b: any) => Date.parse(b.deployedAt)))));
  const sums = readFileSync(`${ROOT}packages/contracts/vendor/soroswap/SHA256SUMS`, "utf8");
  const pairWasm = /([0-9a-f]{64})\s+pair\.wasm/.exec(sums)![1];

  const rows: PairCheck[] = [];
  for (const pair of recordedPairs()) {
    const problems: string[] = [];
    const res = await fetch(`${p.chain.net.explorerApi}/contract/${pair}`);
    if (!res.ok) throw new Error(`stellar.expert API: HTTP ${res.status} for ${pair}`);
    const info = (await res.json()) as { creator: string; created: number; wasm: string };
    if (ourSet.has(info.creator)) problems.push(`created by our ${Object.entries(ours).find(([, v]) => v === info.creator)![0]}`);
    if (info.created * 1000 >= firstDeploy) problems.push("created after our first deploy");
    if (info.wasm !== pairWasm) problems.push(`wasm ${info.wasm} is not Soroswap's pair wasm ${pairWasm}`);
    const lpHeld: Record<string, string> = {};
    for (const [name, addr] of Object.entries(ours)) {
      const bal = await tokenBalance(p.chain, pair, addr);
      lpHeld[name] = bal.toString();
      if (bal !== 0n) problems.push(`our ${name} holds ${bal} LP shares`);
    }
    const row = { pair, creator: info.creator, created: new Date(info.created * 1000).toISOString(), wasm: info.wasm, ok: problems.length === 0, problems, lpHeld };
    rows.push(row);
    log(`${row.ok ? "ok  " : "FAIL"}  pair ${pair}  creator ${info.creator}  created ${row.created.slice(0, 10)}  LP shares held by our ${Object.keys(ours).length} accounts/contracts: ${Object.values(lpHeld).every((v) => v === "0") ? "all 0" : "NOT all 0"}${problems.length ? "  <- " + problems.join("; ") : ""}`);
  }
  return { ok: rows.every((r) => r.ok), rows };
}

if (fileURLToPath(import.meta.url) === resolve(process.argv[1] ?? "")) {
  const r = await checkPools();
  const i = process.argv.indexOf("--out");
  if (i > 0 && process.argv[i + 1]) {
    const out = { kind: "pumasi-pools-check", network: "testnet", checkedAt: new Date().toISOString(), source: "stellar.expert public API (creator, created, wasm) + Soroban RPC (LP balances)", ok: r.ok, rows: r.rows };
    writeFileSync(resolve(ROOT, process.argv[i + 1]), JSON.stringify(out, null, 2) + "\n");
    console.log(`recorded ${process.argv[i + 1]}`);
  }
  console.log(`\n${r.rows.filter((x) => x.ok).length}/${r.rows.length} pairs are not ours and hold none of our LP shares`);
  process.exit(r.ok ? 0 : 1);
}
