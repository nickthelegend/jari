# Testing

Real counts from Dec 17–18 2026 (phase 3 re-run Dec 18). Nothing here talks to a mock: tests that touch a chain use Stellar testnet, and unit tests run on fixtures captured from testnet (each fixture file says how and at which ledger).

| Suite | Command | Needs | Result |
|---|---|---|---|
| Contracts (Soroban host, Soroswap and Blend real wasm) | `pnpm test:contracts` | Rust, stellar CLI | **64/64** (phase 2, budget v2 with `collect`). Not re-run in phase 3: no contract changed. |
| `@pumasi/sdk` unit | `pnpm --filter @pumasi/sdk test` | nothing | **36/36** (7 files) |
| `@pumasi/solver-sdk` unit | `pnpm --filter @pumasi/solver-sdk test` | nothing | **47/47** (3 files) |
| `@pumasi/agent` unit | `pnpm --filter @pumasi/agent test` | nothing (no network, no LLM) | **26/26** (4 files) |
| `@pumasi/sdk` live | `pnpm --filter @pumasi/sdk test:testnet` | testnet; `pumasi-deployer` and `pumasi-owner` CLI identities for the one test that sends a tx | **11/11** |
| `@pumasi/solver-sdk` live | `pnpm --filter @pumasi/solver-sdk test:testnet` | testnet (read-only) | **3/3** |
| `@pumasi/agent` live | `pnpm --filter @pumasi/agent test:testnet` | testnet; `PUMASI_AVA_SECRET` in `.env` (spends 0.001 USDC) | **8/8** |
| `@pumasi/mcp` live | `pnpm --filter @pumasi/mcp test:testnet` | testnet (read-only), `pnpm run build` first | **4/4** |
| Live end to end | `pnpm e2e` | all `PUMASI_*_SECRET` keys, `ANTHROPIC_API_KEY` (or `ANTHROPIC_ENV_FILE`), testnet USDC | steps a to o, see `runs/e2e-2026-12-17T20-54-38-010Z.json`; step b's intended m1-pass / m2-fail case in `runs/e2e-2026-12-17T21-11-19-566Z.json` |
| Proof check | `pnpm verify` | nothing (no keys) | **133/133** transactions match their labels (7 of them refusals, each decoded to its named contract error), 2/2 settles, 3/3 pairs not ours, **20/20** e2e checks |

`pnpm test` runs the three unit suites (109 tests); `pnpm test:testnet` runs the four live suites (26 tests).

## What the suites cover

**sdk unit**
- `errors`: the SDK's error table equals `packages/contracts/ERRORS.md` code for code for all five contracts; a real on-chain failure (the BelowReference refusal's diagnostic events) decodes to `intents.BelowReference (#17)`; an error from a contract that is not ours (Soroswap router #515) is not given a Pumasi name.
- `commitment`: channel commitment bytes and ed25519 signatures equal `packages/contracts/market/test-vectors.json` byte for byte; tampered numbers, channel or market fail to verify.
- `auth`: a real testnet auth entry (V2 address credentials, captured from a simulation) is matched to its address, refused with a readable error without the right signer, and signed with it (expiration and signature set, invocation untouched).
- `spend`: the exact `args: Vec<Val>` for every budget target (job, swap, channel, sub, task, buy) with the budget as funder, and the amount each target pulls.
- `events`: the hero settle tx's raw contract events decode to a typed `swap.settled` with every receipt number.
- `horizon`, `scval`: the stored Horizon quote re-hashes to the on-chain `quote_hash` and its best path is `signed_min`; ScVal encoders (sorted struct keys, i128/u64/u32/Option) and 7-decimal conversions.

**solver-sdk unit**
- `math`: 24 `router_get_amounts_out` results simulated on testnet over 1-, 2- and 3-hop paths, reproduced to the stroop from the reserves the router saw; the contract's per-hop formula passes the pair's K check and one more stroop would not.
- `route`: on a full snapshot of the testnet pair graph (1,050 pairs), `direct`, `split` and `graph` plans keep legs summing to `amount_in`, ≤ 4 legs, ≤ 3 hops, `graph ≥ split ≥ direct`; on a small synthetic graph a large order splits over two routes and beats the best single route, and legs sharing a pair see each other's swap.
- `yield`: the Blend v2 three-slope borrow curve (base, target, 95% kink, ir_mod scaling the first two slopes only) and that it rises with utilisation.

**agent unit**
- `verify`: the Schema verifier on fixed content: all quotes on the page pass; one paraphrased quote fails and is named; whitespace and curly quotes still match; schema errors stop the check; no page means quotes fail; an outline has no quotes; `htmlToText` drops scripts, nav and sidebars. The test-runner verifier: correct code passes (`node --test` exit 0), wrong code fails, an endless loop is killed, and delivered code cannot write files (`ERR_ACCESS_DENIED`) or reach the network.
- `relay`: Relay accepts a signed cumulative commitment only for exactly one more call at the channel price, continuing from what is settled on chain; it refuses skipped or repeated calls, wrong amounts, overdrafts, another key's signature, another channel's signature, and channels that are not Relay's, not open, or not a resale channel for Scout's plan.
- `caps`: the server-side caps (per call and per day, zero and negative amounts) and small helpers (schema shape for structured outputs, code-fence stripping, the content-addressed store, env names).
- `mpp`: a local server built with the real `@stellar/mpp` + `mppx` answers 402 with a Stellar charge challenge for the exact recipient, currency and amount, and refuses a made-up credential, without doing work.

**live**
- Deployed contracts return typed records (registry solvers with `run_by_team`, intents wiring to Soroswap and Blend, the settled hero intent, budget caps); the market contract builds the same commitment bytes as the SDK; over-cap spends and bids on a settled intent come back as named errors; `readEvents` decodes the hero's post, two bids and settle; one real tx (`budget.fund` sent by the deployer, signed by the owner only through a V2 auth entry) and its refusal without the owner's signature.
- The live router equals our math on 1-, 2- and 3-hop paths now; for both recorded settles, the plan the winning solver settled with predicted the on-chain `delivered` exactly.
- Agent: a real MPP Charge round trip (402, signed USDC SAC transfer from Ava, 200 with a receipt whose tx is `successful` on Horizon); the agent server's read API against the deployed contracts (health, providers with reputation, a job equal to the escrow contract, the proof list); a paid call naming the revoked v1 budget refused before any 402; the 402 for the registered price; work on another provider's job refused after an on-chain check.
- MCP: the built stdio server lists 14 tools (no `revoke_budget` without the owner role), `list_providers` and `list_plans` read testnet, and a money tool without a key answers `Setup required: PUMASI_BUYER_SECRET`.

**pnpm verify** also covers every `runs/e2e-*.json`: each escrow job's released / refunded / fee amounts against its milestones (and that they sum to the total), every Relay settle's royalty = delta x bps / 10000 against the settle's Horizon transfers, the channel's settled total and refund, the subscription refund, the purchase key against `key_hash` and the ciphertext against `ct_hash`, the yield split, the revoked budget at zero, and `verify:job` re-running every recorded verifier check from `runs/content`.
