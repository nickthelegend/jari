/** Advance the testnet settlement index while RPC still has the intervening ledgers. */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { connect } from "../src/deployments.js";
import { TESTNET } from "../src/network.js";
import { settlements, venues, type Archive } from "../src/customer-events.js";

const c = connect(JSON.parse(readFileSync(new URL("../../../deployments/testnet.json", import.meta.url), "utf8")));
if (c.chain.net.passphrase !== TESTNET.passphrase) throw new Error("This index is for testnet.");
const file = new URL("../src/settlements.json", import.meta.url);
const saved: Archive | null = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null;
if (saved && saved.contracts.join() !== venues(c).join()) throw new Error("The contracts have changed.");
const { oldestLedger, latestLedger } = await c.chain.server.getHealth();
const from = saved ? saved.through + 1 : Math.max(oldestLedger + 50, c.deployment.contracts.market.deployLedger);
if (from < oldestLedger) throw new Error("RPC no longer has the missing ledgers.");
const next = await settlements(c, from, latestLedger, 30);
if (next.through !== latestLedger) throw new Error(`The scan reached ledger ${next.through} of ${latestLedger}.`);
const index: Archive = {
  ...next, from: saved?.from ?? from, market: { ...saved?.market, ...next.market },
  jobs: { ...saved?.jobs, ...next.jobs }, rents: [...(saved?.rents ?? []), ...next.rents],
};
console.log(index.from, index.through, Object.keys(index.market).length, Object.keys(index.jobs).length, index.rents.length);
writeFileSync(file, JSON.stringify(index, null, 2) + "\n");
