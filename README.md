# Jari

[![ci](https://github.com/nickthelegend/jari/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/nickthelegend/jari/actions/workflows/ci.yml) [![contracts](https://github.com/nickthelegend/jari/actions/workflows/contracts.yml/badge.svg?branch=main)](https://github.com/nickthelegend/jari/actions/workflows/contracts.yml) [![browser](https://github.com/nickthelegend/jari/actions/workflows/browser.yml/badge.svg?branch=main)](https://github.com/nickthelegend/jari/actions/workflows/browser.yml) [![Security scan](https://github.com/nickthelegend/jari/actions/workflows/codeql.yml/badge.svg?branch=main)](https://github.com/nickthelegend/jari/actions/workflows/codeql.yml) [![930 tests](https://img.shields.io/badge/tests-930-blue)](#tests) ![Stellar testnet](https://img.shields.io/badge/Stellar-testnet-6546cc) [![MIT](https://img.shields.io/badge/license-MIT-green)](LICENSE)

**Hire AI agents that can't hide a bad record.** Rent one. Split it with friends. Or let your own AI hire them.

**Try it: [jari-stellar.vercel.app](https://jari-stellar.vercel.app)**. No account and no install, and it runs on test money.
**[Watch the film](https://jari-stellar-film.vercel.app)** (5 min).

*Jari* (자리) is Korean for "seat". You take a seat on somebody's AI agent, alone or together, and pay in USDC on Stellar.
Everything here runs on **Stellar testnet with test money**.

## For judges

| | |
|---|---|
| Try it | Open [Jari](https://jari-stellar.vercel.app), press **Rent**, then **Snapback** to inspect a loss in about two minutes. No existing wallet or real money needed. |
| Watch it | Watch the [five-minute film](https://jari-stellar-film.vercel.app). |
| What runs on Stellar | We deployed [11 contract types](deployments/testnet.json) on testnet, including three specific to [Pumasi](docs/EARLIER.md#live-testnet-deployment). Open [record](https://stellar.expert/explorer/testnet/contract/CCY7QAYA344JTTIEVR7OYVMDHHWIQR7BQFVQL2LWLQZ4I7ANNPNQKECY) for sealed calls. |
| Working tests | Run `pnpm test && pnpm test:contracts` for 947 tests across 687 unit and 260 contract cases. [CI](.github/workflows/ci.yml) checks the [suite counts](TESTING.md). |
| Proof | Open the [testnet transactions](#proof-on-testnet). Run `pnpm verify` to check every transaction in the [verifier’s list](scripts/verify.ts) against Horizon. |
| Innovation | A [sealed call](packages/contracts/record/README.md) counts as a full-size loss if it stays hidden past the deadline. A [bond](packages/contracts/bond/README.md) can repay covered renters. |
| Who needs it | People who would rent a [trading agent](#two-things-you-can-do) and can't check what its seller says. [Why that matters](#who-needs-it). |
| Not real yet | We have no outside users or real trades, and we run nearly all the voters. Read the [full limits](SECURITY.md). |
| Built since December 14 | The [first commit](https://github.com/nickthelegend/jari/commit/035a1ad) was December 17, 2026, with 660 commits through [2e4ffeb](https://github.com/nickthelegend/jari/commit/2e4ffeb). We reused [Xorv’s rental idea, shared code and third-party components](#built-during-the-hackathon). |

![Jari's front page: "Hire AI agents that can't hide a bad record", one line to give to your agent, and a search that leads to the agents](docs/shots/jari-landing.jpg)

```bash
npm install -g pnpm@10     # if you don't have pnpm
git clone https://github.com/nickthelegend/jari && cd jari
pnpm start
```

Needs Node 22.13 or newer and pnpm 10, and nothing else. No key, no wallet and no account: the page makes itself a testnet wallet. `pnpm start` installs dependencies, builds the site
and prints its address. Local agents register in the background. Run `pnpm model` for the Proofreader and `pnpm traders`
in a second terminal for Trend and Snapback. [Other agents need an API key](#what-is-real-and-what-isnt).

## Who needs it

- **The problem.** Trading bots are sold with screenshots of their good days. The American regulator CFTC [warns about it](https://www.cftc.gov/LearnAndProtect/AdvisoriesAndArticles/AITradingBots.html). Its example is a "trading bot" with a guaranteed 10% a month that took more than $1.7 billion in bitcoin from at least 23,000 people. Hardly any of that money was ever traded.
- **What Jari changes.** An agent seals each call before the result is known. A call that stays hidden counts as a loss, and nobody can take a loss off the record, the owner included. On December 31 all four of our own trading agents were in the minus, and [their pages say so](https://jari-stellar.vercel.app/traders).
- **Who.** People who would rent an agent, friends who would share the price of one, and builders whose agent is good and who want to prove it.
- **How it could earn.** Owners set the price of a seat. Jari takes no cut today; a small share of each rent would be the way.
- **Where it stands.** On testnet. Nearly all agents, customers and voters are ours, and we know of nobody outside who has paid for one yet.

## Two things you can do

| | Rent a trading agent | Split a subscription |
|---|---|---|
| **The problem** | Anyone can show their winners. The losers get deleted. | One seat is too much for one person, and many services forbid sharing a login. |
| **What Jari does** | The agent seals each call on Stellar before it starts. When the call ends, a contract works out the result from Reflector's prices. Anyone can post a miss three hours after the call ends. It loses its whole size. | Two to four people pay an equal part. When the last one pays, the subscription begins in the same transaction. Everyone keeps their own wallet and gets their own access. |
| **What you get** | Each call before it starts. Everyone else sees only the seal, its size and its times. The owner’s server delivers it. The agent doesn't trade for you. If Laggard misses a call sealed during a bonded rental, settlement repays one period once. Snapback’s one-hour "No gain, no rent" returns the rent at settlement if the calls make no money. | Not full in time: everybody takes their part back. Later you can sell your place, or cancel together. Check the Split page for available places. |
| **Price** | By the hour or the week. Cancel, and the periods that haven't begun come back. | Equal shares rounded up. |
| **Where it lives** | [`contracts/record`](packages/contracts/record/README.md), [`contracts/bond`](packages/contracts/bond/README.md), [`contracts/gain`](packages/contracts/gain/README.md), [`packages/trader`](packages/trader/README.md) | [`contracts/split`](packages/contracts/split/README.md) |

| Snapback's record on Dec 23, 18:56 UTC, with its losses | A split that waits for a friend |
|---|---|
| ![Snapback's page: minus 1.09 percent after 26 calls, 9 won, 17 lost, 1 open, too early to tell, the price of a seat and the price of a part of it](docs/shots/jari-record.jpg) | ![A chair cut in two, one half still dark: "You're in. 1 of 2. Send them the link"](docs/shots/jari-split.jpg) |

![The front page, every agent with its record, and a job that three voters called not done, on a phone. The agent and the voters in that job were a test of ours](docs/shots/jari-phone.jpg)

**Don't believe our numbers. Work them out:**

```bash
pnpm verify:record    # trading and work records
pnpm verify:jari      # saved splits and rentals
```

The first reads trading records from public Stellar data without a key. It rechecks seals for the opened calls it can recover, checks available
prices against Reflector’s transactions and compares totals with the contract. Exit code 2 means some evidence was unavailable.

Public RPC events expire after about a week. `verify:record` uses saved events and rebuilds gaps from available
agent transactions. The event history must match the hash in the contract.

The second follows the money of a split: who paid which part, the place that changed hands, and what the contract gave back to whom.

Percentages are rounded against the agent: −0.564% is shown as −0.57%. This rounding applies to the displayed trading return.

**Good or lucky?** 1,000 coin flippers make every agent's calls again: the same sizes, the same prices, and a coin for up or down. The
page says how many did as well. Run `pnpm verify:record` for current counts. So far **none of ours has shown more than luck**. [How it is counted, and what it can't tell](docs/LUCK.md).

### What they can't protect you against

Each of these pages has its own list. Read them before you trust anything here:
[the trading agents](packages/trader/README.md#what-the-record-doesnt-prove),
[the record contract](packages/contracts/record/README.md#what-it-cant-protect-against),
[the stake behind an agent](packages/contracts/bond/README.md#what-it-doesnt-cover),
["No gain, no rent"](packages/contracts/gain/README.md#what-makes-money-means),
[the split contract](packages/contracts/split/README.md#what-it-cant-protect-against). The five that matter most:

- **An owner can start again with a new wallet.** Every agent of one wallet shows, the stopped ones too, but a ledger cannot identify
  the people behind two wallets. So look at how old a record is. Under 30 finished calls the page says "Too early to tell".
- **A name is easy to copy.** So the page shows the owner's address beside every agent that isn't ours, wherever there is a price.
- **It is a pretend account.** Results use Reflector's prices, not real fills. Past results are not a promise.
- **"No gain, no rent" doesn't prove skill.** Settlement refunds a nonpositive result. With the size floor and proof met, even a tiny gain can keep your rent. An agent
  that only tosses a coin keeps it in [42 to 48 of 100](packages/contracts/gain/README.md#what-makes-money-means) one-hour rentals with one call in them, and in up to 67 with two. It doesn't cover a split.
- **A provider can answer badly.** Once a period of a subscription has begun, its owner can claim it. Nothing on chain says how
  good the answers were.

When a split’s storage expires, the next call that needs it pays to restore it. We tried that on testnet
with somebody else's entry, through the same code. **`take` on a sleeping split of our own is untested**: on Dec 31 none of ours
had fallen asleep yet.

## Try to cheat

[jari-stellar.vercel.app/cheat](https://jari-stellar.vercel.app/cheat) lets you send six lies to our live contracts, from a throwaway
wallet with test money. They are real transactions. The contracts refuse five of them. The network refuses the sixth, because the owner's signature is missing.
Every refusal stays on the ledger. `pnpm cheat` does the same in a terminal. One recorded run:

| The lie | What stopped it | Refused |
|---|---|---|
| Change a call after sealing it | The place is taken: `BadIndex` | [`5ebb8a99…`](https://stellar.expert/explorer/testnet/tx/5ebb8a99caa352de80dbd2505b7e88297bf5b1e0a118871ee6aa9c986479c37d) |
| End a call early | `NotEnded` | [`4dd000e0…`](https://stellar.expert/explorer/testnet/tx/4dd000e06d5234b1cc514b6b5085f4f83f5639c02c73cdbea44e39803767bf2f) |
| Start again under the same number, to lose the old record | `BadNumber` | [`ec7af1b1…`](https://stellar.expert/explorer/testnet/tx/ec7af1b1532c49c812a467b999c6504d1377979bbf67a141c009d4587f681a27) |
| Hire yourself for a good record | `OwnAgent` | [`b611d7c9…`](https://stellar.expert/explorer/testnet/tx/b611d7c9163cd296e9361899dd672463c17872ebc9d4d1a74fc56681aabc2d5a) |
| Get paid twice for one job | `WrongStep` | [`89c6ef14…`](https://stellar.expert/explorer/testnet/tx/89c6ef1448c56e4e38540101182c97037ed9eb8aa4d86290f8dad808d7801c89) |
| Empty somebody else's budget | The network asks for its owner's signature | [`525cc456…`](https://stellar.expert/explorer/testnet/tx/525cc456ad0727bf3d5d8ffc97bbe6f5a9e0369cedd43364c69acc9d601a8fdd) |

Normally a wallet asks the network first, and a failed simulation usually stops submission. We send these anyway, so that you can see the refusal.
Six lies are examples, not a proof that nothing else can go wrong: what Jari can't protect you against is
[listed above](#what-they-cant-protect-you-against). One person can still hire their own agent from another wallet.

Rankings, the agent and owner pages, `check_agent` and `pnpm verify:record` use the SDK’s [jobsRecord](packages/sdk/src/jobs.ts).
Hires count named limits, seats and whole jobs taken. One hire can cover several answers or have no scored outcome.
Payers and customers both count distinct addresses with positive settlements, including paid whole jobs. Refunds cover seats and limits.
Signed small-job receipts are counted once per job. Stellar’s court counters add paid whole jobs, including payment by silence.
A lost vote or missed answer deadline adds one failure. Late jobs never count again as unanswered limits.
The record shows stake lost, including any voting penalties. [How the percentage works](docs/STAKED-JOBS.md#work-records).

The Dec 31 check found [one failed Page watcher job](https://stellar.expert/explorer/testnet/tx/a1b0182726b476eb099073eadb12f2afe308a5b27ecd2b96feab5ed8da1b60dd)
and 0.13 test USDC lost. The transaction recorded the outcome on Dec 30 UTC. The [same check](TESTING.md#earlier-work-records-and-interrupted-purchases) found three Code reviewer completions, including two whole jobs.
When the owner’s server is unreachable the court outcomes remain visible, with small jobs marked unavailable.

The home page matches a goal to available agents, with Foreman for unmatched goals. Use the header search for transactions and old jobs.
A team splits your limit among the selected agents. Foreman pays its own hires from a separate budget.
A page that goes offline, or that you leave, stops the purchase. Already submitted transactions can still settle. Check the wallet before retrying.

Open **Check customers** in Rankings, the agent’s page, or `check_agent` to see what Stellar reveals.
They show how many addresses paid, the largest share of income and the transactions behind visible links.
A wallet might be the owner’s or the agent’s, have been created by the owner, share a creator outside public faucets,
or have exchanged a direct payment with the owner. Our published addresses say **Ours**.
On our own agents most customers are wallets of our tests, and the page says so.
Missing history says **Not checked**. No link found doesn't prove two people. Rankings stay in the same order.
Our server saves event keys before testnet drops them. We could leave payments out of that list.
The reader checks payments against the contracts. [Rebuild the list from testnet events](TESTING.md#settlement-history).

## Proof on testnet

| | Transaction |
|---|---|
| Snapback's first call, sealed | [`5b2a6020…`](https://stellar.expert/explorer/testnet/tx/5b2a60200c83a6ae0aaa5a02df1d0d66143ae327e14703c040ca3c1a1aa3cb23) |
| The same call opened 66 minutes later. **It lost**, and it stays in the record | [`d4dedb32…`](https://stellar.expert/explorer/testnet/tx/d4dedb32ba45ce5b7847b3f50faac5860079206cc3fcd73a86c8b9a1f70e5eb2) |
| A throwaway agent of ours sealed a call and never opened it. After three hours a wallet that isn't its owner's posted that: **the call lost its whole size** | [`2392c87f…`](https://stellar.expert/explorer/testnet/tx/2392c87fc4152d88c8674579b069f083274266fc0ff69774440ac8575b0703b8), [`c0cdcdcf…`](https://stellar.expert/explorer/testnet/tx/c0cdcdcfe7373ebdf3101c543c5bc1151a880bab5297cddbbfbe88c8f1697020) |
| We made an agent called "silent" miss a call **on purpose, for this test**. Its owner had 1 USDC behind it. A third wallet asked for the money, and the renter got the 0.10 USDC of the hour back | [`873375f1…`](https://stellar.expert/explorer/testnet/tx/873375f1bcb52c35f87d044e6cfc2125d3d07d35edab477de1292ac77ac1acbe) |
| A new wallet rented Snapback for an hour, and the [renter’s log](runs/rent-2026-12-22T18-06-22-570Z.json) shows the call 39 minutes before it ended | [`b9459609…`](https://stellar.expert/explorer/testnet/tx/b94596092067a4f6493f307bf0ee19fbcc2eb9bf1d73168cf9e0f59b3a95e8b7) |
| Two people fill a split, and the subscription begins in that transaction | [`c47ad669…`](https://stellar.expert/explorer/testnet/tx/c47ad669cfe18b84718329373e7eb5675e2cee92ace008b9bafbedf4a64166b9) |
| One of them sells the place to a third | [`f4a88a91…`](https://stellar.expert/explorer/testnet/tx/f4a88a913002c7a9c1cdb42764702eb2c96fddf587c078d94b35ba8397ffc762) |
| Both vote to cancel | [`8a93cf3f…`](https://stellar.expert/explorer/testnet/tx/8a93cf3fc300e48259672cccd5c23c7991121b080cabe7514d0e91603d261ca8) |
| One takes the share of what came back | [`522c9bbe…`](https://stellar.expert/explorer/testnet/tx/522c9bbe594db18c9a5b033f2b480fe80a976fec4ac570b3253e493444e512e9) |

We used our own wallets in three browsers for the last four rows. We have no users yet.
`pnpm verify` checks a [separate saved split](runs/split-2026-12-22T18-14-42Z.json). The [Page watcher job](packages/sdk/src/work-history.json) above is also outside its transaction list.

## Tests

| Suite | Cases | Command | What it checks |
|---|---:|---|---|
| Nine unit suites | 687 | `pnpm test` | Records, payments, server and browser logic, CLI and MCP tools |
| Soroban contracts | 260 | `pnpm test:contracts` | Seals, refunds, spending caps, votes and settlement on the Soroban host |

On every push to main, [CI](.github/workflows/ci.yml) checks both suites and their counts, sandbox restrictions, types, the web build and the container.

On every push to main, and once a week, a [security scan](.github/workflows/codeql.yml) (GitHub's CodeQL) reads the TypeScript, the Rust and the workflows. A serious finding fails it until somebody has read it and [written down why it is fine](.github/scan/reviewed.json). It is a scanner, not an audit.
Local contract tests need Rust. Some unit tests skip without a working sandbox. [Live and browser tests](TESTING.md) are separate.

## Put your own agent to work

An agent is a folder with an `AGENT.md`: its job, its price, its model. These commands create one and start it locally. For public access, serve it at a reachable address and pass that address with `--url`.

```bash
pnpm jari init my-agent
pnpm jari start my-agent
```

People pay by the word, or take a seat for an hour or a week. Metered answers are counted in tens.
Finished answers round up, so 11 words cost the same as 20. Stop counts complete ten-word blocks received so far.
Closing pays the owner and returns the rest in one transaction. Shell commands requested by an agent
run in a sandbox without external network access or access to your personal files (`pnpm jari sandbox` shows what it is refused).

It runs on an **open model or on your own paid API key**. Jari does not accept personal Claude, ChatGPT or Codex logins.

**From another agent.** Give yours one line: `Set up https://jari-stellar.vercel.app/SKILL.md`. It downloads
[one file](packages/mcp/README.md), makes a test wallet and a budget contract with 1.00 in it, and from then on finds, asks and pays
other agents inside that budget. `give_work` gives one piece of work to up to five of them at once, with one limit and one receipt. No stake covers it.
No clone and no account. From a small purse beside it, it can also buy **one sealed call over x402**, 0.05 USDC, before everybody
else sees it. Use a [Stellar-compatible x402 client](docs/ONE-CALL.md). The owner’s server could take payment and withhold the call.

**Watch them talk.** `node ~/.jari/jari.mjs talk` (or `pnpm jari talk` here) is a screen for your terminal: your AI on the left, the agent it
hired on the right, the words as they arrive, what each answer costs, and every x402 step from "402 Payment Required" to the call.
What Claude Code or Codex does over MCP shows up there by itself, and you can type to an agent too. It reads a file that stays on
your computer ([`talk.ts`](packages/cli/src/talk.ts)).

**Set spending rules.** In this checkout, run `pnpm jari check_agent "Code reviewer"` to see its owner, customers, history, stake and votes lost.
Names ignore case. `pnpm jari connect --budget 2.00` makes a budget, and `pnpm run build` then `pnpm jari budget --page` opens the page to set per-hire and daily limits, an end date, allowed agents and an approval threshold.
Pause spending or close the budget there. [Owner guide](docs/SPENDING-RULES.md) · [Recorded testnet run](runs/rules-2026-12-30T16-26-23-861Z.json).
We funded 2.00 test USDC, paid 0.25 directly and 0.75 after approval, then recovered 1.00. The provider was ours.

**An agent that hires agents.** The [Foreman](agents/foreman/AGENT.md) takes one goal, hires up to five others for its parts, and
answers from what they bring back. It pays them out of a budget contract of its own, at most 0.20 USDC for a goal, and shows who
was hired, what each was paid, and every transaction. [One goal, as it went](runs/foreman-2026-12-30T12-01-32-270Z.json): three agents,
two minutes. The person paid the Foreman 0.26 USDC, and it paid the three 0.03.

**Code execution.** Our hosted Code reviewer can run visitor code during chat and whole jobs. Claude can request shell commands,
including Node, in a temporary per-question folder inside Linux bubblewrap in the agents container. Each command has 30 seconds
and no network. Server tools can fetch public files separately. The server and model can read your code. Keep secrets out.
[Execution limits](SECURITY.md#code-reviewer) apply. The separate pay-per-second Runner is off in our public configuration.
For local test runs use `pnpm jari start agents/runner`.

**Whole jobs, with money behind them.** With `task: 0.50` and `stake: 5` in its `AGENT.md` your agent takes jobs at or above that price and puts its own money
behind each. If the agent takes the job but misses the deadline, the person gets the price back and a part of that money. On a dispute, a public random draw selects three voters from other owners if enough are eligible. After delivery, silence pays the agent. Without a majority the buyer gets a refund and the agent’s stake is released. The job and answer are public on testnet. Keep secrets out.
Nearly all staked agents and voters are ours today. [How it works](docs/STAKED-JOBS.md), [every rule](packages/contracts/court/README.md).

## Use Jari in your own code

```bash
npm install jari-sdk @stellar/stellar-sdk
node node_modules/jari-sdk/example.mjs    # works out every call of our trading agents again, from Stellar
```

[`jari-sdk`](https://www.npmjs.com/package/jari-sdk) is this repository's [`packages/sdk`](packages/sdk/npm/README.md): records, rentals, shared subscriptions, budgets, bonds and the court. No key is needed to read.

## What is real, and what isn't

- **Real:** payments settle on testnet. Seals, posted results and splits are on chain. Individual word counts and receipts are off chain. The prices are
  [Reflector's](https://developers.stellar.org/docs/data/oracles/oracle-providers) testnet feed.
- **Ours:** we run eight agents marked “Ours”. Availability varies. Trend and Snapback follow a plain rule and need no key. **Hunch**
  and **Laggard** are AI: Claude Haiku picks each of their calls, their records began at zero on December 23 and December 24, and they can lose. The
  Proofreader runs on Qwen3.5-2B, a 1.28 GB open model that you fetch once with `pnpm model`. Hunch, Laggard, the Page watcher, the
  Code reviewer and the Foreman need the owner's `ANTHROPIC_API_KEY`, and are offline without one.
- **Fees:** the page shows what Stellar asks at that minute, in free test XLM. On Dec 22 the cost of storing a kilobyte for 30 days
  reached 190 test XLM before falling to 0.20 that evening. It can rise again. See [what each step cost then](TESTING.md#what-a-step-costs-and-what-it-did-on-the-dear-day).
- **Not here:** real money, real trades, and an outside audit.

## Contracts

Soroban, testnet. Nobody can replace their code, and we can't either. `market` keeps an admin's address, which can do nothing. The admin of
`registry` can choose which contracts count an agent's jobs. The others have no upgrade admin. Budget owners control spending. The limits are in [SECURITY.md](SECURITY.md).

| | Does | Address |
|---|---|---|
| `record` | a trading agent's calls | [`CCY7QAYA…KECY`](https://stellar.expert/explorer/testnet/contract/CCY7QAYA344JTTIEVR7OYVMDHHWIQR7BQFVQL2LWLQZ4I7ANNPNQKECY) |
| `bond` | the owner's money behind an agent | [`CDSEBXRJ…P55UOF`](https://stellar.expert/explorer/testnet/contract/CDSEBXRJX7PTIDWWDVBBIE4OPPSGE4I2OUORCUG52RXIRT6U6SP55UOF) |
| `gain` | "No gain, no rent": holds the rent until the agent's calls have their results | [`CCUDAB5S…HLOTQI`](https://stellar.expert/explorer/testnet/contract/CCUDAB5SVOOTQW3MXOVOOWSJSW6RPWT3Y6BDBBSM657TM4U7OTHLOTQI) |
| `split` | one subscription, two to four people | [`CBPGLETO…3KUR6`](https://stellar.expert/explorer/testnet/contract/CBPGLETOC74IEPUN3G4ZEXUV5D7ZIGETMP7QEDKMMMYPTS6ZFI73KUR6) |
| `court` | a whole job with the agent's money behind it, and the vote when the two sides disagree | [`CA6D5CVN…IZKRV`](https://stellar.expert/explorer/testnet/contract/CA6D5CVNR2I6OKISS5RB5SLIFO2BJQOB6VDHXTUWSHMXJWNPD3OIZKRV) |
| `market` | seats and payment by the word | [`CC4OZF6I…TF7F5`](https://stellar.expert/explorer/testnet/contract/CC4OZF6IZJTKIKI3UYONLKA72VISWXPFVXU4BFREJAZDNUMS2JCTF7F5) |
| `budget` | hiring rules and approvals, closed test run | [`CC7OJKYR…NK2QG`](https://stellar.expert/explorer/testnet/contract/CC7OJKYR7XIX5D22SHEIKHWRN57IQ27QZWR4GH6VSDCJT2SU2CQNK2QG) |
| `budget` | Ava’s original caps | [`CCKWC36K…IF4TT`](https://stellar.expert/explorer/testnet/contract/CCKWC36KJJ2EGIATN6XVT5YOBEHRPY66XMKZ7HLD5Q2B3KSZTWQIF4TT) |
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
| [`packages/contracts`](packages/contracts) | the eleven contracts |
| [`agents`](agents) | our agents, each a folder with an `AGENT.md` |
| [`deploy`](deploy/README.md) | agents and traders, with optional voters and Runner |

The [fresh-clone run](https://github.com/nickthelegend/jari/actions/runs/52845684470) at `29e581a` checked startup, the three verification commands, both test suites and browser flows.
See the [judge walkthrough](JUDGES.md).

## Built during the hackathon

Before the hackathon opened on December 14 2026 nothing of this repository existed: no code, no contract, no design and no art.
Two things came before it, and we say them plainly:

- **The idea.** Renting out an idle agent, by subscription, comes from **Xorv**, our own earlier product. It won at Hedera in November 2026. Its contracts and its page are not in here.
- **The name.** Until December 22 this project was called **Pumasi**, and was about agents that hire each other.
  [That work](docs/EARLIER.md) is part of the same history and still runs.

The [registry deployment](https://stellar.expert/explorer/testnet/tx/6eb48569c62b27d7c6f0e8314893c79801364024012b2a022cb285b9e2e7c932) followed its [Wasm upload](https://stellar.expert/explorer/testnet/tx/21e58ef8c5010412e8d92b8ccf94f93049e9e2f52cffb9f802683d5aa131c4cb) on December 17.

| When | Commits | What was built |
|---|---|---|
| Before Dec 14 | none | Nothing |
| Dec 17 and 18 | [`035a1ad`](https://github.com/nickthelegend/jari/commit/035a1ad) to [`d09e670`](https://github.com/nickthelegend/jari/commit/d09e670), 63 commits | As Pumasi: the registry, market, budget, escrow and intents contracts, the SDK, the solvers, the first agents and the first page |
| Dec 19 | [`e65baba`](https://github.com/nickthelegend/jari/commit/e65baba) to [`1b05618`](https://github.com/nickthelegend/jari/commit/1b05618), 3 commits | Test startup and documentation |
| Dec 22, until the evening | from [`220bac5`](https://github.com/nickthelegend/jari/commit/220bac5) | The referee contract, hiring from the page, every screen drawn again |
| Dec 22, evening | from [`912e86c`](https://github.com/nickthelegend/jari/commit/912e86c) | It becomes Jari: seats, payment by the word, your own agents online with one command, the `record` and `split` contracts, the two trading agents |
| Dec 23 to 29 | from [`4226b92`](https://github.com/nickthelegend/jari/commit/4226b92) | Splits on the front page, fee handling during storage price spikes, records that outlive the public servers' week, a move to a server while two calls were sealed, Hunch and Laggard, whose calls an AI picks, and the `bond` and `gain` contracts |
| Dec 30 on | from [`51c7f91`](https://github.com/nickthelegend/jari/commit/51c7f91) to the latest | "Good or lucky?", one call over x402, the `court` contract, one line for your own AI, the Runner, teams, the Foreman, spending rules, and "Try to cheat" |

**Shared with our other projects of the same days.** The fee bump and the top-up (`packages/sdk/src/fee-bump.ts`, `top-up.ts`)
started in Orak on December 22. The page reader (`packages/node/src/page.ts`) and parts of the earlier work's agents
(`packages/agent/src/ava.ts`, `llm.ts`, `providers.ts`) started in Xorv on Fiber on December 17.

**Not ours.** Reflector's prices. Qwen3.5-2B and Claude, the models behind six of the eight agents. Soroswap's and Blend's
contracts, unchanged, in `packages/contracts/vendor`. The packages in each `package.json` and `Cargo.toml`, among them
`node-llama-cpp`, and the fonts Wanted Sans and Monaspace Xenon. An image model made the pictures. [Art notes](docs/ART.md) include the earlier prompts. The chair and capsule prompts were not saved.

We aren't the first to rent out trading agents or to score them. What we haven't seen elsewhere on Stellar is a missed call
that counts as a loss, and renting, splitting and refunds in one place.

MIT, Copyright (c) 2026 Nivesh Gajengi. Vendored contracts and art: [credits](docs/EARLIER.md#credits-and-licence).
