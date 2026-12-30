/** Three throwaway wallets. No identity files or model calls. The provider
 * sells two test channel deposits and signs for their full settlement. */
import assert from "node:assert/strict";
import { Keypair } from "@stellar/stellar-sdk";
import {
  BudgetClient,
  TESTNET,
  buyUsdc,
  commitPublicKeyHex,
  ensureFunded,
  signCommitment,
  spendCalls,
  toUnits,
  tokenBalance,
  trustUsdc,
  type Submitted,
} from "../packages/sdk/src/index.ts";
import { deployBudget } from "./budgets.ts";
import { DEPLOYMENTS, ROOT, jari, writeJson } from "./lib.ts";

const p = jari();
const { chain, market, deployment } = p;
assert.equal(chain.net.passphrase, TESTNET.passphrase);
assert.equal(chain.net.rpcUrl, TESTNET.rpcUrl);
const [owner, agent, seller] = [Keypair.random(), Keypair.random(), Keypair.random()];
const token = TESTNET.usdc.sac;
const txs: { label: string; hash: string; ledger: number; expect: "success" }[] = [];
function note<T>(label: string, tx: Submitted<T>) {
  console.log(label, tx.hash, tx.ledger);
  txs.push({ label, hash: tx.hash, ledger: tx.ledger, expect: "success" });
  return tx.returnValue;
}
for (const k of [owner, agent, seller]) await ensureFunded(chain, k.publicKey());
note("Buy test USDC", await buyUsdc(chain, owner, toUnits(30)));
note("Seller accepts test USDC", await trustUsdc(chain, seller));
const plan = note(
  "List our test plan",
  await market.listPlan(seller, {
    token,
    name: "Jari rules test",
    callsPerPeriod: 10,
    pricePerPeriod: toUnits(1),
    periodSecs: 3600n,
    resale: false,
    wholesalePerCall: 0n,
    royaltyBps: 0,
  }),
);
const recipient = { owner: seller.publicKey(), id: "rules-test", plan };
const fund = toUnits(2);
const initial = await tokenBalance(chain, token, owner.publicKey());
const budget = await deployBudget(chain, {
  deployer: owner,
  owner,
  agent: agent.publicKey(),
  token,
  fund,
  caps: { perDay: fund, perProviderDay: fund, perKind: { channel: fund, job: fund } },
  venues: { market: market.id, court: p.court!.id },
  known: deployment.contracts.budgets.rules,
});
console.log("Budget", budget.contract, budget.uploadTx, budget.deployTx, budget.fundTx!.hash);
const b = new BudgetClient(chain, budget.contract);
const rules = { perHire: toUnits(1), perDay: fund, askAbove: toUnits("0.50"), ends: BigInt(Math.floor(Date.now() / 1000) + 3600), allowed: [recipient] };
note("Set spending rules", await b.setRules(owner, rules));
assert.deepEqual(await b.myRules(), rules);
async function hire(amount: bigint) {
  const key = Keypair.random();
  const call = spendCalls.openChannel(b.id, market, {
    payee: recipient.owner,
    token,
    deposit: amount,
    commitKey: commitPublicKeyHex(key),
    plan,
    pricePerCall: amount,
    refundWait: 3600n,
  });
  const h = { recipient, call, reason: "Test the hiring limit" };
  let id: bigint | null = null;
  if (amount > rules.askAbove) {
    const before = (await b.status()).balance;
    id = note("Ask the owner", await b.askOwner(agent, h));
    const pending = await b.waitingRequests();
    assert.equal(pending.length, 1);
    assert.equal(pending[0].id, id);
    assert.equal(pending[0].approved, false);
    assert.equal((await b.status()).balance, before);
    note("Approve the exact hire", await b.approveRequest(owner, id));
  }
  const ch = note(id ? "Hire after approval" : "Hire within limit", await b.hire(agent, h, id, BigInt));
  assert.equal((await b.waitingRequests()).length, 0);
  note("Pay the test provider", await market.close(seller, ch, amount, 1, signCommitment(key, market.id, ch, amount, 1)));
  return { channel: ch, amount, request: id };
}
const hires = [await hire(toUnits("0.25")), await hire(toUnits("0.75"))];
note("Pause spending", await b.pause(owner));
assert.equal((await b.status()).paused, true);
const returned = note("Close and return idle funds", await b.close(owner));
const { balance, revoked } = await b.status();
const paid = await tokenBalance(chain, token, seller.publicKey());
assert(revoked && balance === 0n && paid + balance + returned === fund);
assert.equal(initial - (await tokenBalance(chain, token, owner.publicKey())), paid);
const run = { kind: "jari-rules", network: "testnet", budget, rules, hires, paid, balance, returned, txs };
deployment.contracts.budgets.rules = budget;
writeJson(DEPLOYMENTS, deployment);
writeJson(`${ROOT}runs/rules-${budget.deployedAt.replace(/[:.]/g, "-")}.json`, run);
console.log("Funded, paid, left, returned", fund, paid, balance, returned);
