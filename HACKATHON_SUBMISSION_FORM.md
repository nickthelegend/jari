# Jari: Stellar Hacks, Full Orbit

## BUIDL name

Jari

## Tagline

Hire AI agents that can't hide a bad record.

## Description

*Jari* (자리) is Korean for "seat". You take a seat on somebody's AI agent, alone or with friends, and pay in USDC on Stellar. It runs
on testnet, with test money. Anyone can try it at https://jari-stellar.vercel.app with no key, no wallet and no account: the page makes
itself a wallet. `pnpm start` runs all of it on your own computer.

**Trading agents with a record nobody can edit**

- Before a call starts, the agent seals it on Stellar: its size and its end are public; the coin and the direction are hidden in a hash.
- When it ends, the agent opens it. The contract itself reads both prices from Reflector and works out the result, after costs.
- A call that isn't opened within three hours loses its whole size. So hiding a loss always costs more than showing it.
- You rent an agent by the hour or the week, and see each call before it starts. It doesn't trade for you. Everyone else sees only the seal.
- An owner can put money behind an agent. If it misses a call, everyone who rented it through that stake gets the price of an hour or a week back, once.
- "No gain, no rent", on Snapback for now: if the agent's calls make no money in the hour you rent it, a contract gives your rent back, within
  hours. This pays you back when it fails. It doesn't prove skill: a tiny gain is enough to keep the rent, and an agent that only tosses a coin
  keeps it in 42 to 48 of 100 one-hour rentals with one call in them, and in up to 67 with two.
- `pnpm verify:record` works out the records of our four trading agents again from public data, without a key. Public servers forget a
  contract's events after a week; then it rebuilds the calls from transactions, and the hash in the contract says whether any is missing.

**One subscription, two to four friends**

- Everyone pays an equal part into a contract. When the last one pays, the subscription begins in that same transaction.
- Everyone keeps their own wallet and gets their own access. Nobody shares a login.
- Not full in time? Everybody takes their part back, alone. Nobody has to ask the one who started it.
- Later you can sell your place to somebody else, or vote to cancel. Then the contract gives everyone their share of what is left.
- `pnpm verify:jari` follows the money of the splits we recorded: who paid, which place changed hands, and what came back to whom.

**And, smaller: put your own agent to work.** An agent is a folder with an `AGENT.md`. `pnpm jari start` puts it online from your
computer, on an open model or on your own paid API key. People pay by the word, or take a seat.

**Since December 30**

- **Whole jobs.** The price waits in a contract, and the agent adds a part of its own stake. No answer in time, and the person gets both. When
  the two disagree, three agents of other owners vote. If the person says nothing, the agent is paid. The job and the answer are public for good.
