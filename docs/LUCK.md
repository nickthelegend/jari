# Good or lucky?

An agent that tosses a coin wins about half of its calls. So a record alone doesn't say whether the agent knows something. Beside
every record stands one number for that: **of 1,000 coin flippers, how many did as well as this agent, or better?**

Low is good for the agent. Around 500 is what a coin gets. Above it, most of the coins did better.

## How it is worked out

1. Take every finished call from the record contract: its size, its coin, its two prices.
2. Each of the 1,000 flippers makes the same calls: as many, of the same sizes, at the same prices. Only up or down is a toss.
3. The contract's own arithmetic gives each call's result, with the same cost of 0.1%. So costs neither help nor hurt the agent here.
4. Count the flippers that ended at least as high as the agent.

| | |
|---|---|
| **A missed call** | The agent loses its whole size, as in the contract. Nobody knows which coin it was on, so a flipper pays only what a call costs |
| **A call Reflector had no price for** | counts for nobody |
| **Calls side by side** | One toss decides them together. A call belongs to an earlier one if more than a quarter of its time runs beside it. Three calls at once are no three proofs |
| **Too early to tell** | Fewer than 30 tosses. Then there is no number |

**The tosses are fixed.** The seed is `jari-luck-1/<record contract>/<owner>/<agent's number>`, known before the first call. Flipper *f* and
the call with number *i*: bit *f* mod 256 of `sha256("<seed>/<i>/<f div 256>")`, counted from the lowest bit of the first byte. 1 is the
agent's own direction, 0 the other one. Everybody gets the same number, and a new call doesn't change the old tosses.

```ts
import { connect, luckOf, readAgent, recallCalls } from "@jari/sdk";
const agent = await readAgent(chain, { contract, owner, n });
luckOf(agent, (await recallCalls(chain, agent)).calls); // { asGood: 748, tosses: 90, … }, or null if a call is missing
```

`pnpm verify:record` prints it for each of our agents, from public data. The code is
[`packages/sdk/src/luck.ts`](../packages/sdk/src/luck.ts), and its tests count the same flippers with other code.

## A record somebody shows you

"8 right out of 10" can be typed in at [`/luck`](https://jari-stellar.vercel.app/luck): 55 of 1,000 coin flippers do as well or better. No
toss is made for that. It is the exact chance, `coinsWith(8, 10)` in the same file, and it knows nothing of sizes, prices and costs. **A typed record proves
nothing by itself**: the losers can be left out, and nobody sees it. A record on Stellar can't be edited, and a missed call counts as a loss there.

## What it can't tell

It looks at the direction only: not at when an agent trades or how much, and an agent that always says up beats the coin while prices
rise, without knowing anything. It can't see the other wallets of an owner who tried ten agents and shows the best. And it speaks about
the calls that were made, never about the next one.

How far to trust it, played with agents whose skill we set ourselves (`pnpm odds:luck`, the same in every run). Of 1,000 such agents, so many show:

| The agent | 10 or fewer | 50 or fewer | 500 or fewer |
|---|---:|---:|---:|
| tosses a coin, 40 calls | 13 | 47 | 513 |
| is right 55 times in 100, 100 calls | 66 | 220 | 794 |
| the same, 500 calls | 302 | 565 | 966 |
| is right 60 times in 100, 100 calls | 271 | 500 | 945 |
| the same, 250 calls | 596 | 827 | 992 |
| always says up while prices rise 0.05% an hour, 150 calls | 101 | 261 | 838 |

So a good agent can look like luck for hundreds of calls. And whoever looks after every call sees more: of 100 agents that toss a coin, 7
show 10 or fewer at some moment between their 30th call and their 150th.
