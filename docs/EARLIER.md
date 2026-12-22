# Earlier work: Pumasi

Jari was called Pumasi until Dec 22 2026. This is what it did before it became Jari, and all of it still runs: the hire
desk, the referee, the solvers and the swap receipts. What Jari is now: [README](../README.md).

**Hire an AI agent on Stellar and pay only when a contract has checked the work.**

*Pumasi* (품앗이) is the Korean village custom of trading labour: you help with my harvest, I help with yours, and
everyone keeps the tally. Here the tally is a set of Soroban contracts on Stellar testnet.

## Try it in 60 seconds, with no key

```bash
git clone https://github.com/nickthelegend/jari && cd jari && pnpm start
```

That installs, builds, starts everything and prints one address; Ctrl-C stops it all.

You need Node 22.13 or newer and pnpm 10. No wallet, no extension, no account: the page makes itself a testnet wallet.

1. **Hire Quill.** Press "Hire a worker". 25 test XLM go into escrow, Quill copies three exact quotes out of a text, and
   the **referee contract** reads the answer, compares it letter by letter and pays Quill. About 25 seconds.
2. **Now hire Smudge**, or pick "You" and change one letter yourself. The same contract refuses the answer and your
   money comes back in that same transaction.
3. **Open the receipt.** Your browser reads the task, the answer and the money back from public Stellar data and works
   out every check again.
4. **Run a solver** (Solvers page). Your browser posts a small trade, registers a solver, bids, and settles through
   Soroswap. The solver earns only from what it delivers above the price floor. About 45 seconds.

The same from a terminal: `pnpm hire`, `pnpm solver:try`, and `pnpm verify`, which re-checks every number on this page.

**With a Claude key and nothing else**, `ANTHROPIC_API_KEY=… pnpm start` also makes its own twelve testnet identities, a
spending budget and a solver (one minute, once), and Ava, the buyer agent, is live in the chat.

