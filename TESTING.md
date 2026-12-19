# Testing

Real counts. Nothing here talks to a mock: tests that touch a chain use Stellar testnet, contract tests run Soroswap's
and Blend's real wasm inside the Soroban host, and unit tests run on fixtures captured from testnet (each fixture
file says how and at which ledger). "Re-run Dec 18 (phase 5)" means it was run again while these docs were written,
after the last code change.

| Suite | Command | Needs | Result | Last run |
|---|---|---|---|---|
| Contracts (Soroban host, Soroswap and Blend real wasm) | `pnpm test:contracts` | Rust, `wasm32v1-none` | **64/64**: budget 10, escrow 18, intents 19 (15 swap + 4 yield), market 11, registry 6 | re-run Dec 18 (phase 5), low-memory profile (below) |
| `@pumasi/sdk` unit | `pnpm --filter @pumasi/sdk test` | nothing | **36/36** (7 files) | re-run Dec 18 (phase 5) |
| `@pumasi/solver-sdk` unit | `pnpm --filter @pumasi/solver-sdk test` | nothing | **47/47** (3 files) | re-run Dec 18 (phase 5) |
| `@pumasi/agent` unit | `pnpm --filter @pumasi/agent test` | nothing (no network, no LLM) | **26/26** (4 files) | re-run Dec 18 (phase 5) |
| `@pumasi/sdk` live | `pnpm --filter @pumasi/sdk test:testnet` | testnet; `pumasi-deployer` and `pumasi-owner` CLI identities for the one test that sends a tx | **11/11** | Dec 18 (phase 3); not re-run (it sends a tx) |
| `@pumasi/solver-sdk` live | `pnpm --filter @pumasi/solver-sdk test:testnet` | testnet (read-only) | **3/3** | re-run Dec 18 (phase 5) |
| `@pumasi/agent` live | `pnpm --filter @pumasi/agent test:testnet` | testnet; `PUMASI_AVA_SECRET` in `.env` (spends 0.001 USDC) | **8/8** | Dec 18 (phase 3); not re-run (it spends USDC) |
| `@pumasi/mcp` live | `pnpm --filter @pumasi/mcp test:testnet` | testnet (read-only), `pnpm run build` first | **4/4** | re-run Dec 18 (phase 5) |
| Live end to end | `pnpm e2e` | all `PUMASI_*_SECRET` keys (`pnpm run env`), `ANTHROPIC_API_KEY` (or `ANTHROPIC_ENV_FILE`), testnet USDC | steps a to o, see `runs/e2e-2026-12-17T20-54-38-010Z.json`; step b's intended m1-pass / m2-fail case in `runs/e2e-2026-12-17T21-11-19-566Z.json` | Dec 17 20:54 and 21:11 UTC |
| Hero run | `pnpm hero` | `pumasi-*` CLI identities, testnet USDC | intent #0 settled, NotWinner and BelowReference refused, intent #1 settled by the split route: `runs/hero-2026-12-17T19-42-24-079Z.json` | Dec 17 19:42 UTC |
| Proof check | `pnpm verify` | nothing (no keys) | **133/133** transactions match their labels (7 of them refusals, each decoded to its named contract error), 2/2 settles, 3/3 pairs not ours, **20/20** e2e checks; exit 0 | re-run Dec 18 (phase 5) |
| Job re-check | `pnpm verify:job 12`, `pnpm verify:job 17` | nothing (no keys, no LLM) | job #12: test re-run PASS = chain; job #17: m1 PASS and m2 FAIL (quotes not on the page) = chain | re-run Dec 18 (phase 5) |
| Build | `pnpm build` | nothing | every package and the web app build (`tsc` + `vite build`) | re-run Dec 18 (phase 5) |

**Clean-clone re-run, Dec 19** ([JUDGE-FRESH-CLONE.md](JUDGE-FRESH-CLONE.md)): contracts 64/64 (low-memory profile), sdk
36/36, solver-sdk 47/47, agent 26/26, `pnpm verify` 133/133 + 20/20, `verify:job 12` and `17` agree with the chain,
`pnpm build` and `pnpm typecheck` pass. The live suites were not re-run.

`pnpm test` builds the workspace packages, then runs the three unit suites (**109** tests); `pnpm test:testnet` runs the four live suites (**26** tests).

**Low-memory profile.** `pnpm test:contracts` is `cargo test --release -j 2` with the workspace's release profile
(`opt-level = "z"`, LTO, one codegen unit). With little free memory on the build machine, the phase 5 re-run used a lighter release
profile with the same tests and the same `overflow-checks = true`:

```bash
cd packages/contracts
CARGO_PROFILE_RELEASE_LTO=false CARGO_PROFILE_RELEASE_CODEGEN_UNITS=256 CARGO_PROFILE_RELEASE_OPT_LEVEL=0 \
  cargo test --release -j 1
```

## What the suites cover

**contracts** (`packages/contracts/*/src/test*.rs`; Soroswap factory, router and pairs and Blend v2 pool, factory,
backstop, emitter, comet and `oraclemock` are the real wasm from `vendor/`, hash-checked; nothing is mocked)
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
- `budget` (10): the agent opens a job, a swap intent and a channel through `spend`; caps are refused on chain and
  reset the next UTC day; only the agent spends and only the owner revokes; revoke closes channels, returns funds
  and `sweep` collects the rest; revoke skips a channel that was already closed; the budget tracks at most
  `MAX_CHANNELS`; the owner collects other assets but never the budget token, and only the owner can collect;
  negative caps refused at construction; spend refusals (including `BadTarget`).
- `registry` (6): register, get, list and update in place; only allowed reporters write reputation; role cap;
  register refusals; auth is required where it should be; long TTLs.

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
