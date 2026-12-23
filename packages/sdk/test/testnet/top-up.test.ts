/**
 * A wallet that is nearly out of test XLM sets a limit. The network wants the whole offer to be there before the step, and that
 * is more than the wallet has, so it is topped up once and then sent, all by the same `submit` that every step uses. On a dear
 * day the step costs that much by itself; on a cheap one it offers that much. New throwaway wallets, Friendbot's test XLM.
 */
import { readFileSync } from "node:fs";
import { Asset, BASE_FEE, Keypair, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { expect, it } from "vitest";
import { FEE_MARGIN, TESTNET, buyUsdc, connect, ensureFunded, spendable, toUnits, topUpsUsed } from "../../src/index.js";

const p = connect(JSON.parse(readFileSync(new URL("../../../../deployments/testnet.json", import.meta.url), "utf8")));
const { server } = p.chain;

it("gets more test XLM when a step has to offer more than the wallet has, and then takes the step", async () => {
  const [person, owner] = [Keypair.random(), Keypair.random()];
  await Promise.all([person, owner].map((k) => ensureFunded(p.chain, k.publicKey())));
  await Promise.all([person, owner].map((k) => buyUsdc(p.chain, k, toUnits(1))));
  const keep = 200_000_000n; // 20 XLM
  const away = (await spendable(server, person.publicKey())) - keep;
  const pay = new TransactionBuilder(await server.getAccount(person.publicKey()), { fee: BASE_FEE, networkPassphrase: p.chain.net.passphrase })
    .addOperation(Operation.payment({ destination: owner.publicKey(), asset: Asset.native(), amount: `${away / 10_000_000n}.${String(away % 10_000_000n).padStart(7, "0")}` }))
    .setTimeout(120)
    .build();
  pay.sign(person);
  await p.chain.send(pay, "spend it", undefined, Date.now());
  const had = await spendable(server, person.publicKey());
  expect(had).toBeLessThanOrEqual(keep);

  const limit = { payee: owner.publicKey(), token: TESTNET.usdc.sac, deposit: toUnits("0.10"), commitKey: Buffer.from(Keypair.random().rawPublicKey()).toString("hex"), plan: null, pricePerCall: 10_000n, refundWait: 3600n };
  const cost = await p.chain.cost(p.market.op("open_channel", p.market.openChannelArgs({ ...limit, payer: person.publicKey() })), person.publicKey());
  const told: string[] = [];
  p.chain.onTopUp = (i, of) => told.push(`${i} of ${of}`);
  const tx = await p.market.openChannel(person, limit, { feeMargin: cost > had ? FEE_MARGIN : 2_500n }); // 50 XLM on top, or more
  expect(told).toEqual(["1 of 1"]);
  expect(await topUpsUsed(person.publicKey())).toBe(1);
  expect(await p.market.channel(tx.returnValue)).toMatchObject({ payer: person.publicKey(), status: "Open", deposit: toUnits("0.10") });
  console.log(JSON.stringify({ wallet: person.publicKey(), hadXlm: Number(had) / 1e7, costXlm: Number(cost) / 1e7, paidXlm: Number(tx.feeCharged) / 1e7, channel: String(tx.returnValue), openTx: tx.hash }));
}, 170_000);
