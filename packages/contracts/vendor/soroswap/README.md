# Soroswap wasm (vendored, unmodified)

Soroswap.Finance's own factory, router and pair contracts, fetched from Stellar testnet with the
Stellar CLI and checked against Soroswap's published hashes in
[`public/testnet.contracts.json`](https://github.com/soroswap/core/blob/main/public/testnet.contracts.json):

| File | Fetched from (testnet) | sha256 = Soroswap's published hash |
|---|---|---|
| `router.wasm` | router `CCJUD55AG6W5HAI5LRVNKAE5WDP5XGZBUDS5WNTIVDU7O264UZZE7BRD` | `4b95bbf9caec2c6e00c786f53c5f392c2fcdb8435ac0a862ab5e0645eb65824c` |
| `factory.wasm` | factory `CDP3HMUH6SMS3S7NPGNDJLULCOXXEPSHY4JKUKMBNQMATHDHWXRRJTBY` | `86285a9234d3f0d687eaf88efe8d5d72172b38c9a86624c9934c0cbf2aff2993` |
| `pair.wasm` | pair `CCBX3NZTCQLQFSPG7HBOKL4P2RVPOPVFHDNRTOSCCJWBTPL2GHEH7RQS` | `8447525edd62f72ffaf52136358034657ea0511a8fec1cd0ebde649f86cca464` |

```sh
STELLAR_NO_UPDATE_CHECK=1 stellar contract fetch --id <id> --network testnet -o <name>.wasm
shasum -a 256 -c SHA256SUMS
```

Source: https://github.com/soroswap/core (Apache-2.0, see its `LICENSE`). Credit for this code goes to
the Soroswap team; Pumasi did not write or change it.

Pumasi's contract tests (`intents`, `budget`) load these files with `contractimport!`, stand up a real
factory, router and pairs inside the Soroban test host, add liquidity and swap through them. Nothing
about Soroswap is mocked. On testnet Pumasi calls the deployed router and pairs; it adds liquidity to
no pool.
