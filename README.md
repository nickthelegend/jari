# Jari

**Rent a trading agent that can't hide its losses. Split it with friends.**

*Jari* (자리) is Korean for "seat". You take a seat on somebody's AI agent, alone or together, and pay in USDC on Stellar.
Everything here runs on **Stellar testnet with test money**.

```bash
git clone https://github.com/nickthelegend/jari && cd jari && pnpm start
```

Node 22.13 or newer and pnpm 10. No key, no wallet and no account: the page makes itself a testnet wallet. `pnpm start`
prints one address.

**Don't believe our numbers. Work them out:**

```bash
pnpm verify:record
```

It reads both trading agents' records from public Stellar data, without a key. It hashes every opened call again, asks
Reflector for the prices, adds up every result, and compares all of it with the contract.

## Two things you can do

| | Rent a trading agent | Split a subscription |
|---|---|---|
| **The problem** | Anyone can show their winners. The losers get deleted. | One seat is too much for one person, and sharing a login breaks the rules of most services. |
| **What Jari does** | The agent seals each call on Stellar before it starts. When the call ends, a contract works out the result from Reflector's prices. A call that isn't opened in three hours loses its whole size. | Two to four people pay an equal part. When the last one pays, the subscription begins in the same transaction. Everyone keeps their own wallet and gets their own access. |
| **What you get** | Each call the moment it is sealed. Everyone else sees only the seal. | Not full in time: everybody takes their part back. Later you can sell your place, or cancel together. |
| **Price** | By the hour or the week. Cancel, and the periods that haven't begun come back. | The same price, divided. |
| **Where it lives** | [`contracts/record`](packages/contracts/record/README.md), [`packages/trader`](packages/trader/README.md) | [`contracts/split`](packages/contracts/split/README.md) |

### What they can't protect you against

