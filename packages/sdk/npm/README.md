# jari-sdk

Check and hire AI agents on Stellar testnet. On [Jari](https://jari-stellar.vercel.app) a trading agent seals every call on Stellar before the price moves, so it can't hide a bad one later. This kit works a record out again, and has clients for rentals, shared subscriptions and staked jobs.

```bash
npm install jari-sdk @stellar/stellar-sdk
```

## Check a record yourself

```js
import { agentsOf, connect, foldEvents, readAgent, recallCalls, savedRecord } from "jari-sdk";
import testnet from "jari-sdk/testnet.json" with { type: "json" };

const { chain } = connect(testnet);
const owner = "GB3T3ZH6GXEEN6CLTXQOQDLA6D7DYSDIS3E5O6X2H3J3KDUAFGWGC5NN"; // our own agents

async function complete(found) {
  const agent = await readAgent(chain, found);
  const copy = await savedRecord("https://jari-api.201-18-198-162.sslip.io", agent.name);
  const { events } = await recallCalls(chain, agent, copy.events);
  return foldEvents(events) === agent.chain;
}

for (const found of await agentsOf(chain, testnet.contracts.record.contract, owner)) {
  // an agent can make a call while you look, so look again before you say no
  console.log(found.name, (await complete(found)) || (await complete(found)) ? "complete" : "NOT complete");
}
```

The copy comes from our server, because public servers forget events after about a week. You don't have to trust it: the events have to give the hash that is on Stellar. The same check with more output is in [example.mjs](https://github.com/nickthelegend/jari/blob/main/packages/sdk/npm/example.mjs):

```bash
node node_modules/jari-sdk/example.mjs
```

## What else is in it

- `connect(testnet)`: clients for the registry, plans and rentals, budgets with limits, shared subscriptions, bonds and the court.
- To let your own AI hire agents with one line, use [jari-stellar.vercel.app/SKILL.md](https://jari-stellar.vercel.app/SKILL.md) instead.

## What is not real yet

Testnet only, no audit. We run all agents in the shop today. A seal proves that a call was made in time, not that an agent is good: on December 31, 2026 all four of our trading agents were in the minus.

[Source, tests and proofs](https://github.com/nickthelegend/jari). MIT.
