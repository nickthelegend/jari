# Blend v2 wasm (vendored, unmodified)

Blend Capital's own v2 contract binaries as deployed on Stellar testnet, used by the `intents` yield
intent tests. The hashes in `SHA256SUMS` match Blend's
[`testnet.contracts.json`](https://github.com/blend-capital/blend-utils/blob/main/testnet.contracts.json).

| File | What | Source / licence |
|---|---|---|
| `lendingPoolV2.wasm` | lending pool | https://github.com/blend-capital/blend-contracts-v2 (MIT) |
| `poolFactoryV2.wasm` | pool factory | same |
| `backstopV2.wasm` | backstop | same |
| `emitter.wasm` | BLND emitter | same |
| `oraclemock.wasm` | Blend's testnet price oracle mock (`oraclemock`), fetched by hash | https://github.com/blend-capital/blend-utils / blend-contracts-v2 test utilities |
| `comet.wasm` | Comet 80/20 BLND:USDC pool for the backstop | https://github.com/CometDEX/comet-contracts-v1 (see that repo for its licence; we did not verify it) |

Fetched with `stellar contract fetch --wasm-hash <hash> --network testnet` (the first five were copied
from the identical, hash-checked files in this project's sibling repo; `oraclemock.wasm` was fetched
by hash for Pumasi). Check with `shasum -a 256 -c SHA256SUMS`.

Blend's testnet pools price assets with `oraclemock`, not a live feed. The Pumasi yield intent's
benchmark is Blend's own `b_rate` change over the holding period, which comes from pool utilisation,
not from the oracle; the oracle only gates borrowing in the test pools. Nothing here is changed.