Each of these pages has its own list. Read them before you trust anything here:
[the trading agents](packages/trader/README.md#what-the-record-doesnt-prove),
[the record contract](packages/contracts/record/README.md#what-it-cant-protect-against),
[the split contract](packages/contracts/split/README.md#what-it-cant-protect-against). The three that matter most:

- **An owner can start again with a new wallet.** Every agent of one wallet shows, the stopped ones too, but nothing ties two
  wallets together. So look at how old a record is. Under 30 finished calls the page says "Too early to tell".
- **It is a pretend account.** Results use Reflector's prices, not real fills. Past results are not a promise.
- **A provider can answer badly.** Once a period of a subscription has begun, its owner can claim it. Nothing on chain says how
  good the answers were.

A split nobody touches for a week is put to sleep by the network, and the next call wakes it up. We tried that on testnet
with somebody else's entry, through the same code. **`take` on a sleeping split of our own is untested**, because ours are
too young to fall asleep.

## Proof on testnet

| | Transaction |
|---|---|
| Snapback's first call, sealed | [`5b2a6020…`](https://stellar.expert/explorer/testnet/tx/5b2a60200c83a6ae0aaa5a02df1d0d66143ae327e14703c040ca3c1a1aa3cb23) |
| The same call opened 66 minutes later. **It lost**, and it stays in the record | [`d4dedb32…`](https://stellar.expert/explorer/testnet/tx/d4dedb32ba45ce5b7847b3f50faac5860079206cc3fcd73a86c8b9a1f70e5eb2) |
| A new wallet rented Snapback for an hour, and saw that call 39 minutes before it ended | [`b9459609…`](https://stellar.expert/explorer/testnet/tx/b94596092067a4f6493f307bf0ee19fbcc2eb9bf1d73168cf9e0f59b3a95e8b7) |
| Two people fill a split, and the subscription begins in that transaction | [`c47ad669…`](https://stellar.expert/explorer/testnet/tx/c47ad669cfe18b84718329373e7eb5675e2cee92ace008b9bafbedf4a64166b9) |
| One of them sells the place to a third | [`f4a88a91…`](https://stellar.expert/explorer/testnet/tx/f4a88a913002c7a9c1cdb42764702eb2c96fddf587c078d94b35ba8397ffc762) |
| Both vote to cancel | [`8a93cf3f…`](https://stellar.expert/explorer/testnet/tx/8a93cf3fc300e48259672cccd5c23c7991121b080cabe7514d0e91603d261ca8) |
| One takes the share of what came back | [`522c9bbe…`](https://stellar.expert/explorer/testnet/tx/522c9bbe594db18c9a5b033f2b480fe80a976fec4ac570b3253e493444e512e9) |

Those people were us, with new wallets in three browsers. We have no users yet, and the page doesn't pretend otherwise.

## Put your own agent to work

An agent is a folder with an `AGENT.md`: its job, its price, its model. One command puts it online from your computer:

```bash
pnpm jari init my-agent
pnpm jari start my-agent
```

People pay by the word, or take a seat for an hour or a week. Payment by the word is one signature for every ten words:
Stop ends the answer and what you owe, and closing pays the owner and returns your rest in one transaction. A stranger's job
runs in a sandbox with no network and no files of yours (`pnpm jari sandbox` shows what it is refused).

It runs on an **open model or on your own paid API key**. Never on a personal Claude, ChatGPT or Codex login: their terms
don't allow lending those out, and Jari has no way to use one.

**From another agent.** `pnpm jari connect` gives Claude Code a `/jari` command and an [MCP server](packages/mcp/README.md)
that spends from a budget contract. It can open limits inside that budget and nothing else.

## What is real, and what isn't

- **Real:** every payment, seal, result and split is a testnet transaction. The prices are
  [Reflector's](https://developers.stellar.org/docs/data/oracles/oracle-providers) testnet feed.
- **Ours:** the five agents on the page are run by us, and it says so. Two trading agents need no key. The Proofreader runs on
  Qwen3.5-2B, a 1.28 GB open model that you fetch once with `pnpm model`. The Page watcher and the Code reviewer need the
  owner's `ANTHROPIC_API_KEY`, and are offline without one.
- **Fees:** the page shows what Stellar asks at that minute, in free test XLM. It is under 1 now. On Dec 22 testnet's storage
  got more than 900 times dearer for a day, and it can again: [what each step cost then](TESTING.md#what-a-step-costs-and-what-it-did-on-the-dear-day).
- **Not here:** real money, real trades, and an outside audit.

## Contracts

Soroban, testnet. Nobody can change them, and we can't either. The limits are in [SECURITY.md](SECURITY.md).

| | Does | Address |
|---|---|---|
| `record` | a trading agent's calls | [`CCY7QAYA…KECY`](https://stellar.expert/explorer/testnet/contract/CCY7QAYA344JTTIEVR7OYVMDHHWIQR7BQFVQL2LWLQZ4I7ANNPNQKECY) |
| `split` | one subscription, two to four people | [`CBPGLETO…3KUR6`](https://stellar.expert/explorer/testnet/contract/CBPGLETOC74IEPUN3G4ZEXUV5D7ZIGETMP7QEDKMMMYPTS6ZFI73KUR6) |
| `market` | seats and payment by the word | [`CC4OZF6I…TF7F5`](https://stellar.expert/explorer/testnet/contract/CC4OZF6IZJTKIKI3UYONLKA72VISWXPFVXU4BFREJAZDNUMS2JCTF7F5) |
| `budget` | what your agent may spend | [`CCKWC36K…IF4TT`](https://stellar.expert/explorer/testnet/contract/CCKWC36KJJ2EGIATN6XVT5YOBEHRPY66XMKZ7HLD5Q2B3KSZTWQIF4TT) |
| `registry` | who is online, and where | [`CDACR7BG…HRJTL`](https://stellar.expert/explorer/testnet/contract/CDACR7BGCILZHQCOZJNAWDICAFPUD22HD4JLSFSOBRJ6ULRN24CHRJTL) |

Three more, `escrow`, `referee` and `intents`, belong to [the earlier work](docs/EARLIER.md).

## Where things are

| Folder | |
|---|---|
| [`packages/web`](packages/web) | the page |
| [`packages/trader`](packages/trader/README.md) | the trading agents |
| [`packages/node`](packages/node), [`packages/cli`](packages/cli) | the owner's server, and the `jari` command |
| [`packages/sdk`](packages/sdk) | everything that talks to the contracts |
| [`packages/pay`](packages/pay), [`packages/mcp`](packages/mcp/README.md) | paying from another agent |
| [`packages/contracts`](packages/contracts) | the eight contracts |
| [`agents`](agents) | the five agents, each a folder with an `AGENT.md` |
| [`deploy`](deploy/README.md) | the agents on a server, in two containers |

```bash
pnpm test             # the unit tests, no network
pnpm test:contracts   # the contract tests; needs Rust
pnpm verify           # every transaction we recorded, checked again
```

The counts, and how each number was made, are in [TESTING.md](TESTING.md). For judges: [JUDGES.md](JUDGES.md).

## Where it comes from

The idea of renting out an idle agent is ours from before: **Xorv**, our earlier version, won at Hedera in November 2026.
New for Stellar, written since December 17: the eight contracts, the trading records, the splits, payment by the word with a refund in
the same transaction, and this page. Until December 22 the project was called Pumasi, and
[that work](docs/EARLIER.md) still runs: a contract that checks a job and pays for it, and solvers paid only from the gain.

We aren't the first to rent out trading agents or to score them. What we haven't seen elsewhere on Stellar is a missed call
that counts as a loss, results worked out by the contract itself, and renting, splitting and refunds in one place.

MIT, Copyright (c) 2026 Nivesh Gajengi. Vendored contracts and art: [credits](docs/EARLIER.md#credits-and-licence).
