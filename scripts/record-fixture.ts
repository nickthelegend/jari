/**
 * Saves one agent's record and its events as they are on testnet, for the SDK's unit tests.
 *
 *   npx tsx scripts/record-fixture.ts 1
 */
import { writeFileSync } from "node:fs";
import { connect, readAgent, recordEvents, sv } from "../packages/sdk/src/index.ts";
import { ROOT, readDeployment } from "./lib.ts";

const deployment = readDeployment();
const { chain } = connect(deployment);
const { contract, owner } = { contract: deployment.contracts.record!.contract, owner: "GB3T3ZH6GXEEN6CLTXQOQDLA6D7DYSDIS3E5O6X2H3J3KDUAFGWGC5NN" };
const ref = { contract, owner, n: Number(process.argv[2]) };
const read = async () => (await chain.entries(contract, [sv.vec([sv.address(owner), sv.u32(ref.n)])]))[0]!.toXDR("base64");

// the entry and the events are two reads; the same entry before and after means nothing happened in between
let entry: string, events, readAt: number;
do {
  entry = await read();
  events = await recordEvents(chain, ref);
  readAt = Math.floor(Date.now() / 1000);
} while (entry !== (await read()));
const file = `${ROOT}/packages/sdk/test/fixtures/record.json`;
writeFileSync(file, `${JSON.stringify({ how: `npx tsx scripts/record-fixture.ts ${ref.n}`, readAt, ref, entry, events }, null, 1)}\n`);
console.log(`${file}: ${events.length} events, ${(await readAgent(chain, ref))!.made} calls`);
