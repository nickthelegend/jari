/**
 * Pay for the storage of everything Jari has on testnet, from outside: no redeploy, and nothing in an entry changes.
 *
 * The price of storage follows how full the whole network is. On 22 December 2026 it was up to 190 test XLM for a kilobyte
 * for 30 days, and 0.20 an hour later. So the cheap days are for paying as far ahead as the network allows, 180 days. It matters
 * most for the market, the registry and the budgets: they renew themselves, and the caller of that moment gets the bill.
 *
 *   pnpm extend:storage                          how long each is kept, and today's price of the longest; sends nothing
 *   pnpm extend:storage --send --most 1000       pay, unless all of it costs more than 1,000 test XLM
 *
 * A new wallet from Friendbot pays, and gives what it has left to the agents' owner. No key is kept.
 */
import { Keypair, Operation, TransactionBuilder, type xdr } from "@stellar/stellar-sdk";
import { costToKeep, ensureFunded, keep, storagePrice } from "../packages/sdk/src/index.ts";
import { dateOf, everything, longest } from "./kept.ts";
import { OWNER, jari } from "./lib.ts";

const arg = (n: string) => (process.argv.includes(n) ? process.argv[process.argv.indexOf(n) + 1] : undefined);
const most = Number(arg("--most"));
const send = process.argv.includes("--send");
if (send && !(most > 0)) throw new Error("--send needs --most, the test XLM all of it may cost");

const p = jari();
const { chain } = p;
const DAY = 17_280; // ledgers
const far = await longest(chain);
const { groups, now } = await everything(p);
const xlm = (stroops: bigint | string) => (Number(stroops) / 1e7).toFixed(2);
const day = (ledger: number) => dateOf(ledger, now).toISOString().slice(0, 10);
console.log(`1 KB for 30 days costs ${(await storagePrice(chain)).toFixed(2)} test XLM now. The network keeps nothing for more than ${Math.floor(far / DAY)} days, until ${day(now + far)}.\n`);

let total = 0n;
const todo: { name: string; keys: xdr.LedgerKey[] }[] = [];
for (const g of groups) {
  if (!g.entries.length) throw new Error(`nothing found for ${g.name}: is the list of keys right?`);
  const first = Math.min(...g.entries.map((e) => e.until));
  // less than a day away from the longest is the longest
  const short = g.entries.filter((e) => e.until < now + far - DAY).map((e) => e.key);
  let cost = 0n;
  for (let i = 0; i < short.length; i += 40) {
    const keys = short.slice(i, i + 40);
    cost += await costToKeep(chain, keys, far / DAY);
    todo.push({ name: g.name, keys });
  }
  total += cost;
  console.log(`${g.name.padEnd(36)} ${String(g.entries.length).padStart(3)} entries, the first kept until ${day(first)}  ${short.length ? `${xlm(cost)} XLM for the longest` : "all of it as long as it gets"}`);
}
console.log(`\n${xlm(total)} test XLM in all`);
if (!send || !todo.length) console.log("Nothing sent.");
else if (Number(total) / 1e7 > most) throw new Error(`that is more than the ${most} you allowed; nothing sent`);
else {
  const payer = Keypair.random();
  await ensureFunded(chain, payer.publicKey());
  for (const t of todo) {
    const tx = await keep(chain, payer, t.keys, far / DAY);
    console.log(`${t.name.padEnd(36)} ${String(t.keys.length).padStart(3)} entries, ${xlm(tx.feeCharged!)} XLM  ${tx.hash}`);
  }
  const back = new TransactionBuilder(await chain.server.getAccount(payer.publicKey()), { fee: "10000", networkPassphrase: chain.net.passphrase })
    .addOperation(Operation.accountMerge({ destination: OWNER }))
    .setTimeout(60)
    .build();
  back.sign(payer);
  console.log(`what was left went to the owner  ${(await chain.send(back, "give the rest to the owner", undefined, Date.now())).hash}`);
}