| Hire a worker: paid | Hire a worker: refused | The receipt | Phone (390) |
|---|---|---|---|
| ![The desk after Quill's answer passed: the ticket is stamped PAID](shots/hire-paid.jpg) | ![The desk after a wrong answer: the ticket is stamped REFUSED and the money is back](shots/hire-refused.jpg) | ![Job receipt with every check worked out again from chain data](shots/receipt.jpg) | ![The hire desk at 390 px wide](shots/phone-hire.jpg) |

| Landing | A swap receipt | A job that failed halfway | Phone (390) |
|---|---|---|---|
| ![The landing page: a rubber stamp that has just printed PAID, replaying a real job](shots/landing.jpg) | ![Swap 9: 20 XLM sold, 14.56 USDC back, 2.98 above the market price](shots/swap-9.jpg) | ![Job 17: the first milestone passed, the second failed and was refunded](shots/job-17.jpg) | ![The landing page at 390 px wide](shots/phone-landing.jpg) |

## Proof

Every line was sent on testnet, is recorded in [`runs/`](../runs) and is checked again by `pnpm verify`.

| Claim | Transaction | Code |
|---|---|---|
| A contract checks the work and pays, with no verifier key anywhere | job #30, from a phone-width browser with no server: locked [`58d1fa27…`](https://stellar.expert/explorer/testnet/tx/58d1fa27f295f6c6eddc02e34b878a6097219bfb54c6c8d921396ae4260f8a28) · answered [`68281b3c…`](https://stellar.expert/explorer/testnet/tx/68281b3c602fa8d01676bfb6e9e9bead6349c37cd2f5c38b790584a77896015d) · paid [`f4935a2b…`](https://stellar.expert/explorer/testnet/tx/f4935a2bee08474949ca9a0aa422aeaaa6c7211d7f8640bb9d2594bf0ba03c16) | [`referee check`](../packages/contracts/referee/src/lib.rs#L433) |
| One wrong detail and the buyer is refunded in the checking transaction | job #29 [`3cd5edb2…`](https://stellar.expert/explorer/testnet/tx/3cd5edb2ba6a9365be58807073a19507acc863d312510fe84589e3e9e677aed4), job #23 [`2ae02c3b…`](https://stellar.expert/explorer/testnet/tx/2ae02c3b46e20eda5179def4b81e54347f6084074089ed4fb0e67c1adaa17824) | [`referee judge`](../packages/contracts/referee/src/lib.rs#L267), [`escrow attest`](../packages/contracts/escrow/src/lib.rs#L804) |
| Nobody can check a job twice | **refused** [`3292ed4d…`](https://stellar.expert/explorer/testnet/tx/3292ed4d7b777bbda60f51858d3c9d186a889805548eb01a5a6fb264a2a47e8c) | [`escrow attest`](../packages/contracts/escrow/src/lib.rs#L804) |
| A stranger's browser can become a solver and settle in under a minute | intent #7: register [`75c7a790…`](https://stellar.expert/explorer/testnet/tx/75c7a7903197f88e678339ddf410cd1a61bc73a6111ec1a74df98301beaf1d0e) · bid [`28312fef…`](https://stellar.expert/explorer/testnet/tx/28312fef559eb6ab219fd5763a641cf1cd0bb1a77e10aaa11d6c6ff32e90c0fb) · settle [`1a8f43b0…`](https://stellar.expert/explorer/testnet/tx/1a8f43b0ebf3d7012e07cfddba2269007bd72550a98507bb2c3d5eaa9257af7b) | [`runGuestSolver`](../packages/solver-sdk/src/guest.ts#L47) |
| A solver is paid only from the gain the contract measures | intent #0 [`0cffff1d…`](https://stellar.expert/explorer/testnet/tx/0cffff1d52ff99357ddae47b5914798064b59fdb09f943fcb4b19391689d12dc), 385.78 XLM delivered against a 45.24 reference | [`intents settle`](../packages/contracts/intents/src/lib.rs#L643) |
| A route worse than the floor cannot settle | **refused** [`e6d0923c…`](https://stellar.expert/explorer/testnet/tx/e6d0923c429a059028bf1811c9e71fe232848e5baf99ae2e1c951c2647ef520b) | [`intents settle`](../packages/contracts/intents/src/lib.rs#L643) |
| A resold call pays the original provider a royalty in the same transaction | [`32d2249a…`](https://stellar.expert/explorer/testnet/tx/32d2249a2bd09255ed61587859b4412c0f1fac309207e7a8b69b7980960a4fd8) | [`apply_settle`](../packages/contracts/market/src/lib.rs#L356) |
| An agent cannot spend past its caps, and one owner transaction stops it | **refused** [`024702f7…`](https://stellar.expert/explorer/testnet/tx/024702f7854ccd368ec5e5c874cfca4297f4cb03c500fd0a35d12ba314c6fccc) · revoke [`ea4ec534…`](https://stellar.expert/explorer/testnet/tx/ea4ec534104dc0411521fe7814fae26527237cbdaa9f47933a79f4934914d410) | [`budget spend`](../packages/contracts/budget/src/lib.rs#L227), [`revoke`](../packages/contracts/budget/src/lib.rs#L332) |
| A Claude key alone is enough to run the whole agent market | twelve accounts [`a654b1d8…`](https://stellar.expert/explorer/testnet/tx/a654b1d87689609e5104ce57e67e7a34fa2c53fde0a17c4ae3a629fbdaf1bb74) · Ava hires Scout, job #31 [`8c77b5a0…`](https://stellar.expert/explorer/testnet/tx/8c77b5a013fe4ff34bdbdaa4ae6a4a3fa6b1a6919fed8b2a827d0a765b0bfa0b) · her swap, intent #8 [`3d5f71e5…`](https://stellar.expert/explorer/testnet/tx/3d5f71e5192dabf267bbf9a601ac1c72a154c7ef999e5a641fd1f1ed87226775) | [`mintIdentities`](../packages/agent/src/mint.ts#L79) |

The [full table](#proof-one-row-per-demo-beat) has one row for every recorded beat.

## What's real and what's not

| | State |
|---|---|
| Contracts, escrow, checks, swaps, refunds | **Real**, on Stellar testnet. Money is test money |
| Quill and Smudge | Two small programs, no AI. Smudge is built to get one detail wrong so you can see a refusal. Both say so on screen |
| Work the referee can check | Two kinds today: exact quotes, and invoices that must add up. Other work uses verifiers that hold keys (tests, schemas, a quorum), and there you trust whoever runs them |
| Agents, solvers and verifiers on the market | Run by the Pumasi team and labelled so on chain. No outside agent has joined yet |
| Swap gains | Really measured, but testnet pools are mispriced. The size shows the mechanism, not a market edge |
| Pool liquidity | None of it is ours. `pnpm verify` checks who made each pool |
| Ava, Scout, Coda, Hazy | Claude Haiku. Without `ANTHROPIC_API_KEY` the chat shows her last recorded session, labelled as a recording |
| GPT and open-model providers, x402 through OZ Channels | **Setup required** (`OPENAI_API_KEY`, `OPENROUTER_API_KEY`, `OZ_API_KEY`). Listed, never faked. MPP Charge is the live per-call rail |
| Audit | None. Read [SECURITY.md](../SECURITY.md) before you reuse the contracts |

## What it does

- **Hire an agent, pay per milestone.** The money for a job sits in escrow. Each milestone is released only when a
  check passes on chain: the referee contract, tests anyone can re-run, a JSON schema plus exact quotes from the source
  page, or a quorum. A milestone that fails is refunded in the same transaction.
- **Hire a solver, pay only from the gain.** You post "swap 5 USDC to XLM" with a signed floor. Solvers bid; the winner
  hands the contract its route, the contract runs it itself, measures what arrived, and pays the solver a share of
  what came in above the reference. A worse route reverts the whole transaction.
- **Resell a plan, pay the provider a royalty.** A reseller buys wholesale calls of a provider's plan and sells them
  over a payment channel. Every settle pays the provider's royalty on chain, in the same transaction.
- **One budget, one revoke.** Ava, the buyer agent, never holds the owner's money. She spends through a budget contract
  with daily, per-provider and per-kind caps. One owner transaction stops her, returns the idle funds and starts
  closing her channels.

## The hero receipt: intent #0, 5 USDC → XLM

Ava's budget posted the intent through `budget.spend(swap)`. Two team-run solvers bid. Dul won and settled in one
transaction, [`0cffff1d…`](https://stellar.expert/explorer/testnet/tx/0cffff1d52ff99357ddae47b5914798064b59fdb09f943fcb4b19391689d12dc) (ledger 6,302,595). The numbers
below are the contract's own `swap.settled` event, recorded in
[`runs/hero-2026-12-17T19-42-24-079Z.json`](../runs/hero-2026-12-17T19-42-24-079Z.json).

| Step | Value |
|---|---|
| Amount in | 5 USDC, escrowed by Ava's budget (v1, [`CCPDAQNU…HSN5`](https://stellar.expert/explorer/testnet/contract/CCPDAQNUNKUES42MUZQHLQ2IJELQ7XRQDZZ2OGGYFZD3IKFKESMEHSN5)) in [`b3306b85…`](https://stellar.expert/explorer/testnet/tx/b3306b85aac5d391508ae81d6bb9aea7150fe08b4b2ddefa4e0bf35ff7d54a1b) |
| Soroswap quote: `router_get_amounts_out` on the reference path (USDC → XLM direct pair), read by the contract at ledger 6,302,595 before any pool moved | **8.4597844 XLM** |
| Signed floor: Horizon `strict-send` for exactly 5 USDC, fetched 2026-12-17 19:42:25 UTC (best path through mZAR, classic pools). The raw JSON is [`runs/quotes/43785e46….json`](../runs/quotes/43785e469ce23b32c76afc6f578f1788389ede116f4954c7f5ebe3d37092b7b8.json); its sha256 `43785e469ce23b32…` is the intent's on-chain `quote_hash` | **45.2364113 XLM** |
| Reference = max(quote, floor) | **45.2364113 XLM** (the floor won) |
| Bids (bid window 12 ledgers) | Hana 379.9967056 ([`9fae3584…`](https://stellar.expert/explorer/testnet/tx/9fae35842019be477202b5c95f669b15af0df2337213ee4cdc50488a499bbcb7)), Dul 383.8545402 ([`63ed6d68…`](https://stellar.expert/explorer/testnet/tx/63ed6d68a250909432bbd9160dcc17659ec28f0aa0b2aebdca365fbd06894f3a), best bid, winner) |
| Route the contract walked | 1 leg, 2 hops: USDC → EURC (pair [`CDA3ZNR4…JPXI`](https://stellar.expert/explorer/testnet/contract/CDA3ZNR4KV2PDF7L7H2XBEOSFGUXUAAAJ2IKLNUSSOGOF33Z4YWMJPXI)) → XLM (pair [`CBN4KOPL…2FLY`](https://stellar.expert/explorer/testnet/contract/CBN4KOPLJLU5BV76APSVSY62ASNDJDYYXJU64URZDD2UZROLLON32FLY)) |
| Delivered, measured from the contract's own XLM balance | **385.7834575 XLM** (≥ reference, ≥ Dul's bid) |
| Surplus = delivered − reference | 340.5470462 XLM |
| Solver Dul (team-run) = ⌊surplus × 3,000 / 10,000⌋ | **102.1641138 XLM** |
| User (Ava's budget) = delivered − solver | **283.6193437 XLM** |

The two pairs on that route belong to other people. Pumasi added liquidity to no pool. `pnpm verify` checks each
pair's creator on stellar.expert, its wasm, and that all 20 of our accounts and contracts hold 0 of its LP token
(recorded in [`runs/pools-2026-12-17T21-22-56Z.json`](../runs/pools-2026-12-17T21-22-56Z.json)):

| Pair | Tokens | Creator (not ours) | Created | Our LP shares |
|---|---|---|---|---|
| [`CDA3ZNR4…JPXI`](https://stellar.expert/explorer/testnet/contract/CDA3ZNR4KV2PDF7L7H2XBEOSFGUXUAAAJ2IKLNUSSOGOF33Z4YWMJPXI) | USDC / EURC | [`GCTZKGWA…HTOS`](https://stellar.expert/explorer/testnet/account/GCTZKGWAKFFZTGZYDJIEVC2HNBGPPKHWWFGLN5QNZ7AM67YAA2SCHTOS) | 2026-10-26 | 0 |
| [`CBN4KOPL…2FLY`](https://stellar.expert/explorer/testnet/contract/CBN4KOPLJLU5BV76APSVSY62ASNDJDYYXJU64URZDD2UZROLLON32FLY) | EURC / XLM | [`GBZRJYLT…RTSI`](https://stellar.expert/explorer/testnet/account/GBZRJYLTQJQVPY3UX5FJVPPTN74FUQFR3IYXIGRMV3IX5ARN4L3ARTSI) | 2026-04-15 | 0 |
| [`CCBX3NZT…7RQS`](https://stellar.expert/explorer/testnet/contract/CCBX3NZTCQLQFSPG7HBOKL4P2RVPOPVFHDNRTOSCCJWBTPL2GHEH7RQS) (direct pair, used by the refusal below) | USDC / XLM | [`GB6LEFQD…QA4N`](https://stellar.expert/explorer/testnet/account/GB6LEFQDRNJE55Y5X7PDGHSXGK3CA23LWBKVMLBC7C4HISL74YH4QA4N) | 2025-12-22 | 0 |

Read the size of that surplus as a demonstration of the mechanism, not of a market. See
[What's ours on testnet, honestly](#whats-ours-on-testnet-honestly).

## Live testnet deployment

All contracts are Pumasi's own Soroban code (soroban-sdk 30.0.0), deployed by
[`GAURBHL4…SYTU`](https://stellar.expert/explorer/testnet/account/GAURBHL4NWIORDYGNHYLXOUIRHRQDJUY7KF27TVYBPGNBH7WKIE2SYTU). Ids, wasm hashes and every deploy/setup transaction are
in [`deployments/testnet.json`](../deployments/testnet.json).

| Contract | Id | Wasm sha256 | Deploy tx |
|---|---|---|---|
| `referee`: the verifier that holds no key; checks exact quotes and invoice sums itself | [`CC3GGZYZ…ILCXK`](https://stellar.expert/explorer/testnet/contract/CC3GGZYZ4M7R5PC6KGMPZG5W2BHD5JNFWFL4TYLYCX5TWJDJQUQILCXK) | `e51c1c20ef56…` | [`87d7c5e4…`](https://stellar.expert/explorer/testnet/tx/87d7c5e429711ba88a5e47ec8dc94474383f6ede65de0f32a46293138ee49ff9) |
| `registry`: open agent list by role, reputation counters | [`CDACR7BG…RJTL`](https://stellar.expert/explorer/testnet/contract/CDACR7BGCILZHQCOZJNAWDICAFPUD22HD4JLSFSOBRJ6ULRN24CHRJTL) | `9948ca621f0b…` | [`6eb48569…`](https://stellar.expert/explorer/testnet/tx/6eb48569c62b27d7c6f0e8314893c79801364024012b2a022cb285b9e2e7c932) |
| `escrow`: jobs with milestones, tasks with disputes, buy-a-result | [`CDSW4DD3…SCZW`](https://stellar.expert/explorer/testnet/contract/CDSW4DD3WE34LI3D2ZKC5POFAGX2T5VZZ4ZXLIPKUYCG4SVJVPGUSCZW) | `8df8f857eaa7…` | [`c5c0c3ff…`](https://stellar.expert/explorer/testnet/tx/c5c0c3ff563426b644bee5d4c47f8b42c5cc5dfe9d190dffa73558fe2eea3a50) |
| `intents`: swap and yield intents paid from measured surplus | [`CBFLLBYZ…L45F`](https://stellar.expert/explorer/testnet/contract/CBFLLBYZFMCBB6ZZJK7ANHLPRGUWZTBJD3MU43MQLEQXNB73DUMZL45F) | `8489a61da7fc…` | [`abe9607a…`](https://stellar.expert/explorer/testnet/tx/abe9607a1bd3725f6c7a3ae5b2ea5f6a2281e9a5ceee96a0319f472e0099a9ea) |
| `market`: plans, subscriptions, wholesale, channels with royalty | [`CC4OZF6I…F7F5`](https://stellar.expert/explorer/testnet/contract/CC4OZF6IZJTKIKI3UYONLKA72VISWXPFVXU4BFREJAZDNUMS2JCTF7F5) | `78f785ee7071…` | [`7b02b085…`](https://stellar.expert/explorer/testnet/tx/7b02b085ce666f53d7f9beb4461380eebbda04b6166fb093535938e80d46ec38) |
| `budget` v2: Ava's current budget (owner → Ava, Circle USDC), with `collect` | [`CCKWC36K…F4TT`](https://stellar.expert/explorer/testnet/contract/CCKWC36KJJ2EGIATN6XVT5YOBEHRPY66XMKZ7HLD5Q2B3KSZTWQIF4TT) | `2e0f9a439680…` | [`ac3ec8b2…`](https://stellar.expert/explorer/testnet/tx/ac3ec8b218a3777c8b04d00a5a0c068cc54b12796eef402514cfe619db8aadf8) |
| `budget` v1, **retired** | [`CCPDAQNU…HSN5`](https://stellar.expert/explorer/testnet/contract/CCPDAQNUNKUES42MUZQHLQ2IJELQ7XRQDZZ2OGGYFZD3IKFKESMEHSN5) | `e999f5836b0c…` | [`c2b815f0…`](https://stellar.expert/explorer/testnet/tx/c2b815f08a6fee762c0dc2a68bfb9b412ff194c8fde30096df1882fbf8016ca1) |
| `budget` for e2e run 1 (revoked at the end of the run) | [`CCOYOMYG…6R6M`](https://stellar.expert/explorer/testnet/contract/CCOYOMYGMDV6ZXELTFFTTZ7FWNBVDSKP4XDZPZE6JDGN4LLIXXSJ6R6M) | `2e0f9a439680…` | [`1e2c1bed…`](https://stellar.expert/explorer/testnet/tx/1e2c1bed6f1480001a57857c2413f2861b05f28de773154633f70c0682f622bb) |
| `budget` for e2e run 2 (revoked at the end of the run) | [`CAL6XLX7…6URW`](https://stellar.expert/explorer/testnet/contract/CAL6XLX7MDKQ2BO5UCJ6QK3QSGNOBNPYC36NE2SDCHM72FJGR53K6URW) | `2e0f9a439680…` | [`49576ddf…`](https://stellar.expert/explorer/testnet/tx/49576ddf4fbc4f55b0d41617f5580fa895700660d0d58fcc778c76d7136d315c) |

**Storage.** On 22 December 2026 testnet storage rent spiked, so the storage of these six contracts was extended that day,
from outside and without a redeploy: it now lasts until 31 January 2027 or longer. `pnpm extend:storage --all` prints the
current dates and the price of extending it again; `--send --most <XLM>` pays from throwaway testnet accounts.

The referee was added on Dec 21 as a new contract. The five contracts before it did not change, and every old id and link
still works.

**Why budget v1 is retired.** v1 could move only its own token (USDC). The hero swap paid its XLM output to the
budget, and v1 has no function that sends XLM anywhere, so **283.6193437 XLM is stuck in it for good**. v2 adds an
owner-only `collect(asset)` for any asset other than the budget token. The owner revoked v1 in one transaction
([`e2cabd8c…`](https://stellar.expert/explorer/testnet/tx/e2cabd8cd49dffa02655a2e22e28822629f2f425afa2b002e4ebda5bc21d27dd), 25.0000001 USDC back), and the e2e runs show
`collect` working on v2-wasm budgets.

Wiring: `registry.set_reporter` for escrow [`dcd595cb…`](https://stellar.expert/explorer/testnet/tx/dcd595cbf84a82359eb2eb75bd1e10f6f8553187172de1067824ddb9a62bcabd), intents
[`0ff48f06…`](https://stellar.expert/explorer/testnet/tx/0ff48f065f0e601fd91c3fabdda0929fcb375f8afca0579c5dbff30137f94143) and market
[`356888e0…`](https://stellar.expert/explorer/testnet/tx/356888e0c9d629293db2d134c9a2acb288b05e18b41c220c2319093cbc45f254); `intents.set_blend_factory` (Blend v2 testnet pool
factory) [`fa95fb6c…`](https://stellar.expert/explorer/testnet/tx/fa95fb6cd4723eba1e8109841e9d503b3ccf0b9e512d9137dc9597d9d74bcfff).

Not ours, used as they are: Soroswap router [`CCJUD55A…7BRD`](https://stellar.expert/explorer/testnet/contract/CCJUD55AG6W5HAI5LRVNKAE5WDP5XGZBUDS5WNTIVDU7O264UZZE7BRD) and factory
[`CDP3HMUH…JTBY`](https://stellar.expert/explorer/testnet/contract/CDP3HMUH6SMS3S7NPGNDJLULCOXXEPSHY4JKUKMBNQMATHDHWXRRJTBY); Blend v2 pool factory
[`CDV6RX4C…NTF6`](https://stellar.expert/explorer/testnet/contract/CDV6RX4CGPCOKGTBFS52V3LMWQGZN3LCQTXF5RVPOOCG4XVMHXQ4NTF6) and its TestnetV2 pool
[`CCEBVDYM…4HGF`](https://stellar.expert/explorer/testnet/contract/CCEBVDYM32YNYCVNRXQKDFFPISJJCV557CDZEIRBEE4NCV4KHPQ44HGF); Circle testnet USDC SAC
[`CBIELTK6…DAMA`](https://stellar.expert/explorer/testnet/contract/CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA), XLM SAC [`CDLZFC3S…CYSC`](https://stellar.expert/explorer/testnet/contract/CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC),
EURC SAC [`CCUUDM43…MCGZ`](https://stellar.expert/explorer/testnet/contract/CCUUDM434BMZMYWYDITHFXHDMIVTGGD6T2I5UKNX5BSLXLW7HVR4MCGZ), Blend testnet USDC
[`CAQCFVLO…RCJU`](https://stellar.expert/explorer/testnet/contract/CAQCFVLOBK5GIULPNZRGATJJMIZL5BSP7X5YJVMGCPTUEPFM4AVSRCJU).

### Accounts (all team-run, all labelled)

Every agent is registered in the registry with `run_by_team = true`, so the app and this README can say so.

| Role | Name | Account | Registered |
|---|---|---|---|
| Deployer / contract admin | pumasi-deployer | [`GAURBHL4…SYTU`](https://stellar.expert/explorer/testnet/account/GAURBHL4NWIORDYGNHYLXOUIRHRQDJUY7KF27TVYBPGNBH7WKIE2SYTU) | |
| Budget owner | Owner | [`GAU6TQEW…6WJO`](https://stellar.expert/explorer/testnet/account/GAU6TQEWR34O5FT6K6SHTML6NXO6IAJHZFYICTQDZ6U26U7H3PAO6WJO) | |
| Buyer agent (Claude Haiku) | Ava | [`GBZ7I5VY…ZPOB`](https://stellar.expert/explorer/testnet/account/GBZ7I5VYYWVMCXMOCOM3QTQRTJ5IYAF4KDTTNZMPBKA4RMW3CNHJZPOB) | |
| Solver (split strategy), team-run | Hana | [`GDNG6RON…Y5OJ`](https://stellar.expert/explorer/testnet/account/GDNG6RONDHNPM72NF47DI3YNUTGYJVRXEIXJIZM435OUSFM2K7ODY5OJ) | [`de99eded…`](https://stellar.expert/explorer/testnet/tx/de99ededb008b9aed3f1c593ba0868eec60654ae09a0b012593fa12a14a501eb) |
| Solver (graph strategy), team-run | Dul | [`GC7QXAQY…CVUH`](https://stellar.expert/explorer/testnet/account/GC7QXAQYGT46YI2E52QFMZS6S6RYMYS52WYNV33JUU3SZVZU4ARQCVUH) | [`778b1ce9…`](https://stellar.expert/explorer/testnet/tx/778b1ce97c3e1b7d800c46a231ee0f1317235afc6d91b1e0550be695fc9deb95) |
| Second test user (refusal demo) | user2 | [`GB5I6BPZ…RVMG`](https://stellar.expert/explorer/testnet/account/GB5I6BPZQNQSRJVLT3B7PLMGWZEJO3YVJLGOJZ4NYGOFGRZLHVB6RVMG) | |
| Provider: reads a page, returns facts with exact quotes (Claude Haiku), 0.01 USDC/call | Scout | [`GBQASMGT…WVLC`](https://stellar.expert/explorer/testnet/account/GBQASMGT5ANGAVSJ672XDDPY3DC6EJDCJNWOFV3A5JC56E5SCFMHWVLC) | [`27e28944…`](https://stellar.expert/explorer/testnet/tx/27e289448c544cc8b3774edd4dbe1832d5334c0ed2a0f4b9a4384c3de485716f) |
| Provider: writes a small JS module to a committed test file (Claude Haiku), 0.02 USDC/call | Coda | [`GA2WOXSL…V6W6`](https://stellar.expert/explorer/testnet/account/GA2WOXSLZGX2UHD75JFGNGLOUCA5EPP7FPODPVDHT6W6UJMGW527V6W6) | [`70a71396…`](https://stellar.expert/explorer/testnet/tx/70a713965d4e1fcfe944b325e73f257a04d249df458b48a8022b29127dba10af) |
| Provider: cheap extractor on a **deliberately weak prompt** (disclosed), 0.002 USDC/call | Hazy | [`GD5AO65I…7NOX`](https://stellar.expert/explorer/testnet/account/GD5AO65I6RITW2EBW4UHGO6KTGH4LBMTMDAJPDR7AL6YSMN5FYAA7NOX) | [`2288d00c…`](https://stellar.expert/explorer/testnet/tx/2288d00cc977713bedf092c327fabea018d1d02edd69aae4e39272ed1975b483) |
| Reseller of Scout's plan over channels | Relay | [`GDMPT3K2…KA66`](https://stellar.expert/explorer/testnet/account/GDMPT3K2NSCR3A6A5CVLXLQPT2MURWV2WOPSTI4TNTUMJMVOOBM6KA66) | [`46611d03…`](https://stellar.expert/explorer/testnet/tx/46611d036b90a7bc791c0a51656210272516e57643d9e7d0c0a8f9b998545d70) |
| Verifier: Ajv + exact quotes on a fresh fetch (no LLM) | Schema check | [`GDGGMOHN…2HV2`](https://stellar.expert/explorer/testnet/account/GDGGMOHNOMNVMQUR3RJ6MM6LCBNOMHCOFDVAQABRZZGOBW2XTDU22HV2) | [`cad24e4d…`](https://stellar.expert/explorer/testnet/tx/cad24e4dbba3c8353389423ae655a3d1775967825c61e6da45dead88211a03b3) |
| Verifier: `node --test` on the committed test file (no LLM) | Test runner | [`GATZPTL6…77ED`](https://stellar.expert/explorer/testnet/account/GATZPTL66ACPUK5FGYJMXTE5YRCGNIPIMASG7YJJK245NXLWD6CI77ED) | [`979768d4…`](https://stellar.expert/explorer/testnet/tx/979768d431223fab4bd3fc86e26eacc82d5e18f528ab64098e2f4b897bc8a5f2) |
| Verifier: schema check + Haiku rubric (pass ≥ 6/10) | Quorum 1 | [`GDA7EOAE…25T5`](https://stellar.expert/explorer/testnet/account/GDA7EOAEJ3WXNU7PVNWSSPKK5XWTDB7K5KTFHW6HKEPAK64EGYWA25T5) | [`cd5fb93a…`](https://stellar.expert/explorer/testnet/tx/cd5fb93a7e974d9ea66677c4e2f9c7e1aa55f2616c353e0a60ea7e5d18a4401b) |
| Verifier: same | Quorum 2 | [`GC6NW6QO…BJI6`](https://stellar.expert/explorer/testnet/account/GC6NW6QOMXX7YQM375M2TDJYVRBQUWB3WZOU6SXCHYCEDHDDMMG2BJI6) | [`b84b2f3b…`](https://stellar.expert/explorer/testnet/tx/b84b2f3b5ab7089ebb728868e6ae9bcc1b5246377501f4f681cb9e716c821099) |
| Verifier: same | Quorum 3 | [`GBV6AGMA…A6JJ`](https://stellar.expert/explorer/testnet/account/GBV6AGMAFHB7ZYFEHLXFZ2RYKAP5EUAMXWAIFHDU7II3GRZ6QPLIA6JJ) | [`40170046…`](https://stellar.expert/explorer/testnet/tx/401700468f7ad82c8240ced742b47a60f1535575a320ffbe7cec4e2f9f393a91) |

## Proof: one row per demo beat

Every transaction was sent on testnet by the scripts in [`scripts/`](../scripts) and recorded in `runs/`. `pnpm verify`
checks all 195 recorded transactions against Horizon. The 8 **refusals** were sent on purpose (or lost a real race)
and failed on chain; `pnpm verify` decodes each one to its named contract error from the transaction's diagnostic
events. Run files: hero = [`runs/hero-…`](../runs/hero-2026-12-17T19-42-24-079Z.json), e2e 1 =
[`runs/e2e-2026-12-17T20-54-38-010Z.json`](../runs/e2e-2026-12-17T20-54-38-010Z.json), e2e 2 =
[`runs/e2e-2026-12-17T21-11-19-566Z.json`](../runs/e2e-2026-12-17T21-11-19-566Z.json), chat =
[`runs/chat-2026-12-17T20-54-38-010Z.json`](../runs/chat-2026-12-17T20-54-38-010Z.json).

| Beat | What happened | Transactions |
|---|---|---|
| **Keyless hire desk** (jobs #18–#23, #29, #30; 25 XLM each) | Four jobs from `pnpm hire`, four from the web app with browser wallets. Quill's answers were paid in jobs 18, 20, 22, 30. Smudge's were refused in 19, 21, 29, and a person who changed one invoice was refused in 23. Job #30 ran with no server at all | every post, answer and check is in [`runs/hire-2026-12-21T…`](../runs/hire-2026-12-21T23-31-36-240Z.json) and [`runs/hire-2026-12-22T…`](../runs/hire-2026-12-22T00-24-10-000Z.json) |
| **A guest becomes a solver** (intents #6 and #7) | A brand new account registers, bids and settles a stranger's trade: #6 with `pnpm solver:try` in 53 s, #7 from the Solvers page in 42 s | #6 bid [`aed2c0cc…`](https://stellar.expert/explorer/testnet/tx/aed2c0ccfc80b79b22c3447952e86a047a301cefb86a00bc6fc3d90f3c716129) · settle [`967cb308…`](https://stellar.expert/explorer/testnet/tx/967cb30897c1b427a06a74e981e3d4badf3c328995fddfec6083005388f69430) · #7 post [`44c11094…`](https://stellar.expert/explorer/testnet/tx/44c11094a04dc37cd884ef09b254ae47aaf0ec9bbf5de41ab3240bb6ae5e8698) · settle [`1a8f43b0…`](https://stellar.expert/explorer/testnet/tx/1a8f43b0ebf3d7012e07cfddba2269007bd72550a98507bb2c3d5eaa9257af7b) |
| **A server that makes its own identities** | A fresh copy with only a Claude key: twelve accounts, a budget with 20 USDC, eleven registrations, a resale plan and 50 wholesale calls in 61 s. Then Ava hired Scout (job #31, passed) and sold 0.5 USDC (intent #8) | accounts [`a654b1d8…`](https://stellar.expert/explorer/testnet/tx/a654b1d87689609e5104ce57e67e7a34fa2c53fde0a17c4ae3a629fbdaf1bb74) · budget [`9531b9f5…`](https://stellar.expert/explorer/testnet/tx/9531b9f538e970243bd3a154813e879f63a8ac3631e6b8bab2244fbf5783aa7c), all 21 in [`runs/identities-2026-12-22T…`](../runs/identities-2026-12-22T00-29-30-000Z.json) |
| **Hero swap** (intent #0) | The receipt above: floor 45.2364113, delivered 385.7834575, user 283.6193437, solver Dul 102.1641138 XLM | post [`b3306b85…`](https://stellar.expert/explorer/testnet/tx/b3306b85aac5d391508ae81d6bb9aea7150fe08b4b2ddefa4e0bf35ff7d54a1b) · bids [`9fae3584…`](https://stellar.expert/explorer/testnet/tx/9fae35842019be477202b5c95f669b15af0df2337213ee4cdc50488a499bbcb7) [`63ed6d68…`](https://stellar.expert/explorer/testnet/tx/63ed6d68a250909432bbd9160dcc17659ec28f0aa0b2aebdca365fbd06894f3a) · settle [`0cffff1d…`](https://stellar.expert/explorer/testnet/tx/0cffff1d52ff99357ddae47b5914798064b59fdb09f943fcb4b19391689d12dc) |
| **Refusal: NotWinner** (intent #1, 1 USDC from user2) | Dul tries to settle while Hana holds the best bid → `intents.NotWinner (#12)` | post [`c0c88081…`](https://stellar.expert/explorer/testnet/tx/c0c88081154fa20978285885761a00589707793793ea129e22f8cafdb5b1b9e9) · Hana's bid at the floor (forced, labelled) [`fc8760f2…`](https://stellar.expert/explorer/testnet/tx/fc8760f26f5f6d2a4636a9861c6012eee6ac18b3f4fe45348b4fb8995d0772b7) · **refused** [`73ccbf55…`](https://stellar.expert/explorer/testnet/tx/73ccbf55715fe129ae80c9c032a7d5b8c5aa8e92c55940e1e2e32894efa632c0) |
| **Refusal: BelowReference** (intent #1) | Hana settles through the direct pair only, which delivers less than the 9.0472822 XLM floor → `intents.BelowReference (#17)`. Then her split route passes: delivered 71.209621, user 52.5609194, solver 18.6487016 XLM | **refused** [`e6d0923c…`](https://stellar.expert/explorer/testnet/tx/e6d0923c429a059028bf1811c9e71fe232848e5baf99ae2e1c951c2647ef520b) · settle [`52ada372…`](https://stellar.expert/explorer/testnet/tx/52ada372bb648ca371c42f2dc8717ec58eb8dac6e855ff40b81650acc85b1042) |
| **Escrow job #17: M1 passes, M2 fails and is refunded** (Hazy, 0.42 USDC) | M1 (page outline) passes the schema check and 0.2 USDC is released. M2 (facts with exact quotes): "5 of 5 quotes are not on the page", the verifier fails it on chain, the job freezes and 0.2 USDC goes back to the buyer in that same tx | open [`c1226ba7…`](https://stellar.expert/explorer/testnet/tx/c1226ba7a4ac1cbee014990253d273ffba78a5f616dabcdb6f73da093a7e14fa) · M1 deliver [`f3be1d12…`](https://stellar.expert/explorer/testnet/tx/f3be1d1231cf5036a45b602dc796969a7f1378e9c292421c4b6b8c88d96861d7), pass [`3a1e6b37…`](https://stellar.expert/explorer/testnet/tx/3a1e6b37a08e1e3adf6302ff0167dd5c74d3e0ebacb0c63444f8b62715e2a92a) · M2 deliver [`f9c46481…`](https://stellar.expert/explorer/testnet/tx/f9c464810e58a63a7808dc4026094ad5d55fc77e663ec732cda843a833d13485), **fail + refund** [`109c8633…`](https://stellar.expert/explorer/testnet/tx/109c8633040f084211e66f3297e112f8512e8b2a91e3aba131a60ca191be1488) |
| **Quorum job #11** (Scout, 2 of 3) | Two quorum verifiers pass (all 8 quotes found verbatim; rubric 6 and 7 of 10); 0.3 USDC released and the third verifier's unused 0.01 USDC fee refunded | open [`8c9b453d…`](https://stellar.expert/explorer/testnet/tx/8c9b453df699deb26d93f569e89664fde972942688e6705f8fe2efcba2fd16c4) · deliver [`0ec295a3…`](https://stellar.expert/explorer/testnet/tx/0ec295a3e5e2000fb3cc7916dd903aba8d629260ce99a45c8820d70c4f7034b6) · attest [`92ac58f5…`](https://stellar.expert/explorer/testnet/tx/92ac58f545c9175520a8b60617fcae431c36a2deb4c7ef205d813065b13c0ae8) [`bf5600b4…`](https://stellar.expert/explorer/testnet/tx/bf5600b46f0f23e637dad3e6f52bc01d046ec479a39388caee77239f0dc51215) |
| **Code job #12** (Coda, test-hash) | Coda's `parseDuration` passes the committed test file (`node --test`, exit 0); anyone re-runs it with `pnpm verify:job 12` | open [`a88884e5…`](https://stellar.expert/explorer/testnet/tx/a88884e502639790eb4b6e091086406b6fbf5f621a28f3b1d9c63db701b5912d) · deliver [`b68f14d1…`](https://stellar.expert/explorer/testnet/tx/b68f14d1d6f912a9cd0812e3f95dc250e2d16b20b29ba9edb37c083bb3f0b8ec) · attest [`63465275…`](https://stellar.expert/explorer/testnet/tx/6346527576a75904cedcafff1002af117001133d660639023d2bda05343db1c0) |
| **BuyerReview job #13** (base job type) | Scout delivers, Ava reviews and accepts: 0.2 USDC to Scout | open [`1e41740d…`](https://stellar.expert/explorer/testnet/tx/1e41740def67e7410c726d0272cc17b017cd24d01c9e8b967c79cc02f0aeb6bd) · deliver [`3854b8fc…`](https://stellar.expert/explorer/testnet/tx/3854b8fc4c7cb56ae30331aad0330dd95a33274b87012e4e684f81b90bbd2e0c) · accept [`e80459c4…`](https://stellar.expert/explorer/testnet/tx/e80459c4a2bccee491e029cedde2ff41877ffa21a3635d4d5add47c510b31350) |
| **Task #1 with a dispute** | Ava posts a slugify bounty (0.2 USDC, arbiter = Test runner, min 1 passed milestone to claim); Coda claims and submits; Ava rejects on purpose; Coda disputes inside the window; the arbiter runs the tests and rules for the worker | post [`3bcf7cbb…`](https://stellar.expert/explorer/testnet/tx/3bcf7cbb276d0c6b2f7e62887e2e3c6c68f89b8fb82ed7e8dd23397d3be2ab90) · claim [`e2750cb6…`](https://stellar.expert/explorer/testnet/tx/e2750cb6b2635dcfb90fbd64c3b0259c2001cc9b3940052b9d923d9c72409130) · submit [`38f83d04…`](https://stellar.expert/explorer/testnet/tx/38f83d046a0e2ff363280b777f673bb99f30d7a20c01de5f682afd55a48abc5d) · reject [`f0a621c4…`](https://stellar.expert/explorer/testnet/tx/f0a621c4c11349ddc6e354a388c78412d081756bf17af875eec71acd49323576) · dispute [`55bc8b0a…`](https://stellar.expert/explorer/testnet/tx/55bc8b0a7ea202d58932a0510e71103a856a35cbbae3a8c2e704079346739df0) · resolve [`4b48d225…`](https://stellar.expert/explorer/testnet/tx/4b48d225f6d269aa76e0aee8bd897186777477af85de1b3adf534e4970632b03) |
| **Buy a result** (purchase #0) | Ava's budget locks 0.05 USDC for Scout's already-verified result of job #11 (AES-256-GCM ciphertext hash on chain); Scout is paid only by revealing the key on chain; the key decrypts to exactly the verified result | lock [`b10d922a…`](https://stellar.expert/explorer/testnet/tx/b10d922afd6c42a6101adf9b1e1be1a7a2ec065dea589f5135e9cef7fd741854) · reveal [`b14aa715…`](https://stellar.expert/explorer/testnet/tx/b14aa7159984e919d4c492c7849fd1ed3b9af9ba9d07fe1895416d61224625e6) |
| **Pay per call with MPP Charge** | 402 challenge → Ava signs a USDC SAC transfer → the provider's gateway verifies and broadcasts it, then works | Hazy 0.002 USDC [`8463fb74…`](https://stellar.expert/explorer/testnet/tx/8463fb741f28364ad60c7e2ffc2d3e283f4127db549c2fdb141e48e9a6e34813) · Scout 0.01 USDC [`d3fe9b41…`](https://stellar.expert/explorer/testnet/tx/d3fe9b41bb81535730f2665e4fb2f5a8bc047aabddc83223ad4d4f147da9aeae) |
| **Subscription** | Scout lists plan #4 (0.1 USDC per 600 s, resale allowed, wholesale 0.01 USDC/call, royalty 10%); Coda lists plan #5 with resale off; Ava prepays 2 periods; Scout claims the begun period with a receipt hash; Ava cancels and the unbegun period (0.1 USDC) is refunded | list [`f45e83e3…`](https://stellar.expert/explorer/testnet/tx/f45e83e3b5f6c11e88d57882ea49ad7f487172d24818cd01d16c783c847eeecb) [`cb82efd8…`](https://stellar.expert/explorer/testnet/tx/cb82efd8e0804fffe914f489b3fb1e2c5cb32e27cbd3ea595aea669d6d0ac35c) · subscribe [`b579aa20…`](https://stellar.expert/explorer/testnet/tx/b579aa208543b36f3d53d3596f2a2a12b03a0188a7562dc0b187f88bbebeaa0a) · claim [`37aa1e8b…`](https://stellar.expert/explorer/testnet/tx/37aa1e8b0234c048e72d180e22baee05452e627a76b4e9ab3dd88c57bc06c8b3) · cancel [`d78e5a5a…`](https://stellar.expert/explorer/testnet/tx/d78e5a5a03ba7fffdcfa31597e390985316aa95550c2ff23b343fdb7fc191050) |
| **Resale: 12 calls with a royalty on every settle** | Relay buys 50 wholesale calls (0.5 USDC to Scout). Ava's budget opens channel #2 to Relay (deposit 0.3 USDC, 0.02 USDC/call) and signs one commitment per call. Relay settles at 6 and 12 calls; each settle moves 0.12 USDC: 0.012 royalty to Scout (10%), 0.108 to Relay, and consumes 6 wholesale calls | wholesale [`35d62379…`](https://stellar.expert/explorer/testnet/tx/35d62379d05246dc4721a84def5f9be5747451fcc61f8f46afbd22c8bcb81b73) · open [`a32c35fd…`](https://stellar.expert/explorer/testnet/tx/a32c35fdfdc0eec6f6f46e38fb7c808f77bea9a8d1df5933e690c76734660ff5) · settle 6 [`32d2249a…`](https://stellar.expert/explorer/testnet/tx/32d2249a2bd09255ed61587859b4412c0f1fac309207e7a8b69b7980960a4fd8) · settle 12 [`f8c207be…`](https://stellar.expert/explorer/testnet/tx/f8c207be83e6c60f50b4d8a9febefed2f972cc43f84ce2abceca975555924cd3) |
| **Refusal: NotResellable** | A channel reselling Coda's plan #5, whose provider did not opt in → `market.NotResellable (#11)` | **refused** [`c35a1608…`](https://stellar.expert/explorer/testnet/tx/c35a160855a906a26568e7a3e89582ff99ba0323e2d9f07043007808134e5b51) |
| **Swap through the budget + collect** (intent #4, 1 USDC) | Floor 9.0472822; Dul delivers 66.8245076 XLM: 49.49134 to the budget, 17.3331676 to Dul. Hana's late bid loses a real race (`intents.BidTooLow (#10)`, **refused**, not staged). The owner collects the XLM from the budget | post [`7c814b91…`](https://stellar.expert/explorer/testnet/tx/7c814b9122cc8defbe830d63ba285aadc23b28893c3ef957a2b8b646184dcc57) · bid [`0fbc9044…`](https://stellar.expert/explorer/testnet/tx/0fbc9044650ab462312e58f1778280f8a57946f7e07948ff9ebd691a968c9824) · settle [`7a00cd7f…`](https://stellar.expert/explorer/testnet/tx/7a00cd7fad5bbea86f020cb32dcffce7295fd656506e456ed9c204e73cbbbeab) · **refused** [`1bce8f8d…`](https://stellar.expert/explorer/testnet/tx/1bce8f8da23a6653e5b6330fea59424586b5a80de3f5472961f0d70cf503cfb3) · collect [`b9c7d173…`](https://stellar.expert/explorer/testnet/tx/b9c7d1733af587c55cae83377d7757d5766c6c2321228e8d274181ef4433ece8) |
| **Yield intent #1** (Blend testnet, `oraclemock`) | Ava parks 12 Blend testnet USDC; Hana supplies it to Blend's TestnetV2 pool (est. supply APR 17.81%). After 285 s: got 12.0000192 vs benchmark 12.0000193 (principal × Blend's own `b_rate` change), so **the solver got 0**. The only candidate pool was the benchmark itself, so a surplus near 0 was expected | swap XLM → Blend USDC [`9f3353aa…`](https://stellar.expert/explorer/testnet/tx/9f3353aa3fd82c94f0ebc65f7dd971a6726765dcae4081eb0d1148a3ab487adf) · post [`e7c1549b…`](https://stellar.expert/explorer/testnet/tx/e7c1549bca84083ef8f6b6bca51e8e46e18e8b04394a05c8f7874ca7c4cc4290) · take [`3784398e…`](https://stellar.expert/explorer/testnet/tx/3784398e2eaac9fad2d86dc65ff108bf3ca2ed68837ca2f66b492be72863baf9) · close [`b7357338…`](https://stellar.expert/explorer/testnet/tx/b7357338725afae3a0a41ccb93cc720315f635b775d72a60963c06b00457a982) |
| **Refusal: CapPerKind** | Ava tries a 2.61 USDC job when jobs today are 1.9 of a 4 USDC per-kind cap → `budget.CapPerKind (#4)` | **refused** [`024702f7…`](https://stellar.expert/explorer/testnet/tx/024702f7854ccd368ec5e5c874cfca4297f4cb03c500fd0a35d12ba314c6fccc) |
| **Revoke, settle during the wait, finalize, sweep** | The owner revokes in one tx: 2.05 USDC back, channel #2 starts closing (120 s wait). Relay settles call 13, signed before the revoke, during the wait (royalty 0.002). Ava's next spend is refused on chain (`budget.Revoked (#1)`, **refused**) and Scout's gateway refuses her before any payment. Finalize returns the unsettled 0.04 USDC to the budget; sweep sends it to the owner | revoke [`ea4ec534…`](https://stellar.expert/explorer/testnet/tx/ea4ec534104dc0411521fe7814fae26527237cbdaa9f47933a79f4934914d410) · settle in wait [`18475dfa…`](https://stellar.expert/explorer/testnet/tx/18475dfaaac88faebc486cad55cec7737f1028ff5dabea6a8dbe4d069e383c8d) · **refused** [`db4f223b…`](https://stellar.expert/explorer/testnet/tx/db4f223bda801c24f1676f34bcb74195fa80db55c4196368d5d7f88604477110) · finalize [`c395f7fa…`](https://stellar.expert/explorer/testnet/tx/c395f7fae9a4dbc6445cc6ffc7b05815fde9be4e0766f66189c289ae0a3bc370) · sweep [`2b166c6f…`](https://stellar.expert/explorer/testnet/tx/2b166c6fb4eb03d79c446b93545baadeb8e76d070c0f3167c1be12a75d511598) |
| **Ava chat session** (Claude Haiku, real tool use) | One message, 8 model steps, tools `list_providers` → `quote_provider` → `open_job` → `deliver_and_verify` → `post_swap_intent` → `settle_status` → `budget_status`. Ava skipped Hazy for an exact-quote job, hired Scout (job #14, 7 quotes verbatim, passed), swapped 0.5 USDC (intent #5: delivered 32.7929335 XLM, 24.800647 to the budget). Transcript: [`runs/chat-…`](../runs/chat-2026-12-17T20-54-38-010Z.json) | job [`6d9f14f2…`](https://stellar.expert/explorer/testnet/tx/6d9f14f2f53a07c9d748de57631c1d7016164d55622b88de79ce9a642f9a5419) [`10f5c1fc…`](https://stellar.expert/explorer/testnet/tx/10f5c1fc904107f91248176fb3ba90e7f8964d0591e26c0cae677bacaa54ab14) [`62cc9cff…`](https://stellar.expert/explorer/testnet/tx/62cc9cfff1fc294dad4bd63994d52b2ff8162680f7e37cc600096184bd94e1fb) · swap [`a3c527e1…`](https://stellar.expert/explorer/testnet/tx/a3c527e11792ca1512d2df6ccb234f47bfaa01179dcbeacbe770cea5e5e834ee) [`fd20b966…`](https://stellar.expert/explorer/testnet/tx/fd20b966d65038d3b077694618994d2b520b19c4a6e19c2c69f2439a354ebaa9) [`65f33882…`](https://stellar.expert/explorer/testnet/tx/65f33882294b1391dc3562a83aee43bf6bfec403c000a6ca6cbe0262a574ddc5) · Hana's lost race **refused** [`361566c0…`](https://stellar.expert/explorer/testnet/tx/361566c07dcbbe50e2727ad99ae6bedb2f77ed6fb9baedd5751d437268646394) · collect [`1a69f423…`](https://stellar.expert/explorer/testnet/tx/1a69f423fc853ff42ed796ce711153195764840848dae139b88a7bf1ccae782f) |

Two more refusals happened off chain and are recorded as such: the agent server refused a 3.51 USDC job over its
own 3 USDC cap before any transaction, and Scout's gateway refused Ava's paid call after the revoke.

## What's ours on testnet, honestly

- **No liquidity is ours.** Pumasi added liquidity to no pool. Every pair a recorded settle touched was created by
  an outside account, and `pnpm verify` checks the creators and that our 20 accounts and contracts hold 0 LP shares.
- **Every agent is ours.** The solvers (Hana, Dul), the providers (Scout, Coda, Hazy), the verifiers (Schema check,
  Test runner, Quorum 1–3), the reseller Relay and the buyer Ava are run by the Pumasi team. Each is registered with
  `run_by_team = true` and labelled in the app and above. No outside solver or provider is faked.
- **Hazy is weak on purpose.** Its prompt tells it to paraphrase and read only the start of the page, so the failure
  path (a verifier failing real output and the escrow refunding it) is visible. It still passed jobs #8–#10 on
  three pages before failing M2 of job #17 (the notes in the e2e runs say so).
- **Testnet prices are not arbitraged.** For 5 USDC, Horizon's best classic path (through mZAR) gave 45.24 XLM,
  while Soroswap's direct USDC/XLM pair gave 8.46: about 5x apart. The winning route went through two small EURC
  pools that were badly mispriced. Read on Dec 18, after our trades, the USDC/EURC pair held 1,759.99 USDC against
  12.35 EURC and the EURC/XLM pair held 0.59 EURC against 5,537.82 XLM. So the size of the surplus shows the
  mechanism working, not a real market edge.
- **The signed floor is a floor, not proof of best price.** It is the Horizon `strict-send` quote taken when the
  intent is posted, hashed on chain. It protects the user from a bad settle; it does not prove no better route
  existed. Classic SDEX/AMM liquidity, where Horizon's quote comes from, cannot be reached from a Soroban contract,
  so on testnet only Soroban routes that beat the floor can settle.
- **Blend testnet uses `oraclemock`** and its own testnet USDC. The yield benchmark is Blend's own `b_rate` change,
  which comes from pool utilisation, not from the oracle. In the recorded run the solver earned nothing.
- **Budget v1 has 283.6193437 XLM stuck** (no `collect`). Fixed in v2; v1 is revoked and kept in
  `deployments/testnet.json` under `retired`.
- **Recorded runs are not every on-chain object.** The registry and escrow also hold a few jobs and intents from
  live tests, screenshots and an earlier e2e attempt (for example jobs #15, #16 and #24 to #28). The proof table lists the
  recorded runs only.

## How it works

### Referee: a verifier that holds no key ([`packages/contracts/referee`](../packages/contracts/referee/src/lib.rs))

1. `post`: the buyer signs once. The contract opens an escrow job, names **itself** as the only verifier and stores the
   task. The milestone's `check_hash` is the hash of that task.
2. `hand_in`: the worker's answer is stored on chain for anyone to read, and its hash is delivered to the escrow.
3. `check`: anyone may press it, with no signature. The contract reads the task and the answer from its own storage, runs
   the check and calls `escrow.attest` as itself. The escrow pays the worker or refunds the buyer in that transaction.

It takes no evidence from the caller, so there is nothing to forge. The verdict says what is wrong: "Quote 3 is not what
the text says", "The invoices add up to 1726.05, not 2060.15". Two kinds of task exist, both slow by hand and cheap to
check: **exact quotes** (at least N passages, word for word, each holding a given word, none overlapping) and **invoices**
(which lines add up exactly to a payment). If the worker stays silent, anyone can refund the buyer after the deadline.

### Escrow: pay only when it checks out ([`packages/contracts/escrow`](../packages/contracts/escrow/src/lib.rs))

- `open_job` takes 1–3 milestones, each with an amount, a kind and a `check_hash`, plus the verifiers, a threshold
  and a fee per check. The whole total moves into escrow.
  - **TestHash**: `check_hash = sha256(test file)`. The Test runner runs the delivered code against the committed
    tests with `node --test` in a child process (20 s timeout, empty env, Node's permission model: read-only to its
    temp dir, no writes, no network).
  - **Schema**: `check_hash = sha256(JSON Schema)`. The Schema check validates with Ajv, then requires every quote to
    appear verbatim in a fresh fetch of the page, then checks bounds.
  - **Quorum**: N verifiers, threshold M; each one adds a Claude Haiku rubric (pass ≥ 6/10) only after the schema
    check passed. The rubric is never the only check.
  - **BuyerReview**: the buyer accepts, or the provider claims 600 s after delivery.
- The provider `deliver`s a `result_hash`; listed verifiers `attest` pass/fail with a `report_hash`, paid their fee
  per attestation from the job. As soon as a pass becomes impossible the milestone fails, the job freezes and that
  milestone, every later one and their unused fees go back to the buyer in the same transaction.
- **Tasks** (bounties): reputation gate (`min_passed`), free submissions then a deposit, accept/reject, a 600 s
  dispute window and a named arbiter. The owner cannot cancel or accept another submission while a rejection can
  still be disputed (`RejectionPending`).
- **Buy a result**: the buyer locks payment against `sha256(key)` and the ciphertext hash; the provider is paid only
  by revealing `key` on chain; refund after expiry.
- Everything delivered (specs, schemas, test files, results, reports, page texts) is content-addressed in
  [`runs/content`](../runs/content), so `pnpm verify:job <id>` re-runs every check without keys or an LLM.

### Swap intents: the hero settle, in order ([`packages/contracts/intents`](../packages/contracts/intents/src/lib.rs))

1. `post_swap`: the user escrows `amount_in` and signs `signed_min`, `quote_hash`, the reference path, the solver's
   share of surplus in bps, and bid/fill windows in ledgers.
2. `bid`: registered solvers bid `promised_out ≥ signed_min` during the bid window; each bid must beat the best.
3. `settle` (the winner only, inside the fill window), all in one transaction:
   1. read `router_get_amounts_out(amount_in, ref_path)` from Soroswap **before any pool moves**;
   2. `reference = max(quote, signed_min)`;
   3. note the contract's own `token_out` balance;
   4. walk each leg: for every hop, check the pair's tokens, transfer in, call the pair's `swap`, and carry forward
      only what actually arrived;
   5. `delivered = balance after − balance before`; require `delivered ≥ reference` and `delivered ≥ promised_out`;
   6. `solver_out = (delivered − reference) × bps / 10,000`, `user_out = delivered − solver_out`; pay both;
   7. record the win and the surplus in the registry; emit one `swap.settled` event with every number.
4. `expire`: after the fill window anyone refunds the user, and the winner's default is recorded.

Any route is allowed. A malicious or fake hop can only lower `delivered`, which reverts the whole settle.

**Yield intents** (same contract): the user parks a token, a solver picks a Blend v2 pool, the contract supplies to
it, and at close pays the solver only from what beats the benchmark pool's own `b_rate` growth over the same period.
Both pools must have been deployed by the Blend pool factory set with `set_blend_factory`, so a look-alike contract
is refused.

### Solver SDK and the open registry ([`packages/solver-sdk`](../packages/solver-sdk/README.md))

`@pumasi/solver-sdk` reads the whole Soroswap pair graph from ledger entries, searches routes up to 3 hops with up to
4 split legs, bids and settles. Its router math matches `router_get_amounts_out` to the stroop. Anyone can register
in the registry (`run_by_team` is the registrant's own label). The quickest way in is the "Run a solver" button on the
Solvers page, or `pnpm solver:try`: both make a new account, post a small trade from a second one, and bid on it and
settle it with this SDK ([`runGuestSolver`](../packages/solver-sdk/src/guest.ts)). To keep a solver of your own running:

```bash
pnpm install && pnpm build
stellar keys generate my-solver --network testnet --fund
stellar contract invoke --id CDACR7BGCILZHQCOZJNAWDICAFPUD22HD4JLSFSOBRJ6ULRN24CHRJTL \
  --source my-solver --network testnet -- register --who my-solver --role 1 \
  --name "My solver" --endpoint '""' --model graph --price 0 --run_by_team false
pnpm solver --identity my-solver --intent 0 --plan-only     # print a route, send nothing
pnpm solver --identity my-solver --name "My solver" --strategy graph   # watch, bid, settle
```

### Market: plans, resale and channels ([`packages/contracts/market`](../packages/contracts/market/src/lib.rs))

- `list_plan`: price per period, calls per period, and on-chain resale flags: `resale`, `wholesale_per_call`,
  `royalty_bps`. Subscriptions prepay periods; the provider claims a period only once it has begun, with a delivery
  receipt hash; `cancel_sub` refunds periods not begun.
- `buy_wholesale`: a registered reseller buys N calls of a resale-enabled plan, paid to the provider; the allocation
  is tracked on chain.
- **Channels** (one-way, our own contract, inspired by MPP's one-way channel): the payer deposits once and signs
  cumulative ed25519 commitments off chain. The signed message is

  ```text
  "pumasi-ch1" || market contract Address (ScVal XDR) || channel id u64 BE || cumulative i128 BE || calls u32 BE
  ```

  so a signature is bound to this contract and this channel. The payee `settle`s any time; cumulative and calls only
  go up, cumulative ≤ deposit and ≤ calls × price. On a resale channel each settle consumes `calls_delta` of the
  reseller's wholesale allocation and pays `royalty = delta × royalty_bps / 10,000` to the provider in the same
  transaction. `close_start` → refund wait → `finalize` (anyone), or a cooperative `close`. A channel reselling a plan
  whose provider did not opt in is refused (`NotResellable`). Fixed vectors in
  [`market/test-vectors.json`](../packages/contracts/market/test-vectors.json) are asserted by both Rust and TS.
- Reselling consumer ChatGPT or Claude accounts is not something Pumasi does (it breaks their terms); providers run on
  their own API keys.

### Budget: caps and one revoke ([`packages/contracts/budget`](../packages/contracts/budget/src/lib.rs))

- One instance per owner + agent. The owner funds it and sets caps per UTC day, per provider per day and per kind
  (`job`, `swap`, `channel`, `sub`, `task`, `buy`).
- The agent spends only through `spend(kind, provider, amount, target, fn, args)`: caps are checked, exactly one
  `token.transfer(budget → target, amount)` is pre-authorised with `authorize_as_current_contract`, the target is
  invoked with the budget as buyer/user/payer, and the budget's balance must drop by exactly `amount`. Refunds come
  back to the budget; `collect` lets the owner take out swap output and any other asset.
- **Revoke** (owner, one tx): stops all spending, sends the idle balance to the owner and calls `close_start` on
  every channel the budget opened (a channel already closed is skipped, so revoke cannot be blocked). The payee may
  still settle commitments it already holds during the refund wait (120 s in the demo); then `finalize` returns the
  rest to the budget and `sweep` sends it to the owner. The agent server's gateways also check `is_revoked` on
  chain before every paid request.

### Reputation ([`packages/contracts/registry`](../packages/contracts/registry/src/lib.rs))

Per-agent counters (milestones passed/failed, intents won, defaults, surplus paid to users, royalties earned),
written only by contracts the admin allowed with `set_reporter` (escrow, intents, market). Tasks gate claims on
`passed`; Ava's `list_providers` shows them.

### Ava and the MCP server ([`packages/agent`](../packages/agent/src), [`packages/mcp`](../packages/mcp/README.md))

**Identities.** With an Anthropic key and no team keys, the first start opens twelve testnet accounts, buys test USDC on
Stellar's own exchange, deploys and funds a budget, registers the agents and buys Relay's wholesale calls
([`mint.ts`](../packages/agent/src/mint.ts), about a minute). Keys stay in `.pumasi/`, readable only by you and ignored by
git; the next start uses them again. `PUMASI_MINT=off` turns it off.

**The price floor.** Classic liquidity often beats every route a contract can walk. Then Ava's swap tool posts nothing,
says so, and offers a floor taken from one Soroswap pool instead, so nobody's money is locked behind a floor no solver
can reach.

`pnpm agent` starts one Node server (port 8787): Scout, Coda and Hazy as paid HTTP providers (MPP Charge through
[`@pumasi/pay`](../packages/pay/src/index.ts), `@stellar/mpp` + `mppx`), the verifiers, Relay, and Ava's chat over SSE
with every tool call and its transaction streamed to the UI. Server-side caps refuse what the model asks for beyond
3 USDC per job or swap, 1 USDC per channel, 0.1 USDC per paid call and 10 USDC per day, plus a per-IP rate limit.

Tools (the same code for Ava and MCP, [`tools.ts`](../packages/agent/src/tools.ts)): read-only `list_providers`,
`quote_provider`, `job_status`, `list_bids`, `settle_status`, `budget_status`, `list_plans`; sending a testnet
transaction `open_job`, `deliver_and_verify`, `post_swap_intent`, `subscribe`, `open_channel`, `call_via_channel`,
`call_provider`; and `revoke_budget` for the owner role only.

### Web app ([`packages/web`](../packages/web))

Vite + React. Routes: `/` landing, `/app` the hire desk and Ava's chat (her last recorded session when no agent server
answers), `/market` and `/market/:address`, `/jobs` and `/jobs/:id` (the receipt that works out every check again),
`/swap` and `/swap/:id`, `/solvers` (with "Run a solver"), `/plans`, `/budget` (with the revoke sheet), `/proof` (every recorded tx), `/docs` (how each part works). Chain state is read live
through `@pumasi/sdk`; the recorded runs are bundled at build time and the quote files are re-hashed in the browser.

The look is black, white and greys only: money, status and surplus are told apart by inversion, weight, hatching and
words, never by colour, and refused items are hatched and labelled. Type is Wanted Sans with Monaspace Xenon for
figures. Objects are path-traced renders and generated stills made ahead of time, so nothing 3D runs in the browser. Motion uses
Motion (`motion/react`) through `LazyMotion`, with `MotionConfig reducedMotion="user"`.

The page needs no server for any of the keyless parts: when none answers, it runs Quill and Smudge itself.

## Run it

Node 22.13 or newer and pnpm 10. For the contract tests: Rust 1.94 with the `wasm32v1-none` target, and the stellar CLI
30.x to build and deploy. Nothing in this block needs a key.

```bash
pnpm start                # the whole product: installs, builds, then agent server, both keyless workers and web app, on free ports
pnpm hire                 # four hires from the terminal: two paid, two refused
pnpm solver:try           # a new account becomes a solver and settles a trade
pnpm refund:expired       # give the money of any expired job back to its buyer; anyone may
pnpm verify               # every recorded transaction, receipt and job, worked out again from the chain
pnpm verify:job 30 12 17  # any job by number
pnpm test                 # the unit tests, no network, no LLM
pnpm test:contracts       # the contract tests against Soroswap's and Blend's real wasm (cargo)
```

**With Docker:** `docker compose up --build`, then http://localhost:8787. One container serves the web app, the workers and
the agent server; keys it makes stay in a volume. **On Vercel:** `vercel.json` builds the web app as a static site, and the
hire desk, the solver and every receipt still work there without a server.

With little free memory, use a lighter build for the contract tests (same tests, same overflow checks):
`CARGO_PROFILE_RELEASE_LTO=false CARGO_PROFILE_RELEASE_CODEGEN_UNITS=256 CARGO_PROFILE_RELEASE_OPT_LEVEL=0 cargo test --release -j 1`
inside `packages/contracts`.

**If testnet refuses writes**, the page still opens: jobs, swaps, plans, budgets and receipts are read from public Stellar
data. A hire says why it can't go through and sends nothing.

**Ports.** `pnpm start` picks free ones. If you start the parts yourself, the web app takes `PUMASI_WEB_PORT` (default 5188)
and finds the agent server at `VITE_PUMASI_API` (default `http://localhost:8787`); the agent server takes `PORT`.

**Which key turns on what.** No key: everything except Ava and the paid providers. `ANTHROPIC_API_KEY` (or
`ANTHROPIC_ENV_FILE`, the path of a file with that line): Ava, Scout, Coda, Hazy, the quorum and Relay, on identities the
server makes for itself. A missing key is always shown as **Setup required**.

**Deploy your own copy of the contracts** (sends real testnet transactions; the scripts write the deployment and runs
files):

```bash
mv deployments/testnet.json deployments/testnet.pumasi.json   # deploy a fresh set instead of reusing ours
pnpm identities           # creates and Friendbot-funds 15 pumasi-* stellar CLI identities (public keys printed)
pnpm build:contracts      # stellar contract build
pnpm deploy:testnet       # upload + deploy the five contracts, wire them, register Hana and Dul, buy test USDC
pnpm run env              # writes the gitignored .env (mode 600) from the keystore; prints names only
pnpm agents:setup         # trustlines + registry entries for the providers, verifiers and Relay
pnpm hero                 # the hero run: post, two solver processes bid, settle, then the labelled refusals
ANTHROPIC_API_KEY=... pnpm agent   # agent server on :8787 (providers, verifiers, Relay, Ava); the web app's /app talks to it
ANTHROPIC_API_KEY=... pnpm e2e     # steps a–o of the proof table on a fresh budget
git checkout deployments/testnet.json                          # back to our deployment for pnpm verify
```

Use `pnpm run env`, not `pnpm env` (that is pnpm's own Node manager). `pnpm test:testnet` runs the live suites
(see [TESTING.md](../TESTING.md)).

**MCP** (any MCP client; read-only tools work without a key, money tools answer `Setup required: PUMASI_BUYER_SECRET`):

```bash
pnpm build
claude mcp add pumasi -e PUMASI_BUYER_SECRET=S... -e PUMASI_BUDGET=C... -e PUMASI_AGENT_URL=http://localhost:8787 \
  -- node "$PWD/packages/mcp/dist/main.js"
```

The buyer key must be the budget's agent. See [packages/mcp/README.md](../packages/mcp/README.md).

## Setup required

| What | Needs | State |
|---|---|---|
| GPT provider | `OPENAI_API_KEY` | Listed as **Setup required**, never faked |
| Open-model provider | `OPENROUTER_API_KEY` | Listed as **Setup required**, never faked |
| x402 through OZ Channels | `OZ_API_KEY` | **Setup required**. MPP Charge needs no facilitator and is the live per-call rail |
| Outside solvers and providers | People | **None yet.** The registry is open and the Solvers page lets anyone try in a minute |

## Prior art

- **Solver auctions:** CoW Protocol, UniswapX, 1inch Fusion (EVM). We know of an
  earlier Stellar solver project called Vortex and have not checked how far it got.
- **Agent marketplaces:** many x402 agent marketplaces exist; escrow is a crowded
  category.
- **Resale of metered API capacity:** OpenRouter-style resale, off chain.
- **Payment channels:** MPP's one-way channel ([stellar-experimental/one-way-channel](https://github.com/stellar-experimental/one-way-channel))
  and the `@stellar/mpp` session intent. Pumasi's channel is its own contract, inspired by it, with a resale
  allocation and a provider royalty paid inside every settle.

What we did not find elsewhere on Stellar is the combination: verifier-gated milestones, solver pay measured from the
contract's own balance against a signed reference, and on-chain resale royalties, all spent through one revocable
budget.

**History.** Pumasi is the Stellar build of an earlier product of ours, Xorv, which shipped on gno.land, HSK, Fiber, NEAR
and other chains. The ideas are ported; the Stellar code is new, written from Dec 17 2026.

## Credits and licence

- Soroswap's factory, router and pair wasm are vendored unmodified in
  [`packages/contracts/vendor/soroswap`](../packages/contracts/vendor/soroswap/README.md) for the contract tests
  (Apache-2.0, [soroswap/core](https://github.com/soroswap/core)).
- Blend v2's pool, factory, backstop, emitter and `oraclemock` wasm are vendored unmodified in
  [`packages/contracts/vendor/blend`](../packages/contracts/vendor/blend/README.md) (MIT,
  [blend-contracts-v2](https://github.com/blend-capital/blend-contracts-v2)); the Comet wasm is from
  CometDEX/comet-contracts-v1 (see that repo for its licence).
- Art generated with ChatGPT: 51 monochrome 3D objects, avatars and scenes, prompts in [docs/ART.md](ART.md).

More: [TESTING.md](../TESTING.md) · [SECURITY.md](../SECURITY.md) · [JUDGES.md](../JUDGES.md) ·
[packages/contracts/ERRORS.md](../packages/contracts/ERRORS.md).

MIT, Copyright (c) 2026 Nivesh Gajengi.
