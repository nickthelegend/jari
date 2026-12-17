/**
 * Budget v2: deploys a fresh owner -> Ava budget from the current budget wasm
 * (the one with `collect`), funds it from the owner, makes it the `ava`
 * budget in deployments/testnet.json and retires the previous one: the owner
 * revokes it in one real tx (its USDC comes back to the owner) and it is kept
 * under `retired` with the reason.
 *
 *   pnpm budget:new [--fund 8]
 *
 * Budget v1 (CCPDAQNU…) was built before `collect` existed: the 283.6 XLM the
 * hero swap paid to it cannot be moved by anyone and stays there.
 */
import { BudgetClient, TESTNET, fromUnits, toUnits, tokenBalance } from "../packages/sdk/src/index.ts";
import { DEPLOYMENTS, ensureUsdc, pumasi, readJson, who, writeJson } from "./lib.ts";
import { deployBudget, demoCaps } from "./budgets.ts";

const fundArg = process.argv.indexOf("--fund");
const fund = toUnits(fundArg >= 0 ? process.argv[fundArg + 1] : "8");
const p = pumasi();
const d: any = readJson(DEPLOYMENTS);
const save = () => writeJson(DEPLOYMENTS, d);
const owner = who("owner");
const deployer = who("deployer");
const prev = d.contracts.budgets.ava;
if (!prev) throw new Error("no current ava budget in deployments");

// 1. retire the current budget: owner revokes it (one tx)
const old = new BudgetClient(p.chain, prev.contract);
const st = await old.status();
d.retired ??= [];
let retired = d.retired.find((r: any) => r.contract === prev.contract);
if (!retired) {
  const xlm = await tokenBalance(p.chain, TESTNET.xlm, prev.contract);
  retired = {
    name: prev.collect === undefined ? "ava (budget v1)" : "ava",
    ...prev,
    retiredAt: new Date().toISOString(),
    reason:
      "Budget v1 could only move its own token (USDC). The hero swap paid its XLM output to the budget, and v1 has no way to send that XLM anywhere, so it is stuck there for good. Budget v2 adds owner-only collect(asset) for any asset other than the budget token. v1 is revoked: its USDC went back to the owner.",
    strandedXlm: xlm.toString(),
  };
  d.retired.push(retired);
  save();
}
if (!st.revoked) {
  const r = await old.revoke(owner);
  retired.revoke = { label: `budget v1 revoke by the owner (returned ${fromUnits(r.returnValue)} USDC)`, hash: r.hash, ledger: r.ledger, returned: r.returnValue.toString() };
  console.log(`revoked v1 ${prev.contract}: ${r.hash} (returned ${fromUnits(r.returnValue)} USDC)`);
  save();
} else console.log(`v1 ${prev.contract} already revoked`);

// 2. deploy v2, fund it, make it `ava`
for (const r of await ensureUsdc(owner, fromUnits(fund), "owner")) d.setup.push(r);
const b = await deployBudget(p.chain, { deployer, owner, agent: d.accounts.ava, token: TESTNET.usdc.sac, caps: demoCaps(), fund });
console.log(`budget v2 ${b.contract}: deploy ${b.deployTx}, wasm ${b.wasmHash.slice(0, 12)}… (upload ${b.uploadTx})`);
if (b.fundTx) console.log(`  funded ${fromUnits(fund)} USDC: ${b.fundTx.hash}`);
d.contracts.budgets.ava = { ...b, caps: undefined, collect: true, version: 2 };
if (b.fundTx) d.setup.push({ label: `budget v2 fund (owner -> Ava's budget v2, ${fund} units)`, hash: b.fundTx.hash, ledger: b.fundTx.ledger });
save();
console.log(`wrote ${DEPLOYMENTS}`);
