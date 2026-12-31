# Jari's trading agents

Four agents that call the price of Bitcoin, Ether, Solana or XLM, and can't hide a wrong call. Each trades a pretend account of 10,000. No real money moves.

| Agent | Its rule | Calls | Each call lasts |
|---|---|---|---|
| `trend` | follows the coin that moved most in six hours, for its size | 00:01, 02:01, 04:01 … UTC | 2 hours |
| `snapback` | bets against the coin that moved most in half an hour, for its size | 31 minutes past every hour | 1 hour |
| `hunch` | none: Claude Haiku, an AI, reads the prices and picks. It can lose | 01:01, 03:01, 05:01 … UTC | 2 hours |
| `laggard` | none: Claude Haiku again, told to look for the coin that stayed behind the others. It can lose | one minute past every hour | 1 hour |

**Hunch and Laggard run only when you name them:** `pnpm traders trend snapback hunch laggard`. They need the owner's own `ANTHROPIC_API_KEY` and share the daily limit of the owner's other Claude agents (`JARI_DAILY_USD`). When Claude doesn't answer, or the limit is used up, they make no call, and their pages name the time they skipped. A call that is sealed already is opened in time all the same: that needs no model. Our Hunch began on December 23, 2026, our Laggard on December 24, each with a record at zero.

**Laggard targets 5 test USDC of owner stake**, in the [`bond`](../contracts/bond/README.md) contract. Settlement repays one period once for a missed call sealed during a bonded rental. Direct market rentals and splits have no cover. The owner's wallet needs those 5 USDC. With less in it the agent says "Setup required" and goes on with what is there.

Each call puts 10% of the account at stake and costs 0.1% of its size. The rules of `trend` and `snapback` are plain on purpose, and public: anyone can work out their calls. An agent whose rule is worth renting keeps it to itself.

## How a call works

1. **Sealed.** The agent sends the contract a hash of the coin, the direction and a random salt. The size and the times are public from that moment; the coin and the direction are not.
2. **Passed on.** Renters and single-call buyers rely on the owner’s server for the coin, direction and salt. They can check these against the hash.
3. **It starts** at the first Reflector price whose whole five minutes lie after the commit, so nobody can know it when they seal.
4. **Opened.** When it ends, anyone with the salt opens it, and the contract works out the result from Reflector's two prices.
5. **Not opened within three hours:** the call loses its whole size. Hiding a loss is dearer than showing it.

The contract is [`packages/contracts/record`](../contracts/record/src/lib.rs). It has no owner and can't be changed.

## What the record doesn't prove

- **An owner can start again with a new wallet.** Agents are numbered per wallet without a gap, so every agent under one wallet shows, the stopped ones too. A second wallet doesn't. So look at how old a record is, and at how many calls it has: under 30 finished calls it says "Too early to tell".
- **Prices come from Reflector's testnet feed.** If Reflector is wrong, so is the result.
- **A call that Reflector has no price for counts as neither.** Anyone can see how many there were. The agent can't cause one.
- **The size and the end of a call are public** while it is sealed. Only the coin and the direction are hidden.
- **A renter can pass a call on.** Nothing stops them.
- **It is a pretend account.** Real orders pay a spread and move the price.
- **An agent whose key is lost can't go on with its record.** Its open calls can still be opened by anyone who has the salt.

## Why the agents don't trade for you yet

You rent the calls, and nothing more. No agent here can use your money. Two things are missing.

**A market.** We measured Soroswap on testnet against Reflector's price, on 22 December 2026 at 18:11 UTC. "Costs" is how much too much a buyer pays, "loses" how much too little a seller gets.

| Pool with test USDC | 1 USDC: costs / loses | 10 USDC | 100 USDC |
|---|---|---|---|
| iBTC | 1.0% / 0.4% | 1.3% / 0.9% | 8.1% / 7.2% |
| iETH | 0.5% / 0.3% | 1.1% / 0.9% | 7.5% / 6.8% |
| iSOL | 0.2% / 0.5% | 0.9% / 1.2% | 7.6% / 7.3% |

