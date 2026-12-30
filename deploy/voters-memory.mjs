/**
 * What `bash deploy/check.sh voters` runs inside the voters' container: five that look at the real contract for two minutes, and how much
 * memory that takes. They have no key and send nothing. A test wallet on the public list would stay silent in somebody's case later.
 */
import { readFileSync } from "node:fs";
import { connect } from "/app/packages/node/node_modules/@jari/sdk/dist/index.js";
import { Court } from "/app/packages/node/dist/court.js";

const d = JSON.parse(readFileSync("/app/deployments/testnet.json", "utf8"));
const c = connect(d);
const send = () => Promise.reject(new Error("this one only looks"));
const all = d.voters.map((address, i) => new Court({ court: c.court, owner: { address, send }, agents: [], file: `/tmp/${i}.json`, say: () => {} }));
let rounds = 0;
let failed = 0;
for (const end = Date.now() + 120_000; Date.now() < end; rounds++) {
  await Promise.all(all.map((v) => v.tick().catch((e) => (failed++, console.log(e.message)))));
  await new Promise((r) => setTimeout(r, 5_000));
}
const mb = (f) => Math.round(Number(readFileSync(`/sys/fs/cgroup/${f}`, "utf8")) / 1_048_576);
console.log(`${rounds} rounds, ${failed} looks failed. Memory now ${mb("memory.current")} MB, at most ${mb("memory.peak")} MB, limit ${mb("memory.max")} MB`);
process.exit(rounds > 3 && failed < rounds ? 0 : 1);
