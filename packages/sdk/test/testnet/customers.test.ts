import { readFileSync } from "node:fs";
import { BASE_FEE, Keypair, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { expect, it } from "vitest";
import { TESTNET, buyUsdc, commitPublicKeyHex, connect, ensureFunded, readCustomers, signCommitment, toUnits, trustUsdc } from "../../src/index.js";

it("finds the owner that created its paying customer on testnet", async () => {
  const c = connect(JSON.parse(readFileSync(new URL("../../../../deployments/testnet.json", import.meta.url), "utf8")));
  expect(c.chain.net.passphrase).toBe(TESTNET.passphrase);
  const owner = Keypair.random(), customer = Keypair.random(), key = Keypair.random();
  await ensureFunded(c.chain, owner.publicKey());
  const tx = new TransactionBuilder(await c.chain.server.getAccount(owner.publicKey()), { fee: BASE_FEE, networkPassphrase: TESTNET.passphrase })
    .addOperation(Operation.createAccount({ destination: customer.publicKey(), startingBalance: "4000" }))
    .setTimeout(120).build();
  tx.sign(owner);
  const created = await c.chain.send(tx, "Create customer", undefined, Date.now());
  const [trust, buy] = await Promise.all([trustUsdc(c.chain, owner), buyUsdc(c.chain, customer, toUnits(1))]);
  const token = TESTNET.usdc.sac;
  const plan = await c.market.listPlan(owner, { name: "Customer check, by the hour", token, callsPerPeriod: 1, pricePerPeriod: 1n, periodSecs: 3600n, resale: false, wholesalePerCall: 0n, royaltyBps: 0 });
  const hire = await c.market.openChannel(customer, { payee: owner.publicKey(), token, plan: plan.returnValue, commitKey: commitPublicKeyHex(key), deposit: 1n, pricePerCall: 1n, refundWait: 0n });
  const paid = await c.market.close(owner, hire.returnValue, 1n, 1, signCommitment(key, c.market.id, hire.returnValue, 1n, 1));
  console.log({ owner: owner.publicKey(), customer: customer.publicKey(), created: created.hash, trust: trust.hash, buy: buy.hash, plan: plan.hash, channel: String(hire.returnValue), hire: hire.hash, paid: paid.hash });
  const report = await readCustomers(c, { owner: owner.publicKey(), id: "customer-check", name: "Customer check" });
  expect(report).toMatchObject({
    customers: 1, biggest_share_pct: 100, linked: 1, ours: 0, complete: true,
    details: [{ address: customer.publicKey(), paid_usdc: "0.0000001", evidence: [{ kind: "created_by_owner", transactions: [created.hash] }] }],
  });
}, 180_000);
