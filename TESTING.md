# Testing

Real counts from Dec 17–18 2026. Nothing here talks to a mock: tests that touch a chain use Stellar testnet, and unit tests run on fixtures captured from testnet (each fixture file says how and at which ledger).

| Suite | Command | Needs | Result |
|---|---|---|---|
| Contracts (Soroban host, Soroswap and Blend real wasm) | `pnpm test:contracts` | Rust, stellar CLI | 62 tests in phase 1 (commit 07321f0 era). Not re-run in phase 2: this Mac's memory watchdog stops `rustc` while swap is full, so the release test build could not finish here. |
| `@pumasi/sdk` unit | `pnpm --filter @pumasi/sdk test` | nothing | **36/36** (7 files) |
| `@pumasi/solver-sdk` unit | `pnpm --filter @pumasi/solver-sdk test` | nothing | **41/41** (2 files) |
| `@pumasi/sdk` live | `pnpm --filter @pumasi/sdk test:testnet` | testnet; `pumasi-deployer` and `pumasi-owner` CLI identities for the one test that sends a tx | **11/11** |
| `@pumasi/solver-sdk` live | `pnpm --filter @pumasi/solver-sdk test:testnet` | testnet (read-only) | **3/3** |
| Proof check | `pnpm verify` | nothing (no keys) | **30/30** transactions match their labels, 2/2 settles, 3/3 pairs not ours |

`pnpm test` runs both unit suites (77 tests); `pnpm test:testnet` runs both live suites (14 tests).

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

**live**
- Deployed contracts return typed records (registry solvers with `run_by_team`, intents wiring to Soroswap and Blend, the settled hero intent, budget caps); the market contract builds the same commitment bytes as the SDK; over-cap spends and bids on a settled intent come back as named errors; `readEvents` decodes the hero's post, two bids and settle; one real tx (`budget.fund` sent by the deployer, signed by the owner only through a V2 auth entry) and its refusal without the owner's signature.
- The live router equals our math on 1-, 2- and 3-hop paths now; for both recorded settles, the plan the winning solver settled with predicted the on-chain `delivered` exactly.
