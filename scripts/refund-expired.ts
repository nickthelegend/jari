/**
 * Give the money of every expired job back to its buyer. The escrow lets anyone
 * do this after a job's deadline, so a fresh wallet with no key is enough: a
 * worker that went silent, or a page that was closed halfway, costs the buyer
 * nothing but time.
 *
 *   pnpm refund:expired
 */
import { Keypair } from "@stellar/stellar-sdk";
import { ensureFunded, explorer } from "../packages/sdk/src/index.ts";
import { pumasi } from "./lib.ts";

const p = pumasi();
const count = Number(await p.escrow.jobCount());
const open = (await p.escrow.jobs(Array.from({ length: count }, (_, i) => i))).filter((j) => j.status === "Open");
const due = open.filter((j) => Number(j.deadline) * 1000 < Date.now());
for (const j of open) if (!due.includes(j)) console.log(`job #${j.id} is still open until ${new Date(Number(j.deadline) * 1000).toISOString()}`);
if (!due.length) console.log("no expired job holds money");
else {
  const me = Keypair.random();
  await ensureFunded(p.chain, me.publicKey());
  let failed = 0;
  for (const j of due) {
    try {
      const r = await p.escrow.refundExpired(me, j.id);
      console.log(`job #${j.id}: refunded to its buyer\n  ${explorer.tx(r.hash)}`);
    } catch (e) {
      failed++;
      console.log(`job #${j.id}: not yet (${(e as Error).message.split("\n")[0].slice(0, 160)})`);
    }
  }
  if (failed) process.exitCode = 1;
}
