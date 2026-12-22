/**
 * The one retry, on the real network: a new Friendbot wallet deploys a budget
 * and offers a fifth too little (the simulated price holds about 15% to spare).
 * The network runs the tx out of refundable fee, and the same call goes
 * through on the second try.
 */
import { readFileSync } from "node:fs";
import { Address, Keypair, Operation } from "@stellar/stellar-sdk";
import { expect, it } from "vitest";
import { TESTNET, capsScVal, connect, demoCaps, ensureFunded, sv } from "../../src/index.js";

const p = connect(JSON.parse(readFileSync(new URL("../../../../deployments/testnet.json", import.meta.url), "utf8")));

it("sends once more when the network says the refundable fee ran out", async () => {
  const kp = Keypair.random();
  await ensureFunded(p.chain, kp.publicKey());
  const op = Operation.createCustomContract({
    address: new Address(kp.publicKey()),
    wasmHash: Buffer.from(p.deployment.contracts.budgets.ava.wasmHash, "hex"),
    salt: Keypair.random().rawPublicKey(),
    constructorArgs: [sv.address(kp.publicKey()), sv.address(kp.publicKey()), sv.address(TESTNET.usdc.sac), capsScVal(demoCaps())],
  });
  const quoted = await p.chain.cost(op, kp.publicKey());
  const costs: bigint[] = [];
  const r = await p.chain.submit(kp, op, { label: "budget: deploy", feeMargin: -quoted / 5n, onCost: (c) => void costs.push(c) });
  const txs = await fetch(`${p.chain.net.horizonUrl}/accounts/${kp.publicKey()}/transactions?include_failed=true&order=desc&limit=10`).then((x) => x.json() as Promise<any>);
  const sent = txs._embedded.records.map((t: any) => ({ hash: t.hash, ok: t.successful, fee: Number(t.fee_charged) / 1e7 }));
  console.log({ quoted: Number(quoted) / 1e7, paid: Number(r.feeCharged) / 1e7, sent });
  expect(costs).toHaveLength(2);
  expect(sent.filter((t: any) => !t.ok)).toHaveLength(1);
  expect(sent.find((t: any) => t.hash === r.hash).ok).toBe(true);
  expect(BigInt(r.feeCharged!)).toBeLessThan(costs[1] + 10_000_000n);
}, 180_000);
