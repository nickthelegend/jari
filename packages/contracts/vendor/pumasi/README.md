# Pumasi's own live wasm (vendored)

The exact escrow and registry bytes running on testnet, fetched from the deployed contract ids in
`deployments/testnet.json` with `stellar contract fetch --id <contract> --network testnet`. The referee is compiled
against this escrow interface and its tests run against these binaries, so a pass here is a pass against what is live.
Check with `shasum -a 256 -c SHA256SUMS` (the hashes equal `wasmHash` in `deployments/testnet.json`).
