/**
 * Pay for Jari's contracts' storage from outside, without redeploying. Anyone may, and nothing in a contract changes.
 *
 * The market, the registry and the budgets renew themselves: the first call made when less than 7 days are left pays for
 * 30 more. (The record and the split never do: after their date nobody can call them until somebody pays to restore them.) When testnet's storage is dear that is more than any wallet can pay, and renting would stop. Paid for early
 * enough, that call never comes.
 *
 *   pnpm extend:storage                                  how long each is kept, and today's price of more; sends nothing
 *   pnpm extend:storage --send --most 25000              pay, unless the whole of it costs more than 25,000 test XLM
 *   ... --until 2027-01-31T19:36Z                        no renewal before then (default)
 *   ... --all                                            the contracts of the earlier work too
 *
 * A new wallet pays for each contract, from Friendbot, and gives what it has left to the owner's account. No key is kept.
 */
import { Keypair, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { costToKeep, ensureFunded, keep, spendable } from "../packages/sdk/src/index.ts";
import { DAY, dueOf, kept, type Kept } from "./kept.ts";
import { jari, readDeployment } from "./lib.ts";

const arg = (n: string) => (process.argv.includes(n) ? process.argv[process.argv.indexOf(n) + 1] : undefined);
const until = new Date(arg("--until") ?? "2027-01-31T19:36:00Z");
const most = Number(arg("--most"));
const send = process.argv.includes("--send");
if (Number.isNaN(until.getTime())) throw new Error("--until needs a date, like 2027-01-31T19:36Z");
if (send && !(most > 0)) throw new Error("--send needs --most, the test XLM all of it may cost");

const d = readDeployment() as any;
const { chain } = jari();
const day = (t: Date | number) => new Date(t).toISOString().slice(0, 16).replace("T", " ");
const contracts = kept(d, process.argv.includes("--all") ? ["market", "registry", "budget", "record", "split", "escrow", "referee", "intents"] : undefined);
/** Days from now that a contract has to be kept, so that nothing is due before `until`. */
const days = (c: Kept) => (until.getTime() - Date.now()) / DAY + c.early;

let total = 0;
const todo = [];
for (const c of contracts) {
  const { ends, due } = await dueOf(chain, c);
  const short = days(c) - (ends - Date.now()) / DAY;
  let xlm = 0;
  if (short > 0.01) {
    xlm = Number(await costToKeep(chain, c.keys, days(c))) / 1e7;
    todo.push(c);
  }
  total += xlm;
  console.log(`${c.name.padEnd(9)} kept until ${day(ends)}, ${c.early ? `renews itself from ${day(due)}` : "never renews itself".padEnd(35)}  ${xlm ? `+${short.toFixed(1)} days: ${xlm.toFixed(0)} XLM` : "far enough"}`);
}
console.log(`${total.toFixed(0)} test XLM in all, so that nothing is due before ${day(until)} UTC`);
if (!send) console.log("Nothing sent.");
else if (total > most) throw new Error(`that is more than the ${most} you allowed; nothing sent`);
else
  for (const c of todo) {
    const payer = Keypair.random();
    await ensureFunded(chain, payer.publicKey());
    let topUps = 0;
    chain.onTopUp = () => topUps++;
    const tx = await keep(chain, payer, c.keys, days(c));
    const left = await chain.server.getAccount(payer.publicKey());
    const back = new TransactionBuilder(left, { fee: "10000", networkPassphrase: chain.net.passphrase }).addOperation(Operation.accountMerge({ destination: d.accounts.owner })).setTimeout(60).build();
    const has = Number(await spendable(chain.server, payer.publicKey())) / 1e7;
    back.sign(payer);
    const gave = await chain.send(back, "give the rest to the owner", undefined, Date.now());
    console.log(`${c.name.padEnd(9)} paid ${(Number(tx.feeCharged) / 1e7).toFixed(2)} XLM after ${topUps} top-ups  ${tx.hash}\n          kept until ${day((await dueOf(chain, c)).ends)}; ${has.toFixed(0)} XLM left went to the owner  ${gave.hash}`);
  }
