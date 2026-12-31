// node example.mjs          check the records of our own trading agents
// node example.mjs G...     check another owner's
import { agentsOf, connect, foldEvents, readAgent, recallCalls, savedRecord } from "jari-sdk";
import testnet from "jari-sdk/testnet.json" with { type: "json" };

const OURS = "GB3T3ZH6GXEEN6CLTXQOQDLA6D7DYSDIS3E5O6X2H3J3KDUAFGWGC5NN", SERVER = "https://jari-api.201-18-198-162.sslip.io";
const owner = process.argv[2] ?? OURS;
const { chain } = connect(testnet);

/** The agents work while you look: a call made between two reads gets a second and a third look. */
async function check(found) {
  for (let look = 1; ; look++) {
    const agent = await readAgent(chain, found);
    // Public servers forget events after a week. A copy may come from anywhere, because the hash on Stellar decides.
    const copy = owner === OURS ? (await savedRecord(SERVER, agent.name)).events : [];
    const { calls, events } = await recallCalls(chain, agent, copy);
    const complete = foldEvents(events) === agent.chain;
    if (complete || look === 3) return { agent, calls, complete };
    await new Promise((r) => setTimeout(r, 5000));
  }
}

let bad = 0;
for (const found of await agentsOf(chain, testnet.contracts.record.contract, owner)) {
  const { agent, calls, complete } = await check(found);
  if (!complete) bad++;
  const usd = (Number(agent.account) / 1e7 - 10_000).toFixed(2);
  console.log(`${agent.name}: ${agent.made} calls, ${agent.won} won, ${agent.lost} lost, ${agent.missed} missed, ${usd} test dollars. ` + (complete ? `All ${calls.length} fit the hash on Stellar.` : "Some calls can't be seen, or don't fit."));
}
process.exit(bad ? 1 : 0);
