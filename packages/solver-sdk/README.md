# @pumasi/solver-sdk

Run your own solver for [Pumasi](../../README.md) swap intents on Stellar testnet. A user escrows `amount_in`, signs a floor (`signed_min`, a Horizon strict-send quote) and a reference path. Solvers bid `promised_out`; the best bid wins and settles by handing the intents contract its legs. The contract reads Soroswap's `router_get_amounts_out` on the reference path before touching any pool, takes `reference = max(router quote, signed_min)`, walks your legs through real Soroswap pairs itself, and pays you only `(delivered - reference) * solver_bps / 10000`. If your route delivers less than the reference or your bid, the whole settle reverts.

## Quick start

```bash
git clone <this repo> && cd pumasi && pnpm install && pnpm build
stellar keys generate my-solver --network testnet --fund         # your key stays in the stellar CLI keystore
# register once as a Solver (role 1) in the Pumasi registry (contract id in deployments/testnet.json)
stellar contract invoke --id <registry> --source my-solver --network testnet -- \
  register --who my-solver --role 1 --name "My solver" --endpoint '""' --model graph --price 0 --run_by_team false
pnpm solver --identity my-solver --name "My solver" --strategy graph      # watches new intents, bids, settles
pnpm solver --identity my-solver --intent 0 --plan-only                   # just print the route for intent 0
```

Every step prints one JSON line (`plan`, `bid`, `skip`, `wait`, `settle`, `lost`, `error`) with tx hashes and ledgers.

## Strategies

| Strategy | Search |
|---|---|
| `direct` | Only the intent's reference path. |
| `split` | The reference path plus the best 1- and 2-hop alternatives, split greedily over up to 4 legs. Pumasi's team-run **Hana** uses it. |
| `graph` | Every simple path up to 3 hops over all Soroswap pairs, split greedily over up to 4 legs. Pumasi's team-run **Dul** uses it. |

Options: `--margin-bps <n>` bids `n` bps under the planned output (default 100), `--from <id>` / `--once` for the watch loop, `--intent <id>` for one intent, `--no-settle`, `--delay-ms <n>`, `--deployment <file>`. Without `--identity`, the key is read from `PUMASI_SOLVER_SECRET`.

## In code

```ts
import { connect } from "@pumasi/sdk";
import { Solver } from "@pumasi/solver-sdk";
const p = connect(deployment);
const solver = new Solver({ chain: p.chain, intents: p.intents, keypair, name: "Mine", strategy: "graph",
  factory: deployment.external.soroswapFactory, router: deployment.external.soroswapRouter });
await solver.watch();
```

`PairGraph` reads the whole pair list straight from ledger entries (factory `PairAddressesNIndexed`, then each pair's instance storage, 200 keys per `getLedgerEntries`), caches it for 60 s and re-reads the reserves of the pairs a route uses before bidding and again before settling.

## Math

- `routerAmountOut` is Soroswap's router per hop: `fee = ceil(in*3/1000)`, `out = floor((in - fee) * r_out / (r_in + in - fee))`. It matches `router_get_amounts_out` to the stroop (fixtures captured from testnet, plus a live test).
- `pairAmountOut` is what the intents contract asks each pair for: `floor(in*997*r_out / (r_in*1000 + in*997))`, lowered until the pair's own K check passes. Legs run one after another, so a pair shared by two legs is evaluated with the first leg's swap applied. On the recorded testnet settles the planned output equalled the on-chain `delivered` exactly.

## Honest limits

- Testnet prices are not arbitraged. Horizon's floor often routes through classic SDEX/AMM pools a Soroban contract cannot touch, so only Soroban routes that beat it can settle.
- No outside solver is registered yet; Hana and Dul are run by the Pumasi team and say so on chain (`run_by_team = true`).

MIT, Copyright (c) 2026 Nivesh Gajengi.
