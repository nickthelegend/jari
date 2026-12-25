/**
 * pnpm record:page-rentals <wallet…>: wallets of ours that rented an agent with "No gain, no rent" on the page itself, saved like those of
 * `pnpm record:gain`. The page then marks them "Ours", and `pnpm verify:jari` works them out again. All of it is read from the chain: it
 * needs their public addresses and no key. The chain's server remembers a week. Run it again, with `--into` the same file, once a rental
 * that still waited is settled.
 *
 *   pnpm record:page-rentals [--agent snapback] [--into runs/gain-page-….json] G… G…
 */
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { StrKey } from "@stellar/stellar-sdk";
import { TESTNET, connect, eventsOf, fromUnits, native, sv } from "../packages/sdk/src/index.ts";
import { ROOT, readDeployment } from "./lib.ts";

const args = process.argv.slice(2);
const take = (name: string) => (args.includes(name) ? args.splice(args.indexOf(name), 2)[1] : undefined);
const [id, into] = [take("--agent") ?? "snapback", take("--into")];
if (!args.length || !args.every((a) => StrKey.isValidEd25519PublicKey(a))) throw new Error("which wallets? Give their public addresses (G…)");

const { chain, gain } = connect(readDeployment());
if (!gain) throw new Error("this deployment has no contract for \"No gain, no rent\"");
const like = readdirSync(`${ROOT}runs`).filter((f) => /^gain-.*\.json$/.test(f)).map((f) => JSON.parse(readFileSync(`${ROOT}runs/${f}`, "utf8"))).find((d) => d.agent.id === id);
if (!like) throw new Error(`no saved run of \`pnpm record:gain\` names the record of ${id}`);
const ref = like.record as { contract: string; owner: string; n: number };

/** Where a new wallet got its test USDC from: the first swap that paid into it. */
async function bought(who: string): Promise<string> {
  const r = await fetch(`${TESTNET.horizonUrl}/accounts/${who}/payments?order=asc&limit=20`);
  if (!r.ok) throw new Error(`Horizon answered ${r.status} for ${who}`);
  const swap = ((await r.json()) as any)._embedded.records.find((o: any) => /^path_payment/.test(o.type) && o.asset_code === "USDC" && o.to === who);
  if (!swap) throw new Error(`${who} never bought test USDC`);
  return swap.transaction_hash;
}

const [{ events }, ended] = await Promise.all([eventsOf(chain, gain.id, [sv.symbol("gain"), sv.symbol("rent"), sv.address(ref.owner), sv.u32(ref.n)]), gain.ended(ref)]);
const rentals: Record<string, any>[] = [];
let offer: { secs: string; price: string; floor: string } | undefined;
for (const e of events) {
  const [who, k, price, floor, start, end] = native(e.value) as [string, number, bigint, bigint, bigint, bigint];
  if (!args.includes(who)) continue;
  const terms = { secs: String(BigInt(end) - BigInt(start)), price: String(price), floor: String(floor) };
  if (offer && JSON.stringify(offer) !== JSON.stringify(terms)) throw new Error("these rentals have different terms: save them one by one");
  offer = terms;
  const s = ended.find((x) => x.who === who && x.k === Number(k));
  rentals.push({
    who, k: Number(k), usdc: await bought(who), rentTx: e.txHash, startsAt: Number(start), endsAt: Number(end),
    ...(s && { settled: { earned: s.earned, gain: String(s.gain), size: String(s.size), tx: s.tx, at: new Date(s.at * 1000).toISOString().replace(".000", "") } }),
  });
}
const missing = args.filter((a) => !rentals.some((r) => r.who === a));
if (missing.length) throw new Error(`no rental of ${id} by ${missing.join(", ")} in the last week`);
const file = into ?? `runs/gain-page-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
writeFileSync(`${ROOT}${file}`, `${JSON.stringify({
  kind: "jari-gain", from: "page", network: "testnet", at: new Date(rentals[0].startsAt * 1000).toISOString(),
  note: "Our own new wallets rented an agent with \"No gain, no rent\" on the page. Read from the chain afterwards by scripts/record-page-rentals.ts.",
  contract: gain.id, agent: like.agent, record: ref, offer, rentals,
}, null, 1)}\n`);
for (const r of rentals) console.log(`${r.who.slice(0, 8)}…  ${fromUnits(BigInt(offer!.price))} USDC from ${new Date(r.startsAt * 1000).toISOString().slice(11, 19)} to ${new Date(r.endsAt * 1000).toISOString().slice(11, 19)}  ${r.settled ? (r.settled.earned ? "went to the owner" : "went back") : "still waits"}`);
console.log(`saved ${file}`);
process.exit(0);