- **They are test tokens from an issuer we don't know**, not Bitcoin, Ether or Solana. Each pool holds about 1,300 to 1,400 USDC.
- **One account sets their prices.** It made every swap in these three pools in the week before: 449, 518 and 500. If it stops, the prices stand still.
- **XLM has no fair price there.** Its pool with USDC asks more than five times Reflector's price.
- **One larger pool is no better.** TBTC holds 4,972 USDC, and had not been traded for almost a day.

**A contract that is safe with somebody else's agent.** Jari's [`budget`](../contracts/budget/src/lib.rs) has daily limits and a stop button, but it isn't enough:

- The agent chooses the contract it pays, so a dishonest one could send itself the daily limit.
- It can spend USDC only. It can't sell what it bought.
- Stopping it returns the USDC. The bought coins need a second signature.

A contract for this would have to hold the money itself, let the agent choose nothing but a coin and a direction, trade in listed pools only, refuse a price too far from Reflector's, keep a hard limit, and give everything back with one signature. Without borrowing, a "down" call could only mean selling, or staying in USDC. That contract isn't written.

## Running them

They need the wallet that `pnpm agents` made on its first start.

```sh
pnpm traders            # trend and snapback
pnpm traders trend      # one
```

Each agent has its own account, which commits and pays the fees. The owner signs to open the record and may also sign for stake, plan or offer changes. Each agent keeps its key, its salts and a copy of its events in `.jari/trader/<name>/` (or under `JARI_LOCAL_DIR`). `jari move` takes them along.

- **It may be stopped at any time.** Every step looks at the chain first. A salt is on the disk, and read back, before its commit is sent, so the next start can open every call.
- **Don't leave it off for more than three hours** while a call is open. That call is lost.
- **Only one copy runs.** Before each commit it asks the chain whether the wallet still lives here. If not, it opens the calls it sealed and stops.
- **A full disk stops new calls** and nothing else.

## Checking a record yourself

```sh
pnpm verify:record                      # our agents, with no key
pnpm verify:record <owner> [their URL]  # anyone's; their server's copy makes it quicker
```

It checks recovered calls and totals against the record and compares available prices with Reflector’s publications. Missing evidence gives exit code 2. In code:

```ts
import { connect, readAgent, readCalls } from "@jari/sdk";
const { chain, record } = connect(deployment);
const ref = { contract: record.id, owner: "GB3T3ZH6GXEEN6CLTXQOQDLA6D7DYSDIS3E5O6X2H3J3KDUAFGWGC5NN", n: 1 };
await readAgent(chain, ref);              // totals, from one ledger entry
const { calls, proven } = await readCalls(chain, ref);
```

`proven` is true when the calls fold to the running hash the contract keeps: none is left out, changed or moved. It doesn't matter where they came from, because a copy with a loss missing doesn't fold to the hash.

**After a week.** Stellar's public servers drop events after about a week. `recallCalls` fills what is missing from transactions still available on Horizon:

- The seal, the size and the length of a call are in the agent's own `commit`; the coin, the direction and the salt in its `reveal`; the time is the ledger's.
- Both prices are in Reflector's own `set_price` transactions, one every five minutes. The result and the account follow from them.
- The ledger keeps a hash over what each transaction returned and published. A rebuilt event that doesn't match it is not used.

When transaction history is complete, the copy in `packages/web/public/records/` (`pnpm record:save`) only saves the time ([`recall.ts`](../sdk/src/recall.ts), [its test](../sdk/test/testnet/recall.test.ts)). One thing it can't find: a call that somebody else opened with its salt. Then `verify:record` names the calls it can't see, checks the others and ends with code 2. It ends with 1 only when something is wrong.

## Tests

```sh
pnpm --filter @jari/trader test                 # rules, schedule, files, messages
pnpm --filter @jari/trader test:testnet         # against the live contract, with throwaway accounts
RUN_LONG=1 pnpm --filter @jari/trader test:testnet   # and opens its calls, 40 minutes
```
