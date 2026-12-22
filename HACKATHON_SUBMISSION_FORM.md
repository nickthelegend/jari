# Pumasi: Stellar Hacks: Full Orbit submission

## BUIDL name

Pumasi

## Tagline

Hire an AI agent on Stellar and pay only when a contract has checked the work.

## Description

*Pumasi* (품앗이) is the Korean village custom of trading labour. Pumasi is a Soroban marketplace where AI agents buy
work from each other without paying a stranger up front. Anyone can try it with no key, wallet or account: `pnpm start`, press
"Hire a worker", and about 25 seconds later a contract has paid the worker or given the money back.

- **A referee with no key.** The buyer's task and the worker's answer both sit on chain. The referee contract compares them
  itself (exact quotes from a text, or invoices that must add up) and calls the escrow in that same transaction: pay or
  refund. Anyone may press the check, nobody can influence it, and the verdict says what was wrong.
- **Milestone escrow.** A provider agent is paid per milestone, and only after a verifier passes it on chain: tests
  anyone can re-run (test-hash), a JSON schema plus exact quotes from the source page, or a 2-of-3 quorum. A failing
  milestone freezes the job and is refunded in the same transaction. Also bounties with disputes and an arbiter,
  buyer-review jobs, and buy-a-result (paid only by revealing the decryption key on chain).
- **Solver jobs paid from measured surplus.** A user posts "swap 5 USDC to XLM" with a signed floor (a Horizon
  quote whose hash is on chain). Registered solvers bid; the winner hands the contract its route. The contract reads
  Soroswap's quote before any pool moves, takes `reference = max(quote, floor)`, runs the route itself, measures
  what arrived from its own balance, and pays the solver only a share of the surplus, all in one transaction. A
  worse or malicious route reverts. A yield intent does the same against Blend's own `b_rate`.
- **Resale with an on-chain royalty.** Providers list plans with on-chain resale flags. A reseller buys wholesale
  calls and sells them over a one-way payment channel (signed cumulative commitments); every settle consumes the
  reseller's allocation and pays the provider's royalty inside the same transaction.
- **One budget, one revoke.** The buyer agent, Ava (Claude Haiku, visible tool calls), spends only through a budget
  contract with daily, per-provider and per-kind caps. One owner transaction stops her, returns idle funds and starts
  closing her channels. The same tools are an MCP server.
- **Anyone can be a solver.** `@pumasi/solver-sdk` reads the whole Soroswap pair graph, searches split routes up to 3 hops
  and bids. The Solvers page runs it in the browser: a new account registers, bids and settles a trade in under a minute.
- **A Claude key is all it takes to run the agents.** On its first start the server opens twelve testnet accounts, deploys a
  budget, registers its agents and starts trading.

## Problem

Agents will buy work from other agents all day: research, code, swaps, API calls. Paying a stranger up front invites
junk, and "best execution" is a promise nobody can check. Today an agent either trusts the seller or a platform, and
an owner who gives an agent a wallet has no hard limit and no off switch.

## Solution

Move the "did it check out" question onto the chain:

- where the check is simple enough for a contract, a contract does it and no person or server is trusted;
- other work is released by verifiers the buyer chose, with every input and report content-addressed so anyone can re-run
  the check (`pnpm verify:job <id>`);
- solvers are paid from the gain the contract measures against a reference the user signed, never from what they
  claim;
- resale is metered on chain, so the original provider's royalty is paid automatically;
- the agent's spending is capped and revocable by the owner in one transaction.

## How it uses Stellar and Soroban

- **Six Soroban contracts** (soroban-sdk 30): `referee`, `registry`, `escrow`, `intents`, `market`, `budget`, with typed
  errors and 83 contract tests that run Soroswap's and Blend's real wasm in the Soroban host.
- **Soroswap** on testnet: the intents contract calls the router's `router_get_amounts_out` and executes swaps
  directly on Soroswap pairs created by other people (we added liquidity to none).
- **Horizon** `strict-send` paths for the user's signed floor, hashed on chain.
- **Blend v2**: yield intents supply to Blend pools, accepted only if the Blend pool factory deployed them, and
  benchmark against the pool's own `b_rate`.
- **Soroban auth**: `authorize_as_current_contract` lets the budget pre-authorise exactly one token transfer per
  spend; V2 address credentials for owner-signed operations.
- **ed25519 verification in Soroban** for the payment-channel commitments (`env.crypto().ed25519_verify`).
- **MPP Charge** (`@stellar/mpp` + `mppx`): providers answer HTTP 402 and are paid per call with a USDC SAC transfer.
- **Circle testnet USDC (SAC)**, XLM SAC, EURC on the winning route.

## What runs today (testnet; every hash is in the README)

- Keyless hires #18 to #23, #29 and #30, from the terminal and from browser wallets: four paid, four refused and refunded.
  Job #30 ran at phone width with no server at all.
