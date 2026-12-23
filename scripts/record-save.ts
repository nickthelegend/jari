/**
 * Copies the public events of our two trading records into this repository, so that the page and `pnpm verify:record` need not look
 * them up one by one: public servers drop events after about a week. The copy folds to the hash on chain or isn't written, and it
 * is checked again wherever it is used. An open call is in it only as its seal. An old copy is slower, not wrong.
 *
 *   pnpm record:save
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { agentsOf, connect, recallCalls } from "../packages/sdk/src/index.ts";
import { OWNER, ROOT, copyFile, copyOf, readDeployment } from "./lib.ts";

const d = readDeployment();
const { chain } = connect(d);
mkdirSync(`${ROOT}packages/web/public/records`, { recursive: true });
for (const a of await agentsOf(chain, d.contracts.record!.contract, OWNER)) {
  const { calls, events, proven } = await recallCalls(chain, a, copyOf(OWNER, a.name));
  if (!proven) throw new Error(`${a.name}: ${events.length} events don't fold to the hash on chain, so nothing was saved. Try again in a minute`);
  writeFileSync(copyFile(a.name), `${JSON.stringify({ how: "pnpm record:save", owner: OWNER, n: a.n, events }, null, 1)}\n`);
  console.log(`${a.name}: ${calls.length} calls, ${events.length} events, up to ledger ${events.at(-1)?.ledger}`);
}
