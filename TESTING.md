# Testing

Tests that touch a chain use Stellar testnet. Contract tests use the Soroban host. Unit tests also use local fixtures and in-memory doubles.

[CI at 2e4ffeb](https://github.com/nickthelegend/jari/actions/runs/52895997075) passed both [count checks](scripts/test-counts.mjs) on main.
The 947 cases comprise 687 unit tests and 260 contract tests. Browser, live and sandbox wall checks are separate.

### December 31 follow-up

| Check | Command | Result |
|---|---|---|
| Work and customer accounting, known test addresses | `pnpm --filter @jari/sdk exec vitest run test/unit/jobs.test.ts test/unit/customers.test.ts` | **25/25** |
| Repeats, interrupted pages, pending purchases and call times | `pnpm --filter @jari/web exec vitest run test/unit/payment-page.test.ts test/unit/purchase.test.ts test/unit/pending.test.ts test/unit/press.test.ts test/unit/reasons.test.ts` | **22/22** |
| Rankings, cold reads and the CLI/MCP lookup on Stellar testnet | `pnpm --filter @jari/cli exec vitest run test/testnet/work-record.test.ts` | **1/1** |
| Workspace and production bundles | `pnpm run typecheck` and `pnpm run build` | Both passed |
| Private goals, replacement buttons, pending payments, reconnection, customer evidence, phone layout and trading terms | After building, `pnpm --filter @jari/web exec vitest run test/browser/goal.test.ts test/browser/work-record.test.ts test/browser/payment-page.test.ts test/browser/customers.test.ts --no-file-parallelism` | **6/6** in Chrome. The first run failed twice: on a phone the job list hid whose job it was (fixed), and one check looked for a payment that an address known from our list doesn't need (check fixed) |

A read of Stellar testnet and the published receipts compared `workRecords` with `readCustomers` for all four work agents.
Both returned 20 for Proofreader, 15 for Code reviewer, 6 for Page watcher and 3 for Foreman. These are distinct settled
addresses, including known test wallets. The totals can change. No payment or job was submitted for this check.

All **670** unit tests of the nine suites ran and passed (`node scripts/test-counts.mjs unit`, about 12:32 IST): SDK 255, Solver SDK 47,
Runner 7, Node 192, Trader 29, CLI 41, MCP 8, Agent 37, Web 54.

Agents read web pages that strangers wrote. Until this day a page of 2 MB made of unfinished tags could have held the server up for minutes
(128 KB took a second, and twice the size took four times as long). GitHub's code scanner pointed at it. The reader now walks through a page
once: `packages/node/test/unit/page.test.ts` gives it 14 such pages of 2 MB, and compares 20,000 random pages with the old reading.

### Earlier work records and interrupted purchases

| Check | Command | Result on this Mac |
|---|---|---|
| Recorded court counters and small receipts | `pnpm --filter @jari/sdk exec vitest run test/unit/jobs.test.ts` | **13/13** |
| Rankings, owner outage and the CLI/MCP lookup on Stellar testnet | `pnpm --filter @jari/cli exec vitest run test/testnet/work-record.test.ts` | **1/1** |
| Code reviewer through MCP over stdio | `pnpm --filter @jari/mcp exec vitest run test/testnet/mcp.test.ts -t 'checks a display name'` | **1/1** selected |
| Trading and work records | `pnpm verify:record` | Agreed. Page watcher had 0 done, 1 failed and 0.13 test USDC lost. Code reviewer had 3 done, including 2 whole jobs |
| Missing owner receipts | `pnpm verify:record GB3T3ZH6GXEEN6CLTXQOQDLA6D7DYSDIS3E5O6X2H3J3KDUAFGWGC5NN http://localhost:1` | Expected partial check, exit 2. The lost vote and both court payments remained visible |
| Offline and left pages, another tab in front, retries and uncertain submissions | `pnpm --filter @jari/web exec vitest run test/unit/payment-page.test.ts test/unit/purchase.test.ts` | **13/13** |
| Local goal matching and team endings | `pnpm --filter @jari/web exec vitest run test/unit/goals.test.ts` | **3/3** |
| Agent, owner and rankings agreement, 390 and 1440 px, goals and reconnection | `pnpm build:web && pnpm --filter @jari/web exec vitest run test/browser/work-record.test.ts test/browser/payment-page.test.ts test/browser/customers.test.ts --no-file-parallelism` | **3/3** in Chrome. Needs the published agents and a free seat |
| Every number of the rankings and the bar with money in the wallet, at twelve widths from 768 to 1440 px | `pnpm build:web && pnpm --filter @jari/web exec vitest run test/browser/work-record.test.ts -t tablet` | 1/1, on GitHub: [browser](.github/workflows/browser.yml) |

Before the settlement update, `pnpm typecheck`, the web build and all **623** unit tests passed
(`pnpm test:counts`, about 04:30 IST on Dec 31). The browser tests ran on this Mac against the published agents.
The dated runs below keep the counts of their day.

### Paying customers on Dec 31

| Check | Command | Result on this Mac |
|---|---|---|
| Recorded Horizon pages, visible links, Friendbot, missing history and largest share | `pnpm --filter @jari/sdk exec vitest run test/unit/customers.test.ts` | **10/10** |
| The owner creates the customer and earns 0.0000001 test USDC | `pnpm --filter @jari/sdk exec vitest run test/testnet/customers.test.ts` | **1/1**. [Creation](https://stellar.expert/explorer/testnet/tx/04ee9111cc2dd9090100e6b004d55641b4ac7753a4884e832d8ea02282b83909), [hire](https://stellar.expert/explorer/testnet/tx/6fdc1addb443efb6134d4dd6bab79f41ef0a4609b6ca5235c1da78312863372e), [settlement](https://stellar.expert/explorer/testnet/tx/2ed61008d547ca659b53e5a8953c1d25d9d602b333f3f37f71317a29de172b40). One customer, linked, 100% |
| The Code reviewer through `check_agent` over stdio | `pnpm --filter @jari/mcp exec vitest run test/testnet/mcp.test.ts -t 'checks a display name'` | **1/1** selected |
| Rankings, transaction links, missing Horizon and the agent page at 390 px | `pnpm run build && pnpm --filter @jari/web exec vitest run test/browser/customers.test.ts` | **1/1** in Chrome. Needs the Code reviewer online |

`pnpm --filter @jari/sdk exec tsx test/record-customers.ts` records new public Horizon pages with throwaway testnet wallets.

### Settlement history

| Check | Command | Dec 31 result |
|---|---|---|
| List validation, false lookups, fallback, gaps and bounded parallel reads | `pnpm --filter @jari/sdk exec vitest run test/unit/settlements.test.ts` | **14/14** |
| Restart, interrupted write, failed round, expired ledger, wrong file and public GET | `pnpm --filter @jari/node exec vitest run test/unit/settlements.test.ts` | **6/6** |
| Throwaway testnet customer and owner | `pnpm --filter @jari/sdk exec vitest run test/testnet/customers.test.ts` | **1/1**. [Settlement](https://stellar.expert/explorer/testnet/tx/dfe53184bca26b9c350aab3b238f33dfd0dad7db1a19d323bd380691f3c46352) |
| Agent page with the settlement server unreachable | `pnpm build:web && pnpm --filter @jari/web exec vitest run test/browser/customers.test.ts` | **1/1** in Chrome |

Typecheck, Node build, web build and all **644** unit tests pass (`pnpm test:counts`, about 05:40 IST on Dec 31).

The team server updates `/data/node/settlements.json` at startup and every 30 minutes. Its public `GET /settlements` response
can be cached for five minutes. The reader uses the newer valid list from our server or the package, then scans the remaining
testnet events in groups of up to three 10,000-ledger ranges. A gap leaves affected rental income unverified.

To maintain an independent copy, run `pnpm --filter @jari/sdk exec tsx test/record-settlements.ts` from the repo root.
It advances [settlements.json](packages/sdk/src/settlements.json) directly from Stellar RPC. Run it at least every few days.
For a fresh rebuild, move that file aside in a separate checkout and run the same command. Check `from` and `through`
before comparing lists. RPC retains about seven days. A fresh rebuild cannot recover earlier events, and the script refuses
to advance an existing file across a gap. Our server could omit a key or supply an unrelated transaction hash.
The reader gets amounts, payers and outcomes from the contracts.

### Spending rules on Dec 30

**GitHub Actions passed these checks on Dec 30 UTC** (Dec 31 in India). The checks covered the 260 contract tests, the 602 unit tests, the typecheck
and the 36 browser tests, at [`29e581a`](https://github.com/nickthelegend/jari/commit/29e581a).

Before that we ran it on a Mac, in a sandbox that forbids some things. The contract workspace passed **260/260** with `cargo test --release --workspace -j 1`.
The typecheck, Node build, web build and proof check passed. Of the 600 unit tests of that hour **579 passed, 20 were skipped or left out and one failed**.
The Node suite passed 153 with 17 sandbox skips. The CLI passed 38 with one sandbox skip and two packaging cases excluded because
they create restricted filenames. The Runner passed six. Its process-tree memory test failed because the sandbox denies
`/bin/ps`, so the time limit fired instead. The other six unit suites passed in full. The CLI command here was
`pnpm --filter @jari/cli exec vitest run test/unit -t '^(?!.*(is what git tracks|sends nothing at all when something looks like a key))' --maxWorkers=2`.

| Spending rules | Command | Measured result |
|---|---|---|
| Paid testnet channels, exact approval, pause and close | `pnpm record:rules` then `pnpm verify` | [2.00 funded, 1.00 paid, 1.00 returned](runs/rules-2026-12-30T16-26-23-861Z.json), five rules checks passed |
| Buyer restart and approval through the shared tools | `pnpm --filter @jari/cli exec vitest run test/testnet/rules.test.ts` | 1/1 |
| Six lies to our live contracts, each sent and refused | `pnpm cheat` (`--save` records a run) | [6/6 refused](runs/cheat-2026-12-30T19-20-16-021Z.json), about 40 seconds |
| The same through the page: one press, six refusals read back from the ledger, a reload, a phone, no connection | `pnpm --filter @jari/web exec vitest run test/browser/cheat.test.ts` | 6/6, Chrome, about a minute |
| Stdio MCP, names, owner refusal and the earlier tools | `pnpm --filter @jari/mcp exec vitest run test/testnet/mcp.test.ts` | 10/10 |
| Local owner HTTP session on testnet | `pnpm --filter @jari/web exec vitest run test/browser/rules.test.ts -t 'serves the built page'` after building | 1/1 |
| Mobile owner controls, requests, rankings and team refresh | `pnpm run build && pnpm --filter @jari/web exec vitest run test/browser/rules.test.ts --no-file-parallelism` | 2/2 in Chrome, on GitHub's machines. Needs an online Foreman |

### Suite counts and recorded runs

Unit and contract totals track CI. Live results refer to the cases exercised at the time. Some commands now cover more cases.

| Suite | Command | Needs | Result |
|---|---|---|---|
| Contracts (Soroban host, Soroswap, Blend and our escrow as real wasm) | `pnpm test:contracts` | Rust, `wasm32v1-none` | **260/260**: court 46, gain 44, bond 35, record 31, intents 19, referee 19, escrow 18, budget 16, split 15, market 11, registry 6 |
| `@jari/sdk` unit | `pnpm --filter @jari/sdk test` | nothing | **255/255** |
| `@jari/runner` unit: a program is stopped at each of its limits, and its output can't move a cursor | `pnpm --filter @jari/runner test` | nothing | **7/7**, on GitHub's machines |
| `@jari/runner`, what a stranger's program must not be able to do: 28 hostile programs against the sandbox | `pnpm test:walls` | Linux with bubblewrap, so on GitHub's machines in [CI](.github/workflows/ci.yml) | every wall stands |
| Our voters' container: off by default, stops without a key, five look at the real contract for two minutes, and one that hangs is started again | `bash deploy/check.sh voters` | Docker, so on GitHub's machines in [agents](.github/workflows/agents.yml) | 57 MB at most, of 192 |
| The same programs through the Runner's own container, and what that container itself can reach | `bash deploy/check.sh runner` | Docker, so on GitHub's machines in [agents](.github/workflows/agents.yml) | every wall stands |
| `@jari/node` unit | `pnpm --filter @jari/node test` | nothing | **192/192** in CI. A restricted sandbox run had **159 passed, 17 skipped** |
| `@jari/node` live, without a key or a model: a page is read, links that lead somewhere private are refused, and when the line to testnet is cut or silent, the seats are counted from the last answer for ten minutes, then not at all. And an owner's own place in a split waits, somebody takes the other one, and the next one waits | `pnpm --filter @jari/node test:testnet` | the internet, testnet | **13 passed, 8 skipped.** Three of the 13 are the ones of "No gain, no rent" further down. Skipped is not passed; the two rows below are those 8: they need the open model or an owner's key |
| `@jari/node` live: a new owner, a new person, the open model, real test USDC | the same, after `pnpm model` (1.28 GB, once) | testnet, the Proofreader's model | **6/6** on Dec 23, at [`27065bc`](https://github.com/nickthelegend/jari/commit/27065bc), in a container on our server. It needs 1.8 GB there: the model and the test program side by side |
| `@jari/node` live: an owner's daily limit, with eight questions at once | the same, with `ANTHROPIC_API_KEY` in `.env` (about a cent) | testnet, the owner's own key | **2/2** on Dec 23 |
| `@jari/cli` unit, with the screen of `jari talk` in 18 sizes and what a hostile answer can do to a terminal | `pnpm --filter @jari/cli test` | nothing | **57/57**, on GitHub's machines |
| `@jari/cli` live, the Foreman: it hires two agents at once and pays them out of its own budget contract, the tree says what the ledger says, it can't hire a Runner on its own computer or itself, and a stop ends its hires too. Its model is a script here, so this shows the money and the limits, not how well a model plans | `npx vitest run test/testnet/foreman.test.ts` in `packages/cli` | testnet, two minutes | **4/4** on Dec 30 |
| The Foreman with its real model, Claude Haiku: one goal in three parts, three tries, all kept. In [the first](runs/foreman-2026-12-30T11-52-26-477Z.json) it left the Page watcher out and said that nobody had checked that part. In [the second](runs/foreman-2026-12-30T11-57-38-661Z.json) it hired all three, and claimed to have checked something by hand. After each we changed what the model is told, never the answer. [The third](runs/foreman-2026-12-30T12-01-32-270Z.json) is right in all three parts, and doubts one date that the Page watcher had read correctly | `pnpm record:foreman`, with `ANTHROPIC_API_KEY` in `.env` | testnet, about $0.0013 of the owner's key a goal, and what the hired agents' owners pay for theirs | three goals on Dec 30, each payment checked by `pnpm verify:jari` |
| `@jari/cli` live: a wallet moves to another folder, and the old one never starts again | `pnpm --filter @jari/cli test:testnet` | testnet | **3/3** |
| `@jari/trader` unit | `pnpm --filter @jari/trader test` | nothing | **29/29** |
| `@jari/trader` live: two programs sending at once, a lost reply, a copied folder, a folder that can't be written, a wallet that moved | `pnpm --filter @jari/trader test:testnet` | testnet | **9 passed, 2 skipped**, with a wallet that moves and a key that is refused. The two skipped ones take 40 minutes each and run with `RUN_LONG=1` |
| `@jari/trader` live, with money behind it: opened through `bond`, its call sealed there, the stake kept at what the owner said, a rental covered and refused when too little is free, and the record rebuilt from transactions | `npx vitest run test/testnet/bond.test.ts` in `packages/trader` | testnet | **4 passed, 1 skipped**, on Dec 23. The skipped one takes over an hour and runs with `RUN_LONG=1` |
| `@jari/trader` live, with "No gain, no rent": its next call goes through the contract and its record stays whole, and the switch for its offer | `npx vitest run test/testnet/gain.test.ts` in `packages/trader` | testnet, 3 minutes | **3 passed, 5 skipped**, on Dec 24. The skipped ones take two hours and run with `RUN_LONG=1`: five rent at once, a call the contract refuses is sealed directly, all five rents go back, and the contract can't be reached |
| `@jari/node` live, an agent's record: a job has a receipt that both sides signed and that says nothing of the texts; a failed job and a refusal are in it; a limit nobody used comes back at once; and an owner who keeps receipts back looks worse | `npx vitest run test/testnet/jobs.test.ts` in `packages/node` | testnet, two minutes | **6/6** on Dec 30 |
| `@jari/node` live, with "No gain, no rent": a renter sees the calls of the rental, and nobody else does | `npx vitest run test/testnet/gain.test.ts` in `packages/node` | testnet | **3/3** on Dec 24 |
| A wallet with a trading record moves while a call is sealed; the new place opens it | `RUN_LONG=1 npx vitest run test/testnet/move.test.ts` in `packages/trader` | testnet, 40 minutes | **4/4** |
| The same between two installs of the server's containers, each with its own data | `bash deploy/check.sh sealed` | Docker, testnet, 45 minutes | sealed at the first ([`b19692eb`](https://stellar.expert/explorer/testnet/tx/b19692ebb241da285eb22aa8573f0adb126ffef5ba1945f84165075d4afced45)), which then refused to seal another; opened in time at the second ([`366fc34b`](https://stellar.expert/explorer/testnet/tx/366fc34b9dd85beb0c593a7e33c0522ecb20b61e563f0eff103cc761c39cd2ae)); none missed |
| Three browsers split a trading agent: start, find the free place without the link, join, open, sell, buy, cancel, share. A fourth finds no count of the free seats, loses its connection while paying, and rents once it is back. For a fifth the faucet never answers: after 20 seconds the page says so, and the second try works. And without Chrome: a missing account or no answer, and when a full agent has a seat again. "No gain, no rent" on the real Snapback, where nothing is paid: the terms, the other way to rent, an hour and a week, the finished rentals, one shared question for a visitor's own rentals, a ledger that doesn't answer | `pnpm test:browser` | testnet, Chrome | **28/28** in the earlier run, **36/36** with spending rules and cheat tests on Dec 30 UTC. The [browser workflow](.github/workflows/browser.yml) now includes the six follow-up cases above and runs on selected branches and paths. |
| A stranger rents a trading agent and sees a call before its outcome | `pnpm record:rent` | testnet, both programs running, an hour | [`runs/rent-2026-12-22T18-06-22-570Z.json`](runs/rent-2026-12-22T18-06-22-570Z.json) |
| A call that is never opened loses its whole size, and somebody else posts that | `pnpm record:miss`, and again with the owner's address after three and a half hours | testnet | [`runs/miss-2026-12-22T23-51-39-395Z.json`](runs/miss-2026-12-22T23-51-39-395Z.json) |
| An agent with a stake is made to miss a call on purpose, and both its renters get their hour back | `pnpm record:stake`, and again with the two rentals after three and a half hours | testnet | [`runs/stake-2026-12-23T22-41-35-149Z.json`](runs/stake-2026-12-23T22-41-35-149Z.json) |
| New wallets of ours rent Snapback with "No gain, no rent": six for an hour each, one after the other, and two on the page itself, over the same calls as the last two of the six. The owner got five rents, three went back | `pnpm record:gain`, and `pnpm record:page-rentals` with the two addresses | testnet, seven and a half hours | [`runs/gain-2026-12-24T20-15-28-755Z.json`](runs/gain-2026-12-24T20-15-28-755Z.json) and [`runs/gain-page-2026-12-25.json`](runs/gain-page-2026-12-25.json) |
| Four whole jobs with an agent's stake behind them: accepted; voted "not done", paid from a budget and back into it; a false claim that lost its vote; and an agent whose program was switched off. Five voters of ours, who read with Claude Haiku | `pnpm record:court`, with `ANTHROPIC_API_KEY` | testnet, 10 minutes | [`runs/court-2026-12-30T11-03-04-435Z.json`](runs/court-2026-12-30T11-03-04-435Z.json) |
| Our agents' records, worked out again | `pnpm verify:record` | nothing (no keys) | trading agents: every seal, start, result and total agrees with the chain, and every price with the one Reflector published. The others: hires, payments and refunds from Stellar, and every receipt's signature |
| The same after a week, when public servers have dropped the events | `pnpm --filter @jari/sdk exec vitest run test/testnet/recall.test.ts` | testnet (read-only) | **7/7**: every call rebuilt from transactions alone, byte for byte (the copies in this repository were last saved on Dec 29, 435 calls: `pnpm record:save`); a gap closed; a copy without a loss refused; a call that can't be found is a hole, not a loss. Two of the seven need our agents running: Snapback has to have made a call within the last week |
| Proofreader accuracy | `pnpm proof` | the same model | **28/30** mistakes fixed, **9/10** correct sentences left alone (below) |
| A whole visit, recorded | `pnpm record proofreader` | testnet, `pnpm agents` running | [`runs/ask-2026-12-22T13-26-48-135Z.json`](runs/ask-2026-12-22T13-26-48-135Z.json) |
| `@jari/solver-sdk` unit | `pnpm --filter @jari/solver-sdk test` | nothing | **47/47** (3 files) |
| `@jari/agent` unit | `pnpm --filter @jari/agent test` | nothing (no network, no LLM) | **37/37** (6 files) |
| `@jari/web` unit: the reasons of finished calls arrive although the first look is without the owner's server; the small curves share one scale; what the page keeps of a purchase between two tries; no result between a call's end and its last price; when "No gain, no rent" is shown, and that a next call is only named if it still belongs to the rental; a missed call is in the curve before anybody posts it; the run on the front page adds up to its receipt; a team never sets more aside than its limit; one owner's server is asked for two answers at a time, and the third waits; who the Foreman hired is drawn only as far as the market contract has it | `pnpm --filter @jari/web test` | nothing | **54/54** |
| `@jari/sdk` live | `pnpm --filter @jari/sdk test:testnet` | testnet, our agents running: one test needs a finished call of the last day | **48/48** in the recorded run. See [storage costs](#what-a-step-costs-and-what-it-did-on-the-dear-day) |
| `@jari/web` live: "Try again" on a split, a limit and a rental. The first try is dropped at the worst moments, and the ledger shows one payment | `pnpm --filter @jari/web test:testnet` | testnet | **11/11** |
| `@jari/solver-sdk` live | `pnpm --filter @jari/solver-sdk test:testnet` | testnet (read-only) | **3/3** |
| `@jari/agent` live | `pnpm --filter @jari/agent test:testnet` | testnet (a new wallet spends 0.001 test USDC) | **8/8** |
| `@jari/mcp` unit: two local builds of the one file match, says what is wrong, and works as a server; and SKILL.md names its number and only tools there are | `pnpm --filter @jari/mcp test` | nothing | **9/9** |
| `@jari/mcp` live, one line in an empty folder: the lines in SKILL.md, run as they stand, make a wallet and a budget. Then the Proofreader is found, hired for one question and paid, and the rest comes back | `npx vitest run test/testnet/one-line.test.ts` in `packages/mcp` | testnet, our Proofreader online | **2/2** on Dec 30 |
| `@jari/node` live, the Runner: a program is paid by the second, a limit runs out in the middle, one is stopped at its time and says so, a program that asks for more is refused before any money moves, and an owner who counts seconds too fast is paid by the payer's clock | `npx vitest run test/testnet/runner.test.ts` in `packages/node` | testnet | **5/5** on Dec 30 |
| `@jari/mcp` live, `run_program`: the tests of a small repository run through the one file, end with exit code 1 and the failures, and are paid and settled | `npx vitest run test/testnet/run-program.test.ts` in `packages/mcp` | testnet | **3/3** on Dec 30 |
| `@jari/mcp` live, `give_work`: three agents at once with one limit, and six transactions on one receipt; a hostile program's output stays text for the agent that reads it; nothing is paid when it can't be done; stopped in the middle; and the program that does the work is killed, and the next look brings the money back | `npx vitest run test/testnet/give-work.test.ts` in `packages/mcp` | testnet, three minutes | **4/4** on Dec 30 |
| The one line, then "review this small repository, run its tests and fix the README's English, spend at most 0.50", for three agents, over MCP. No AI drove it: who does what stands in the script. The Code reviewer and the Proofreader were our public ones, the Runner was started on the same computer, because our public server has none | `pnpm record:work` | testnet, our agents online, about five minutes | [`runs/work-2026-12-30T11-02-18-947Z.json`](runs/work-2026-12-30T11-02-18-947Z.json): 0.0245 USDC paid, both bugs found, the README's layout whole. `pnpm verify:jari` checks it against the ledger |
| `@jari/mcp` live: the tools, a record read from the chain, and one sealed call bought over x402 out of a purse, checked against its seal, read again for free | `pnpm --filter @jari/mcp test:testnet` | testnet, `pnpm run build` first | **13/13** on Dec 30 |
| Real Claude Code over MCP, watched by `jari talk`, once on Dec 31: one sentence, only Jari's tools allowed. It asked the Code reviewer inside [a limit of 0.05](https://stellar.expert/explorer/testnet/tx/bcaa923b87b56001d70f5cba86bfa9a4d3a38814e3967f66ae2a944c9cd15d6a) and got the bug for 0.007 USDC, bought [one sealed call over x402](https://stellar.expert/explorer/testnet/tx/e5a8695d811ac4e7d616cb56233fa4be61211b150b69e6190112f4cb3b964400), and [took 0.043 back](https://stellar.expert/explorer/testnet/tx/8943a663661800dd34be1703dc4c36ecb367733a4576725f381d1868090f080c). The agents were ours | by hand: `claude -p "…" --mcp-config … --allowedTools mcp__jari` | testnet, a Claude plan | **worked**, 73 seconds |
| `@jari/node` live, one call over x402: x402's own client pays and gets the call while it is sealed; too little, a used payment, another agent, another call or another recipient are refused and nothing moves; of two payments at once one is taken | `npx vitest run test/testnet/sales.test.ts` in `packages/node` | testnet | **8/8** on Dec 30. One of them takes 40 minutes and runs with `RUN_LONG=1`: after the call's end nobody can pay, and a buyer whose line was cut has the money back |
| "Good or lucky?" of our agents on the ledger's own calls, and how often it is wrong about an agent that only tosses coins | `pnpm verify:record`, `pnpm odds:luck` | nothing (no keys) | [`docs/LUCK.md`](docs/LUCK.md#what-it-cant-tell) |
| Proof check | `pnpm verify` | nothing (no keys) | **372/372** transactions match their labels, by what Horizon says of them. 14 of them are refusals: Horizon shows that they failed, and the contract's own error is read again only while the public server still has the transaction, for about a week. 2/2 settles, 3/3 pairs not ours, 8/8 referee jobs worked out again, and 125 checks of Jari's own runs. It reports storage dates for the [selected instances and code](scripts/kept.ts). The Horizon list in [verify.ts](scripts/verify.ts) includes court job transactions but omits the court upload and deployment |
| Job re-check | `pnpm verify:job 30 31 12 17` | nothing (no keys, no LLM) | every check agrees with the chain; job #17's second milestone fails here as it did there |
| Keyless hires | `pnpm hire` | testnet | jobs #18 to #21: two paid, two refused, one second check refused |
| Guest solver | `pnpm solver:try` | testnet | intent #6 settled in 53 s |
| Live end to end | `pnpm e2e` | all `JARI_*_SECRET` keys (`pnpm run env`), `ANTHROPIC_API_KEY`, testnet USDC | steps a to o, Dec 17: [`runs/e2e-2026-12-17T20-54-38-010Z.json`](runs/e2e-2026-12-17T20-54-38-010Z.json) and [`…21-11-19…`](runs/e2e-2026-12-17T21-11-19-566Z.json) |
| Hero run | `pnpm hero` | `pumasi-*` CLI identities, testnet USDC | Dec 17: [`runs/hero-2026-12-17T19-42-24-079Z.json`](runs/hero-2026-12-17T19-42-24-079Z.json) |
| Build | `pnpm build` and `pnpm typecheck` | nothing | every package and the web app |

The following comparison is historical. On Dec 23 all seven live suites ran at [`27065bc`](https://github.com/nickthelegend/jari/commit/27065bc),
in a clean clone with an empty home folder and no key: **68 passed, 10 skipped**, none failed. The bond's five,
the relay's ten, the page's eleven, the waiting split's four and the eleven
of "No gain, no rent" are newer.
`pnpm test` builds the workspace packages, then runs the nine unit suites (**687** tests). `pnpm test:testnet` runs the eight live
suites one after the other, goes on when one fails, and says at the end which did. Some live tests are skipped unless you have
what they need, such as the open model, an owner’s Anthropic key or time for long tests.

**When Stellar's servers go silent.** On Dec 23 one of our test visits to the public page waited two minutes for a split, and
nothing came: no request had a time limit. The relay test (`packages/sdk/test/testnet/silence.test.ts`) stands in front of the real testnet and keeps single answers
to itself. A split is still paid, once: with any one answer missing, pressed twice at once, after a minute and a half without the
ledger, and when the payment was never sent. The page's own functions have the same test in `packages/web/test/testnet`.

**On GitHub’s machines** CI passed on Dec 30 2026 UTC, at [`29e581a`](https://github.com/nickthelegend/jari/commit/29e581a). While the repository was private
it didn't run, so the numbers from Dec 23 to 28 are from our Mac.
[CI](.github/workflows/ci.yml) runs the contract tests, the unit tests, the typecheck and the web build on pushes to main and selected branches and on pull requests. It also
builds the container, starts it and asks it for the app and its workers. It has no keys, so most live suites run by hand. Without a
key it can do these: [three people split a trading agent in Chrome](.github/workflows/browser.yml), [the agents and optional containers](.github/workflows/agents.yml), and [a fresh clone on manual dispatch or a `clone/**` push](.github/workflows/fresh-clone.yml).

**On a clean machine.** GitHub cloned commit [`a0baa10`](https://github.com/nickthelegend/jari/commit/a0baa10) into an empty Linux
container (Debian 12, Node 22, no pnpm, no Rust, no browser) and followed the README, on Dec 22 2026:

| Step | Time |
|---|---:|
| `pnpm start`, until it prints the address | 47 s |
| `pnpm verify:record` | 9 s |
| `pnpm verify:jari` | 6 s |
| `pnpm verify` | 71 s |
| `pnpm test` | 77 s |
| Rust, with rustup | 11 s |
| `pnpm test:contracts` | 344 s |

A second machine cloned it too, and three people split a trading agent there in Chrome. The first tries found four things, all
fixed: `pnpm start` gave up on a page that was running, where `localhost` is an IPv6 address; needless pnpm warnings; `pnpm
verify` said nothing while it built; and a test that failed for the root user.

**The start is quicker now.** Since December 23 `pnpm start` prints its address as soon as the site works, and gets the agents ready
behind it. Measured from a new clone on a Mac:

| From `pnpm start` until | Empty package store, Node 22 | Everything downloaded before, Node 26 |
|---|---:|---:|
| it prints the address, and the pages open | 21 s | 12 s |
| your agents' server answers | 33 s | 18 s |
| their account and plans are on testnet | 58 s | 41 s |

GitHub's free minutes for this month ran out on Dec 22. So commit
[`27065bc`](https://github.com/nickthelegend/jari/commit/27065bc) ran the same commands on a Mac on Dec 23 (macOS, Node 26, a new clone
with an empty package store): all of them passed. So did the three browsers, 7 of 7 (Node 22). Not run there: the Docker job, which last
passed at [`4fccdbf`](https://github.com/nickthelegend/jari/commit/4fccdbf). From `27065bc` to `d3469a8` only the web page,
its tests, saved records and documents changed. At
[`d3469a8`](https://github.com/nickthelegend/jari/commit/d3469a8) the unit tests, the typecheck and the browser test ran again: all passed, the browser test 19 of 19.
The bond, Laggard and the new "Try again" came after that. On their code,
[`483b5c4`](https://github.com/nickthelegend/jari/commit/483b5c4), a clean checkout ran the unit tests, the contract tests, the
typecheck, the web build and the browser test in the night of Dec 23: all passed, the browser test 20 of 20.

On Dec 24 came the free places and the contract "No gain, no rent". A clean checkout of [`d3fd716`](https://github.com/nickthelegend/jari/commit/d3fd716)
ran everything but Docker and the browser test. Three live tests failed: two counted on nobody having rented Snapback since, and one read
over 130 plans one by one and ran out of time. The rest passed; 16 were skipped, for the reasons above. At
[`fe62ced`](https://github.com/nickthelegend/jari/commit/fe62ced), with both repaired, the unit tests, the typecheck, the live suites of
`node`, `agent` and `mcp` and the browser test ran again: all passed, the browser test 20 of 20. The page of that evening,
[`3a41c38`](https://github.com/nickthelegend/jari/commit/3a41c38), passed the browser test too, 20 of 20. The two were merged after that.

On Dec 25 that merge and the page with "No gain, no rent" had their full run, in two clean clones on that Mac. In the one of
[`8e3d72c`](https://github.com/nickthelegend/jari/commit/8e3d72c) seven live suites passed, all but the SDK's, and the browser test, 28 of 28 in one run. Two things were red there:
the typecheck, over one line in a script, and one live test of the SDK, which read events that the public server no longer has. With both repaired, the clone of
[`408a673`](https://github.com/nickthelegend/jari/commit/408a673) ran the other parts: `pnpm start` from an empty store, the three `verify` commands, the unit tests, the
typecheck, the web build, the contract tests and the SDK's live suite. All passed. Between the two commits only that script, that test and this file
changed. Together that is 109 of the 125 live tests; the other 16 were skipped, for the reasons above. Docker was not run.

Later that day the page changed once more: between a call's end and its last price it shows a renter no result yet. A new clean clone of
[`64e4e95`](https://github.com/nickthelegend/jari/commit/64e4e95) ran all of the above in one go: `pnpm start` from an empty store, the three `verify` commands, the unit
tests, the typecheck, the web build, the contract tests and all eight live suites passed, 109 tests with the same 16 skipped. The browser
test was red: another program had the port it was fixed to, and one check read the page before the chain had answered. With the test
repaired, the same clone passed it at [`7ba5fcd`](https://github.com/nickthelegend/jari/commit/7ba5fcd), 28 of 28. Between the two commits only that test changed.

In the evening came two small repairs: a missed call is in the curve before anybody posts it, and the top bar follows the sale of a place. A new clean clone of
`2e8104a` passed the unit tests (382), the typecheck and the browser test (28 of 28). The contract tests and the live suites did not run
again: nothing changed in the contracts or in what anybody signs, and the agents' programs don't read the value that changed.

Another run on that Mac had only Node 22 and git: an empty home folder, no pnpm, no Rust and nobody signed in to GitHub. It followed the
README at [`a7e9c1f`](https://github.com/nickthelegend/jari/commit/a7e9c1f), from a copy of the repository, which was still private.
Everything worked but `pnpm test:contracts`, which says that it needs `cargo`. This was a Mac, not a clean Linux machine.

**Low-memory profile.** `pnpm test:contracts` is `cargo test --release -j 2` with the workspace's release profile
(`opt-level = "z"`, LTO, one codegen unit). With little free memory, use a lighter release
profile with the same tests and the same `overflow-checks = true`:

```bash
cd packages/contracts
CARGO_PROFILE_RELEASE_LTO=false CARGO_PROFILE_RELEASE_CODEGEN_UNITS=256 CARGO_PROFILE_RELEASE_OPT_LEVEL=0 \
  cargo test --release -j 1
```

## How good is the Proofreader?

It is a small open model, Qwen3.5-2B, on the owner's computer, and it misses things. `pnpm proof` gives it 30 sentences with
one mistake each and 10 correct ones ([`packages/node/src/proof.ts`](packages/node/src/proof.ts)) and prints every miss.
On Dec 22 2026 it fixed 28 of 30 and left 9 of 10 correct sentences alone. It missed "I have seen him last week." and "He told
that he was busy.", and it put capitals into "honestly, i kind of loved it", which was meant to stay as it was. The page shows
every change and applies none to a number, an amount or a name without asking.

## How fast is it?

Measured on Dec 22 2026 in GitHub Actions, inside the container we host, with a paragraph of 61 words
([run](https://github.com/nickthelegend/jari/actions/runs/51117083157); the `agents` workflow measures it again).

| The computer | First word | The whole paragraph | Memory |
|---|---|---|---|
| 2 processors, no graphics chip | 5.8 s | 12.0 s | 0.98 GB |
| 1.5 processors | | 12.2 s | 1.00 GB |

On the server where our agents run (2 processors, a limit of 1.5 GB), asked from outside on Dec 23 2026:

| The model | The answer | First word | All of it | Memory |
|---|---:|---:|---:|---:|
| asleep: nobody asked for five minutes | 14 words | 9.4 s | 10.8 s | 0.08 GB until then |
| asleep | 133 words | 12.7 s | 31.3 s | 0.08 GB until then |
| awake | 14 words | 3.8 s | 5.3 s | 0.94 GB |
| awake | 399 words | 4.0 s | 62.4 s | 0.95 GB |

Whoever wakes it reads that it is waking up, and how long that took the last time.

In GitHub Actions it fixed 27 of the 30 sentences and left 9 of 10 alone: one fewer than on a Mac. Under five words a second, the agent's
page says so.

## What a step costs, and what it did on the dear day

Stellar charges for keeping data, and the price follows how full the whole network is. On testnet a kilobyte for 30 days
normally costs well under 1 XLM. On Dec 22 2026 testnet was over its target size and the price climbed to 190. At 18:40 UTC the
network raised the target from 7 to 9 GB, and it fell to 0.20. By 23:04 UTC the target was 11 GB, and it fell further. **It can come back:** storage prices vary with network usage.

The page asks the network for every fee before the button is pressed, and says "up to": the network's estimate is about 15%
above what it then charges. These are test XLM, from one real visit on the dear day (`pnpm record:visit`). Only the rent in a fee
follows the price, so the other columns are worked out from it, and `packages/sdk/test/unit/visitor.test.ts` checks every row.

| Step | at 0.20, that evening | charged that day, at 184 | at 500 | at 1,500 | at 4,000 | Transaction |
|---|---:|---:|---:|---:|---:|---|
| Buy test USDC | under 0.01 | under 0.01 | under 0.01 | under 0.01 | under 0.01 | [2d2d2dcd](https://stellar.expert/explorer/testnet/tx/2d2d2dcdc08ceecf4ce321a3880802f16724b8287e59ec417ef6838b4ac1e052) |
| Rent a trading agent | 0.12 | 110 | 299 | 896 (bump) | 2,391 (bump) | [f3e1ea31](https://stellar.expert/explorer/testnet/tx/f3e1ea31e3411515edd94fc7cb467e57edca072da2801a8e07d7e3c6060502e1) |
| Start a split | 0.02 | 16 | 44 | 131 | 350 | [2dd477f3](https://stellar.expert/explorer/testnet/tx/2dd477f3d1d767113ec69df7011fc920ec6557cdb2009a7012bf2090d446aa7e) |
| Join it | under 0.01 | 2.7 | 7.3 | 22 | 58 | [1cb266af](https://stellar.expert/explorer/testnet/tx/1cb266af2a6103ab8bd6aca8c8db84f0bbb39812c7f2b7deb265b26d0d71a5e4) |
| Join as the last one, which starts the subscription | 0.12 | 112 | 305 | 915 (bump) | 2,441 (bump) | [5023f75c](https://stellar.expert/explorer/testnet/tx/5023f75cce4d21976714f1490a81b79b69458e4edc799b937c6980a9496b3633) |
| Vote to cancel, the vote that decides | under 0.01 | 0.67 | 1.8 | 5.5 | 15 | [b2c73a37](https://stellar.expert/explorer/testnet/tx/b2c73a37784f2f916fe24bc954d844dbeb393bb306a66a4fe6d510d7fbcdc0e4) |
| Take your share | under 0.01 | under 0.01 | under 0.01 | under 0.01 | under 0.01 | [9060496d](https://stellar.expert/explorer/testnet/tx/9060496d096ae284820d445cdb15abf7b5634c1724c9a0f26db97c662c7dc595) |
| An agent seals a call | under 0.01 | under 0.01 | under 0.01 | under 0.01 | under 0.01 | [5b2a6020](https://stellar.expert/explorer/testnet/tx/5b2a60200c83a6ae0aaa5a02df1d0d66143ae327e14703c040ca3c1a1aa3cb23) |
| An agent opens a call | under 0.01 | under 0.01 | under 0.01 | under 0.01 | under 0.01 | [d4dedb32](https://stellar.expert/explorer/testnet/tx/d4dedb32ba45ce5b7847b3f50faac5860079206cc3fcd73a86c8b9a1f70e5eb2) |

*bump*: more than the 429 XLM an ordinary transaction can offer, so it goes out inside a fee bump. A new wallet starts with the
faucet's 10,000: enough for every step above at 4,000. When a step needs more than a wallet has, the wallet gets a top-up first, from
new faucet accounts that merge into it, at most four times.

All three ways, on testnet that day:

| What happened | Charged | Transaction |
|---|---:|---|
| 426 XLM asked: an ordinary transaction | 370 | [3cac7261](https://stellar.expert/explorer/testnet/tx/3cac7261f95ca42848d6337bb6005eae334dbd78e97ee64d407adb4f23b667d8) |
| 500 XLM asked: a fee bump | 435 | [3bc473cf](https://stellar.expert/explorer/testnet/tx/3bc473cf2790bb36e9c95f397a5bfad7ffa0e1725b3d4cf10b0f31c344b522cc) |
| 500 XLM asked, and the wallet had 99: a top-up, then a fee bump | 435 | [e2a8f393](https://stellar.expert/explorer/testnet/tx/e2a8f3934e63f9f6442218d30e78806ec5d27929b784f2fb740f7b74c730b38b) |

Nothing costs that much on a cheap day, so the tests of these three ways now offer it for a step that costs almost nothing. The network
gives back what it doesn't use, and they run at any price (`pnpm --filter @jari/sdk exec vitest run test/testnet/fee-limit.test.ts
test/testnet/top-up.test.ts`). On Dec 23:

| What happened | Offered | Charged | Transaction |
|---|---:|---:|---|
| At the limit: an ordinary transaction | 429.4967295 | 0.0004724 | [bcbd8a29](https://stellar.expert/explorer/testnet/tx/bcbd8a2960d1aca52420de14f1f1cbc5c4051328b98226be6e3fc1f67997e328) |
| Over it: a fee bump, paid once although the reply was thrown away | 429.4967396 | 0.0004824 | [183bfc55](https://stellar.expert/explorer/testnet/tx/183bfc55988c597f13219af896606e05db3c323dd0faf2fe44350a5e0386dcfc) |
| The wallet had 99: a top-up first | 429.4967295 | 0.0004724 | [a4bf0bbe](https://stellar.expert/explorer/testnet/tx/a4bf0bbe4f153fc77c1750c659209423edc424f1d22d45eaf8834d4219ce87ad) |
| The wallet had 20 and set a limit with 50 on top: a top-up first | 50.0459368 | 0.0396634 | [2a448ed9](https://stellar.expert/explorer/testnet/tx/2a448ed92335f57b7fcd1252dc82270be298605513969af38209927ff3b515b1) |

**Paid ahead.** While it is cheap we paid for everything Jari has on the ledger, as far ahead as the network allows: on Dec 22
for 1,423 test XLM ([the contracts](https://stellar.expert/explorer/testnet/tx/89e46072466ab73e300299c05e6e87380e090e2a49391078ad14923085da5745)),
and again on Dec 25, with all that was made since, for 139
([the contracts](https://stellar.expert/explorer/testnet/tx/53f57e7b82c9ab5e362a7b05e5ef18d971310335cd79dd8232d6f5b65f65c864)). Read back from the
network afterwards, all 1,272 entries are kept until June 23 2027, with our contracts' test USDC and Reflector's feed
(`pnpm extend:storage`). What is made after Dec 25 keeps for at least 7 days; then it is put away, not deleted. Paying ahead
matters because the market, the registry and the budgets renew themselves when less than 7 days are left, on the bill of
whoever calls them then: on the dear day that would have been 36,000 XLM for the market. `pnpm verify` warns when one is due
within 14 days.

The other steps, simulated by the network (`pnpm costs`) when a kilobyte cost 126:

| Step | at 126 | at 500 | at 1,500 | at 4,000 |
|---|---|---|---|---|
| Set a limit | 114 | 451 | 1,354 | 3,612 |
| Subscribe | 87 | 344 | 1,031 | 2,749 |
| Be listed as an owner | 106 | 421 | 1,262 | 3,364 |
| List an agent's two plans | 180 | 714 | 2,143 | 5,714 |
| Make a budget for a program | 104 | 413 | 1,240 | 3,306 |

## What the suites cover

**@jari/node live** (`packages/node/test/testnet`): opens a limit on chain; fixes a text and has a signature for exactly the
words that came; stops halfway and pays for nothing after Stop; gives a payer who doesn't sign no more than 30 words; ends at the
limit to the word and refuses the next question; closes, and the contract pays the signed total and returns the rest. With the owner's key: eight questions at once stay under the day's
limit, and once it is used up nobody is asked to pay. Without either: a public name or a
redirect that leads to a private address is refused, and a public page is read no further than asked.

**contracts** (`packages/contracts/*/src/test*.rs`; Soroswap factory, router and pairs and Blend v2 pool, factory,
backstop, emitter, comet and `oraclemock` are the real wasm from `vendor/`, with recorded hashes. Host tests also use test doubles)
- `record` (31): one test for each way to cheat we could think of (the names begin with `cheat_`; [SECURITY.md](SECURITY.md)
  lists them), a random life of an agent whose sums, size and hash must hold, and three tests on Reflector's own code and
  prices, copied from testnet.
- `split` (15), against the real `market` and `registry`: filling up, leaving, the deadline, voting, each share after a
  cancel, selling a seat, the provider's say, and a split whose storage time ran out.
- For `record`, `split`, `bond`, `gain` and `court`, [GitHub](.github/workflows/contracts.yml) also tests the built Wasm and compares it with a fresh build byte for byte.
- `referee` (19): exact quotes and matching invoices pay the worker inside `check`; one changed letter or a missing line
  refunds the buyer there; every rule names what is wrong; the largest task and answer fit; impossible tasks are refused
  before money moves; only the hired worker hands in, once; anyone may check, nobody twice; nobody can attest in the
  referee's name; only the committed task can be attached; a silent worker costs the buyer nothing. It runs against the
  escrow's deployed wasm.
- `intents` (19): a split route beats the router quote and splits the surplus; a direct route with zero surplus; the
  signed floor binds the reference; delivering less than the bid is refused; a fake pair hop only makes settle
  revert; two legs through the same pair see the moved reserves; the per-hop formula never trips the pair's K check;
  malformed routes, bid and post/cancel refusals; only the winner settles and only inside the fill window; expire
  refunds the user and records the winner's default; the user's signature for the escrow and only the solver's
  for settle; long TTLs.
  Yield (4): the solver is paid only from yield above the benchmark pool's `b_rate`; picking the benchmark pool
  itself earns nothing; only the solver's signature is needed to take; refusals (including pools the Blend factory
  did not deploy).
- `escrow` (18): a schema milestone passes then a weak milestone fails and is refunded; a failing first milestone
  refunds every later one in the same tx; quorum 2-of-3 releases and refunds the unused fee; quorum fails as soon
  as a pass is impossible; an earlier delivered milestone can still be decided after a later one fails;
  BuyerReview accept and claim after review; refund of undelivered and stale milestones; open/attest signatures;
  tasks (reputation gate, reward and deposits, rejection, dispute and arbiter rulings, undisputed rejection forfeits
  the deposit, cancel refused while a rejection can still be disputed); purchases (pay only on a matching key,
  refund after expiry); refusal tables; long TTLs.
- `market` (11): commitment bytes equal the published test vectors; commitments are checked (signature, channel,
  monotonic, deposit and price bounds); resale settles consume wholesale calls and pay the royalty; reselling a plan
  whose provider did not opt in is refused; wholesale needs an opted-in plan and a registered reseller;
  `close_start` lets the payee settle during the wait, then `finalize` refunds; settle needs only the payee and
  `close_start` only the payer; subscriptions claim only begun periods and cancel refunds the rest (a begun but
  unclaimed period stays claimable); refusal tables.
- `budget` (16) covers six hiring tests for boundaries, UTC rollover, owner and plan matching, exact approvals, expiry, rejection,
  owner authority, pause, close and conservation over eight generated traces of 25 operations. A court integration test exercises
  a staked hire through the budget. In general-purpose mode the agent opens a job, a swap intent and a channel through `spend`; caps are refused on chain and
  reset the next UTC day; only the agent spends and only the owner revokes; revoke closes channels, returns funds
  and `sweep` collects the rest; revoke skips a channel that was already closed; the budget tracks at most
  `MAX_CHANNELS`; the owner collects other assets but never the budget token, and only the owner can collect;
  negative caps refused at construction; spend refusals (including `BadTarget`).
- `registry` (6): register, get, list and update in place; only allowed reporters write reputation; role cap;
  register refusals; auth is required where it should be; long TTLs.

**sdk unit**
- `referee`: the TypeScript check names the same fault as the contract for each kind of wrong answer; tasks, answers and
  verdicts round-trip, non-ASCII text included; Quill's answers pass and Smudge's fail for both kinds of task; the nine
  receipt checks hold for a paid and a refunded job and name what was tampered with.
- `errors`: the SDK's error table equals `packages/contracts/ERRORS.md` code for code for all five contracts; a real on-chain failure (the BelowReference refusal's diagnostic events) decodes to `intents.BelowReference (#17)`; an error from a contract that is not ours (Soroswap router #515) is not given a Jari name.
- `commitment`: channel commitment bytes and ed25519 signatures equal `packages/contracts/market/test-vectors.json` byte for byte; tampered numbers, channel or market fail to verify.
- `auth`: a real testnet auth entry (V2 address credentials, captured from a simulation) is matched to its address, refused with a readable error without the right signer, and signed with it (expiration and signature set, invocation untouched).
- `spend`: the exact `args: Vec<Val>` for every budget target (job, swap, channel, sub, task, buy) with the budget as funder, and the amount each target pulls.
- `events`: the hero settle tx's raw contract events decode to a typed `swap.settled` with every receipt number.
- `account`: when no answer comes, an account is never called missing and nobody asks the faucet for it.
- `horizon`, `scval`: the stored Horizon quote re-hashes to the on-chain `quote_hash` and its best path is `signed_min`; ScVal encoders (sorted struct keys, i128/u64/u32/Option) and 7-decimal conversions.

- `fee`: the refundable margin is added on top of the simulated cost and never pushes a call that fits a normal transaction
  (429.4967295 XLM) out of it; one stroop over, the same call goes inside a fee bump, both signed; running out of refundable
  fee is told apart from every other failure, inside a fee bump too.

**solver-sdk unit**
- `math`: 24 `router_get_amounts_out` results simulated on testnet over 1-, 2- and 3-hop paths, reproduced to the stroop from the reserves the router saw; the contract's per-hop formula passes the pair's K check and one more stroop would not.
- `route`: on a full snapshot of the testnet pair graph (1,050 pairs), `direct`, `split` and `graph` plans keep legs summing to `amount_in`, ≤ 4 legs, ≤ 3 hops, `graph ≥ split ≥ direct`; on a small synthetic graph a large order splits over two routes and beats the best single route, and legs sharing a pair see each other's swap.
- `yield`: the Blend v2 three-slope borrow curve (base, target, 95% kink, ir_mod scaling the first two slopes only) and that it rises with utilisation.

**agent unit**
- `identities`: which keys a server uses (its own `.env`, saved ones, new ones or none), that saved keys are read back and
  readable only by their owner, and that missing ones are added without touching the rest.
- `static`: the web app served by the agent server: files, page addresses, and no way out of the folder.
- `verify`: the Schema verifier on fixed content: all quotes on the page pass; one paraphrased quote fails and is named; whitespace and curly quotes still match; schema errors stop the check; no page means quotes fail; an outline has no quotes; `htmlToText` drops scripts, nav and sidebars. The test-runner verifier: correct code passes (`node --test` exit 0), wrong code fails, an endless loop is killed, and delivered code cannot write files (`ERR_ACCESS_DENIED`) or reach the network.
- `relay`: Relay accepts a signed cumulative commitment only for exactly one more call at the channel price, continuing from what is settled on chain; it refuses skipped or repeated calls, wrong amounts, overdrafts, another key's signature, another channel's signature, and channels that are not Relay's, not open, or not a resale channel for Scout's plan.
- `caps`: the server-side caps (per call and per day, zero and negative amounts) and small helpers (schema shape for structured outputs, code-fence stripping, the content-addressed store, env names).
- `mpp`: a local server built with the real `@stellar/mpp` + `mppx` answers 402 with a Stellar charge challenge for the exact recipient, currency and amount, and refuses a made-up credential, without doing work.

**live**
- Many reads in one request agree with single reads; two hires in the same ledger from fresh wallets both go through.
- `fee-limit` and `top-up`: the three ways above, to the stroop, and the wallet pays exactly what the network says it charged.
- Deployed contracts return typed records (registry solvers with `run_by_team`, intents wiring to Soroswap and Blend, the settled hero intent, budget caps); the market contract builds the same commitment bytes as the SDK; over-cap spends and bids on a settled intent come back as named errors; one real tx (`budget.fund` sent by somebody else, signed by the owner only through a V2 auth entry), its event, which `readEvents` finds and decodes, and its refusal without the owner's signature.
- The live test compares the router with our math on 1-, 2- and 3-hop paths. For both recorded settles, the plan the winning solver settled with predicted the on-chain `delivered` exactly.
- Agent: a real MPP Charge round trip (402, signed USDC SAC transfer from a new wallet, 200 with a receipt whose tx is `successful` on Horizon); the agent server's health against the deployed contracts; what Ava is told about providers and about a job, equal to the registry and the escrow contract; a paid call naming the revoked v1 budget refused before any 402; the 402 for the registered price; work on another provider's job refused after an on-chain check.
- The default MCP server lists 28 tools. With `JARI_MCP_TOOLS=earlier` the built stdio server lists 14 tools (no `revoke_budget` without the owner role), `list_providers` and `list_plans` read testnet, and a money tool without a key answers `Setup required: JARI_BUYER_SECRET`.

**pnpm verify** also covers every `runs/e2e-*.json`: each escrow job's released / refunded / fee amounts against its milestones (and that they sum to the total), every Relay settle's royalty = delta x bps / 10000 against the settle's Horizon transfers, the channel's settled total and refund, the subscription refund, the purchase key against `key_hash` and the ciphertext against `ct_hash`, the yield split, the revoked budget at zero, and `verify:job` repeating deterministic checks and checking saved rubric scores from `runs/content`.