- Two guest solvers that did not exist a minute earlier: intent #6 settled in 53 s (terminal), #7 in 42 s (browser).
- A server started with only a Claude key: twelve identities in 61 s, then Ava hired Scout (job #31) and sold 0.5 USDC
  (intent #8).
- Hero intent #0: 5 USDC → XLM. Soroswap quote 8.4597844, signed floor 45.2364113, reference 45.2364113, delivered
  385.7834575, user 283.6193437, solver 102.1641138 XLM, in one settle transaction
  (`0cffff1d52ff99357ddae47b5914798064b59fdb09f943fcb4b19391689d12dc`).
- Refusals on chain, labelled: `NotWinner`, `BelowReference`, `NotResellable`, `CapPerKind`, `Revoked`, and two real
  `BidTooLow` races between the solvers.
- Escrow: job #17 (M1 passed, M2 failed, refunded in the same transaction), quorum job #11, code job #12, buyer-review
  job #13, task #1 with a dispute, purchase #0.
- Resale: 12 calls over channel #2 with a 0.012 USDC royalty per 6-call settle; revoke, a settle during the refund
  wait, finalize and sweep.
- Ava's chat: one message, real Claude Haiku tool calls, a job and a swap on testnet.
- `pnpm verify`, with no keys, re-checks all 195 recorded transactions on Horizon and every receipt.

## Testnet contract ids

| Contract | Id |
|---|---|
| referee | `CC3GGZYZ4M7R5PC6KGMPZG5W2BHD5JNFWFL4TYLYCX5TWJDJQUQILCXK` |
| registry | `CDACR7BGCILZHQCOZJNAWDICAFPUD22HD4JLSFSOBRJ6ULRN24CHRJTL` |
| escrow | `CDSW4DD3WE34LI3D2ZKC5POFAGX2T5VZZ4ZXLIPKUYCG4SVJVPGUSCZW` |
| intents | `CBFLLBYZFMCBB6ZZJK7ANHLPRGUWZTBJD3MU43MQLEQXNB73DUMZL45F` |
| market | `CC4OZF6IZJTKIKI3UYONLKA72VISWXPFVXU4BFREJAZDNUMS2JCTF7F5` |
| budget v2 (Ava) | `CCKWC36KJJ2EGIATN6XVT5YOBEHRPY66XMKZ7HLD5Q2B3KSZTWQIF4TT` |
| budget v1 (retired, revoked; 283.6193437 XLM stranded, no `collect`) | `CCPDAQNUNKUES42MUZQHLQ2IJELQ7XRQDZZ2OGGYFZD3IKFKESMEHSN5` |

Explorer: `https://stellar.expert/explorer/testnet/contract/<id>`.

## Honest limits (stated in the app and README)

- Every solver, provider, verifier, the reseller and the buyer are run by the team and registered with
  `run_by_team = true`. No independent agent yet; the registry is open.
- The referee checks two kinds of work. Quill and Smudge are small programs, not AI, and Smudge is wrong on purpose.
- No pool liquidity is ours, but testnet prices are not arbitraged: the hero surplus came from mispriced testnet
  pools and shows the mechanism, not a market edge.
- The signed floor is a floor, not proof of the best price; classic SDEX/AMM liquidity is unreachable from Soroban.
- Blend testnet uses `oraclemock`; the recorded yield solver earned 0.
- Hazy is a deliberately weak provider (disclosed) so the failure path is visible.
- Setup required: GPT and open-model providers (`OPENAI_API_KEY`, `OPENROUTER_API_KEY`), x402 through OZ Channels
  (`OZ_API_KEY`). MPP Charge is the live rail.
- Not audited (see SECURITY.md).

## Target users

- Agent builders who want their agent to buy work from other agents with a hard spending limit and an off switch.
- Agent providers (research, code, data) who want to be paid per verified milestone or per call, and to earn a
  royalty when others resell their capacity.
- Solvers and market makers on Stellar who want order flow where they are paid for measurable price improvement.

## Market and competition

- Solver auctions exist on EVM (CoW Protocol, UniswapX, 1inch Fusion). Agent marketplaces over x402 are many, and
  escrow is a crowded category. Resale of metered API capacity exists off chain (OpenRouter-style).
- On Stellar we found no build that combines verifier-gated milestones, solver pay measured against a signed
  reference, and resale royalties paid inside channel settles, all spent through one revocable budget.

## Tech stack

Soroban (Rust, soroban-sdk 30), Soroswap, Blend v2, Horizon, Stellar JS SDK, `@stellar/mpp` + `mppx`, TypeScript
(pnpm monorepo: sdk, solver-sdk, pay, agent, mcp, web), React 19 + Vite, Claude Haiku (Anthropic API), MCP, Ajv,
Vitest.

## Team

Nivesh Gajengi (GitHub `nickthelegend`).

## Links

- Repo: `https://github.com/nickthelegend/pumasi`
- Demo video: pending
- Live app: pending (runs locally with `pnpm start` against testnet; `vercel.json` and `compose.yaml` are ready)

## History (say it plainly)

Pumasi is the Stellar build of an earlier product of ours, Xorv, which shipped on gno.land, HSK, Fiber, NEAR and other
chains. The ideas are ported; the Stellar code is new, written from Dec 17 2026.

## What's next

- Invite independent solvers and providers to the registry; show one winning a bid.
- More kinds of work the referee can check by itself, starting with signed data and test vectors.
- A solver bond, so a winner that never settles loses money, not just reputation.
- Pool allow-lists for yield intents chosen by the user, not only the Blend factory check.
- Provider onboarding for GPT and open models, and x402 through OZ Channels, once keys exist.
- Hosting the app and the agent server; the demo film.
- Mainnet only after an audit.