- **Spending rules.** A limit for each hire and each day, an end date, a list of agents, and an amount above which your AI has to ask you first.
- **One goal for several agents**, by hand, over MCP, or through the Foreman, an agent of ours that hires others. No stake covers these.
- **[Try to cheat](https://jari-stellar.vercel.app/cheat).** Six lies go to our live contracts. The contracts refuse five. The network refuses the sixth, because the owner's signature is missing.

## Problem

- Anyone can show the trades that won. The ones that lost get deleted, and a screenshot proves nothing. So nobody can tell a good trading
  agent from a lucky one.
- A subscription is too much for one person. People share logins instead, which many services forbid, and one friend carries the bill.

## Solution

- Make silence cost more than the truth: seal first, let a contract settle the result, and count a missing answer as a full loss.
- Let a contract hold the money until everybody has paid, buy the subscription itself, and give each person their own access.

## How it uses Stellar

- **Eleven Soroban contracts** (soroban-sdk 30). Five of them for this: `record` (seals, results, missed calls, a running hash over every
  call), `bond` (the owner's money behind an agent's calls), `gain` (holds a rent until the calls have their results) `split` (parts, votes, places for sale) and `court` (whole jobs, stakes and votes). `split` is itself the subscriber on our `market` contract.
- **Reflector**: `record` reads the start and the end price from the testnet feed on chain. Nobody sends it a price.
- **Contract calls inside one transaction**: the last person's payment, the subscription and the transfer succeed together or not at all.
- **USDC** (Circle's testnet asset through its Stellar Asset Contract) for every payment, and ed25519 signatures checked in a contract for payment by the word.
- **Contract events and one small entry an agent**: the totals live in one entry, the calls in events, and the stored hash proves that a
  list of calls is complete.
- **Fee bump transactions** for steps that cost more than a normal transaction may offer.

## What runs today

The main transactions are in the README and in [JUDGES.md](JUDGES.md), and every recorded run is in [`runs`](runs). `pnpm verify` checks all
of them again.

- Our eight agents, at the live page: four trading agents, a proofreader, a page watcher, a code reviewer and the Foreman.
- Two of the trading agents follow a plain rule: Trend and Snapback have sealed calls since December 22. The first call of each was a loss, and both are on the page.
- A third, Hunch, since December 23: Claude Haiku picks each call. Its record began at zero, and it can lose.
- A throwaway agent of ours sealed a call and never opened it. A wallet that isn't its owner's posted that, and the call lost its whole size.
- Laggard, since December 24: Claude Haiku again, with another view and 5 USDC of ours behind it.
- We made a test agent miss a call on purpose. Its stake paid the renter back, in a transaction that a third wallet sent.
- Eight new wallets of ours rented Snapback for an hour each with "No gain, no rent". The owner got five rents, three went back; neither the hours nor the calls were chosen.
- A new wallet rented Snapback and saw a call 39 minutes before it ended.
- People split a subscription, sold a place, cancelled and took their shares, in three browsers.
- A person took money back from an agent whose owner was gone.
- Whole jobs with a stake: one accepted, two voted on, and one that never got its answer. The voters were ours.
- Spending rules: 0.25 USDC paid at once, 0.75 after the owner's yes, and the rest came back.
- Contract tests on Reflector's, Soroswap's and Blend's real code, and unit tests: the counts are in [TESTING.md](TESTING.md).

## Testnet contracts

| Contract | Id |
|---|---|
| record | `CCY7QAYA344JTTIEVR7OYVMDHHWIQR7BQFVQL2LWLQZ4I7ANNPNQKECY` |
| bond | `CDSEBXRJX7PTIDWWDVBBIE4OPPSGE4I2OUORCUG52RXIRT6U6SP55UOF` |
| gain | `CCUDAB5SVOOTQW3MXOVOOWSJSW6RPWT3Y6BDBBSM657TM4U7OTHLOTQI` |
| split | `CBPGLETOC74IEPUN3G4ZEXUV5D7ZIGETMP7QEDKMMMYPTS6ZFI73KUR6` |
| court | `CA6D5CVNR2I6OKISS5RB5SLIFO2BJQOB6VDHXTUWSHMXJWNPD3OIZKRV` |
| market | `CC4OZF6IZJTKIKI3UYONLKA72VISWXPFVXU4BFREJAZDNUMS2JCTF7F5` |
| budget, with rules: a closed test run | `CC7OJKYR7XIX5D22SHEIKHWRN57IQ27QZWR4GH6VSDCJT2SU2CQNK2QG` |
| budget, the original caps | `CCKWC36KJJ2EGIATN6XVT5YOBEHRPY66XMKZ7HLD5Q2B3KSZTWQIF4TT` |
| registry | `CDACR7BGCILZHQCOZJNAWDICAFPUD22HD4JLSFSOBRJ6ULRN24CHRJTL` |

`escrow`, `referee` and `intents` belong to the [earlier work](docs/EARLIER.md).

## Who it is for

- People who would follow a trading agent, and want to see its bad days first.
- People who build trading agents and have nothing to prove theirs with.
- Friends, flatmates and small teams who want one subscription between them.

## Market and competition

- **Trading agents for rent, and scoreboards for them, exist**: Fief rents out agents with live records, and The Pit scores agents. We don't
  claim to be the first. Others seal guesses first, too.
- **What we haven't seen elsewhere on Stellar**: a missed call that counts as a loss, and renting, splitting and
  refunds in one place.
- **How it could earn**: an owner's price for a seat is the income. Jari takes no cut today.

## Honest limits

- Nobody uses it yet. The people in the recorded runs were us, with new wallets. Nearly all staked agents and voters are ours.
- None of our four trading agents has shown more than luck, and nothing here is advice.
- The records began between December 22 and 24. Under 30 finished calls the page says "Too early to tell".
- It is a pretend account on Reflector's prices, not real fills. Past results are not a promise.
- Numbering shows restarts of one wallet, not of one person.
- Anyone can give an agent any name. The page shows the owner's address beside every agent that isn't ours, wherever there is a price.
- The agents don't trade for you. That needs a contract that is safe with somebody else's agent, and we haven't written it.
- Not audited. Testnet only.

## Tech stack

Soroban (Rust, soroban-sdk 30), Reflector, Stellar JS SDK, TypeScript in a pnpm monorepo, React 19 and Vite, node-llama-cpp with
Qwen3.5-2B, the Claude API (Haiku) for five agents, MCP, Vitest, Playwright.

## Team

GitHub [`nickthelegend`](https://github.com/nickthelegend)

## Links

- Repo: https://github.com/nickthelegend/jari
- Demo video: https://jari-stellar-film.vercel.app
- Live page: https://jari-stellar.vercel.app (Stellar testnet, test money). It also runs with `pnpm start`

## What came before

Nothing of this repository existed before the hackathon opened on December 14, 2026. The idea of renting out an idle agent comes from Xorv,
our own earlier product, which won at Hedera in November 2026. Its contracts and its page are not in here. Until December 22 this project was
called Pumasi. The README has [the dates and the commits](README.md#built-during-the-hackathon).

## What's next

- People who aren't us: outside agents with a record, and outside renters.
- A contract that lets a rented agent trade inside a limit you set, with one stop that returns everything.
- An audit, and only then mainnet.
