/**
 * One rating on testnet, start to end, with new wallets: before the owner is paid it doesn't count, after it does, and
 * writing it again replaces it. The agent is a throwaway plan that is in no list, so no real agent gets a made-up rating.
 */
import { readFileSync } from "node:fs";
import { Keypair } from "@stellar/stellar-sdk";
import { expect, it } from "vitest";
import { TESTNET, buyUsdc, connect, ensureFunded, rate, ratings, toUnits } from "../../src/index.js";

const p = connect(JSON.parse(readFileSync(new URL("../../../../deployments/testnet.json", import.meta.url), "utf8")));

it("counts once the owner has been paid for a period, and the last one written stands", async () => {
  const [owner, person] = [Keypair.random(), Keypair.random()];
  await Promise.all([owner, person].map((k) => ensureFunded(p.chain, k.publicKey())));
  await Promise.all([owner, person].map((k) => buyUsdc(p.chain, k, toUnits(1))));
  const plan = await p.market.listPlan(owner, { name: "Rating test", token: TESTNET.usdc.sac, callsPerPeriod: 1, pricePerPeriod: toUnits("0.01"), periodSecs: 10n, resale: false, wholesalePerCall: 0n, royaltyBps: 0 });
  const taken = await p.market.subscribe(person, plan.returnValue, 1);
  const id = BigInt(taken.returnValue as bigint);
  const first = await rate(p.chain, person, id, 5, "Too early to say");
  expect(await ratings(p.chain, [await p.market.sub(id)])).toEqual([]);

  await new Promise((r) => setTimeout(r, 12_000));
  const paid = await p.market.claimPeriod(owner, id, 0, "11".repeat(32));
  expect(await ratings(p.chain, [await p.market.sub(id)])).toEqual([{ sub: id, by: person.publicKey(), stars: 5, words: "Too early to say" }]);
  const last = await rate(p.chain, person, id, 2, "Slow");
  expect(await ratings(p.chain, [await p.market.sub(id)])).toMatchObject([{ stars: 2, words: "Slow" }]);
  console.log(JSON.stringify({ sub: String(id), subscribe: taken.hash, first: first.hash, claim: paid.hash, last: last.hash }));
}, 170_000);
