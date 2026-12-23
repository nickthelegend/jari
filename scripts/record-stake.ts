/**
 * A stake that pays, on Stellar testnet: an agent of ours with money behind it seals a call and then stays silent. In two parts, because
 * the contract gives it three hours after the end to speak up:
 *
 *   pnpm record:stake           a new owner puts 1 USDC behind an agent called "silent". Two wallets rent it for an hour, and it seals
 *                               one call of half an hour. Nobody keeps the salt.
 *   pnpm record:stake <rental> <rental>   three and a half hours later: a wallet that has nothing to do with it settles both rentals,
 *                               and each renter gets the hour back. A second try for the same one has to fail.
 */
import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { Keypair } from "@stellar/stellar-sdk";
import { JariError, RECORD, TESTNET, buyUsdc, endOf, ensureFunded, fromUnits, missedIn, readAgent, readCalls, sealOf, toUnits, tokenBalance, type AgentRef } from "../packages/sdk/src/index.ts";
import { ROOT, jari } from "./lib.ts";

const c = jari();
const { record, bond, market, chain } = c as Required<typeof c>;
if (!bond) throw new Error("there is no bond contract in deployments/testnet.json");
const USDC = TESTNET.usdc.sac;
const iso = (secs: number) => new Date(secs * 1000).toISOString();
const say = (s: string) => console.log(`${new Date().toISOString().slice(11, 19)}Z  ${s}`);
const rentals = process.argv.slice(2).map(BigInt);
const [STAKE, HOUR] = [toUnits("1"), toUnits("0.1")];

if (!rentals.length) {
  const [boss, agent, ...renters] = Array.from({ length: 4 }, () => Keypair.random());
  for (const k of [boss, agent, ...renters]) await ensureFunded(chain, k.publicKey());
  for (const k of [boss, ...renters]) await buyUsdc(chain, k, toUnits("100"));
  const plan = (await market.listPlan(boss, { token: USDC, name: "silent, by the hour", callsPerPeriod: 1, pricePerPeriod: HOUR, periodSecs: 3600n, resale: false, wholesalePerCall: 0n, royaltyBps: 0 })).returnValue;
  const ref: AgentRef = { contract: record.id, owner: boss.publicKey(), n: 0 };
  const opened = await bond.open(agent, boss, { n: 0, operator: agent.publicKey(), name: "silent", token: USDC, plans: [plan] });
  say(`a new agent, "silent", of ${ref.owner}  ${opened.hash}`);
  say(`${fromUnits(STAKE)} USDC behind it  ${(await bond.stake(agent, boss, 0, STAKE)).hash}`);
  const subs: bigint[] = [];
  for (const k of renters) {
    const r = await bond.rent(k, { owner: ref.owner, n: 0, plan, periods: 1 });
    subs.push(r.returnValue);
    say(`${k.publicKey()} rents it for an hour, rental ${r.returnValue}  ${r.hash}`);
  }
  const seal = sealOf({ ...ref, index: 0, coin: "BTC", up: true, salt: randomBytes(32).toString("hex") });
  const sealed = await bond.commit(agent, { owner: ref.owner, n: 0, index: 0, seal, size: RECORD.account / 10n, hold: RECORD.minHold });
  const [call] = (await bond.agent(ref))!.waiting;
  say(`call 0 sealed  ${sealed.hash}`);
  say(`it ends at ${iso(call.endsAt)} and can be opened until ${iso(call.openBy)}. After that: pnpm record:stake ${subs.join(" ")}`);
} else {
  const [first] = await bond.rentals(rentals);
  if (!first) throw new Error(`rental ${rentals[0]} isn't covered, or it is settled`);
  const ref: AgentRef = { contract: record.id, owner: first.owner, n: first.n };
  const before = (await bond.agent(ref))!;
  const subs = await market.subs(rentals);
  for (const s of subs) if (!missedIn(before, s)) throw new Error(`no call was missed in rental ${s.id}, from ${iso(Number(s.start))} to ${iso(endOf(s))}`);
  const stranger = Keypair.random();
  await ensureFunded(chain, stranger.publicKey());
  const paid: { rental: bigint; renter: string; usdc: bigint; before: bigint; after: bigint; tx: string }[] = [];
  for (const s of subs) {
    const had = await tokenBalance(chain, USDC, s.subscriber);
    const r = await bond.settle(stranger, s.id);
    const has = await tokenBalance(chain, USDC, s.subscriber);
    if (r.returnValue !== s.pricePerPeriod || has - had !== r.returnValue) throw new Error(`rental ${s.id} got ${fromUnits(has - had)} USDC, and an hour cost ${fromUnits(s.pricePerPeriod)}`);
    paid.push({ rental: s.id, renter: s.subscriber, usdc: r.returnValue, before: had, after: has, tx: r.hash });
    say(`rental ${s.id}: ${s.subscriber} gets ${fromUnits(r.returnValue)} USDC back  ${r.hash}`);
  }
  const twice = await bond.settle(stranger, rentals[0]).then(() => "", (e) => (e instanceof JariError ? (e.detail.name ?? "") : Promise.reject(e)));
  if (twice !== "NotFound") throw new Error(`a second claim should fail with NotFound, and gave "${twice}"`);
  const after = (await bond.agent(ref))!;
  const all = paid.reduce((x, p) => x + p.usdc, 0n);
  if (after.stake !== before.stake - all || after.held !== before.held - all) throw new Error("the stake isn't what is left");
  const [a, { calls, proven }] = [(await readAgent(chain, ref))!, await readCalls(chain, ref)];
  if (a.missed !== 1 || a.unposted || !proven || calls[0].state !== "missed") throw new Error("the public record doesn't show the miss");
  say(`its stake: ${fromUnits(before.stake)} USDC before, ${fromUnits(after.stake)} after. A second claim was refused.`);
  const at = new Date().toISOString();
  const file = `runs/stake-${at.replace(/[:.]/g, "-")}.json`;
  const data = {
    kind: "jari-stake",
    network: "testnet",
    at,
    note: "Recorded by scripts/record-stake.ts: a throwaway agent of ours with real test USDC behind it sealed one call and never opened it. A wallet that has nothing to do with it had both renters paid.",
    bond: bond.id,
    record: ref,
    stranger: stranger.publicKey(),
    call: { index: 0, seal: calls[0].seal, startsAt: iso(calls[0].startsAt), endsAt: iso(calls[0].endsAt), openBy: iso(calls[0].openBy), commitTx: calls[0].commitTx, missTx: calls[0].closeTx },
    stake: { before: before.stake, after: after.stake },
    paid,
  };
  writeFileSync(`${ROOT}${file}`, `${JSON.stringify(data, (_, v) => (typeof v === "bigint" ? String(v) : v), 1)}\n`);
  say(`saved ${file}`);
}
process.exit(0);
