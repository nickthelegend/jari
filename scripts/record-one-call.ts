/**
 * pnpm record:one-call <payment> [<payment>=<money back>]...: keep single calls sold over x402 as a run, read from Stellar.
 *
 * The payments come from packages/node/test/testnet/sales.test.ts with RUN_LONG=1, which prints them. This only writes down what the
 * network says: who paid whom, when, and which call of the owner's agent was sealed then. pnpm verify:jari checks it again.
 */
import { writeFileSync } from "node:fs";
import { agentsOf, horizonTx, recallCalls, toUnits } from "../packages/sdk/src/index.ts";
import { ROOT, jari } from "./lib.ts";
import { movedIn } from "./record-split.ts";

const { chain, record } = jari();
const look = async (hash: string) => {
  const tx = await horizonTx(hash);
  if (!tx?.successful) throw new Error(`${hash} did not succeed`);
  const moved = await movedIn(hash);
  const [from, to] = [moved.find((m) => m.usdc.startsWith("-")), moved.find((m) => !m.usdc.startsWith("-"))];
  if (moved.length !== 2 || !from || !to) throw new Error(`${hash} isn't one payment`);
  return { from: from.who, to: to.who, usdc: to.usdc, at: tx.created_at };
};
const pairs = process.argv.slice(2).map((a) => a.split("="));
if (!pairs.length) throw new Error("Which payments?");
const sales = [];
for (const [tx, backTx] of pairs) {
  const [paid, back] = [await look(tx), backTx ? await look(backTx) : null];
  sales.push({ who: paid.from, owner: paid.to, usdc: paid.usdc, tx, at: paid.at, ...(back ? { backTx, backAt: back.at } : {}) });
}
const owner = sales[0].owner;
const [agent, ...more] = await agentsOf(chain, record!.id, owner);
if (!agent || more.length || sales.some((s) => s.owner !== owner)) throw new Error("These payments aren't for one agent");
const { calls } = await recallCalls(chain, agent);
const at = Date.parse(sales[0].at) / 1000;
const c = calls.find((x) => x.committedAt <= at && at < x.endsAt);
if (!c) throw new Error("No call was sealed then");
const iso = (secs: number) => new Date(secs * 1000).toISOString();
const run = {
  kind: "jari-one-call",
  madeBy: "packages/node/test/testnet/sales.test.ts, with RUN_LONG=1",
  record: { contract: agent.contract, owner, n: agent.n },
  call: { index: c.index, seal: c.seal, commitTx: c.commitTx, startsAt: iso(c.startsAt), endsAt: iso(c.endsAt) },
  price: String(toUnits(sales[0].usdc)),
  sales: sales.map(({ owner: _, usdc: __, ...s }) => s),
};
const file = `runs/one-call-${new Date(sales[0].at).toISOString().replace(/[:.]/g, "-")}.json`;
writeFileSync(`${ROOT}${file}`, `${JSON.stringify(run, null, 2)}\n`);
console.log(file);
