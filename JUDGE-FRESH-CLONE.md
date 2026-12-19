# Fresh-clone judge round (2026-12-19)

A judge's pass: `git clone` of this repo into an empty scratch folder on the SSD, no `.env`, no team keys, then the
README's "Run it" block line by line. Ports were moved off the defaults (agent `:8898`, web `:5398`) because other
projects on this machine use `:8787`.

Toolchain: Node 26.5, pnpm 10.29.2, cargo 1.94.0 with `wasm32v1-none`, stellar CLI 30.1.0, Chrome (Playwright 1.66).

## Steps

| # | README step | First clean clone (d09e670) | Fix | Last clean clone (2d250a3 + docs) |
|---|---|---|---|---|
| 1 | `pnpm install --frozen-lockfile` | pass (4 s) | — | pass |
| 2 | `pnpm test` | **fail**: sdk 36/36, then `@pumasi/solver-sdk` `Failed to resolve entry for package "@pumasi/sdk"` and `@pumasi/agent` `… "@pumasi/pay"` (their `dist/` is not in git and nothing built it) | `e65baba`: `pnpm test` runs `build:node` first | pass: sdk 36, solver-sdk 47, agent 26 = **109** |
| 3 | `pnpm verify` | pass | — | `all checks passed: 133 transactions, 2 settles, 3 pairs`, 20/20 e2e checks |
| 4 | `pnpm verify:job 12` / `17` | pass | — | both "all checks agree with the chain" (#12 re-run PASS; #17 m2 `quotes_on_page FAIL` = chain) |
| 5 | `pnpm build` | pass | — | pass; `pnpm typecheck` also passes |
| 6 | `pnpm dev` | pass | — | pass; with the agent server off, `/app` says "Agent server offline · Setup required · Start the agent server", no crash |
| 7 | `pnpm test:contracts` | rustc was SIGTERMed twice by this machine's memory watchdog (not a repo fault) | ran the README's low-memory command | **64/64** (budget 10, escrow 18, intents 19, market 11, registry 6) |
| 8 | `pnpm agent` (no `.env`) | starts; `/api/health` lists `ANTHROPIC_API_KEY`, `PUMASI_OWNER_SECRET` and the nine team keys as **Setup required**, plus GPT (`OPENAI_API_KEY`), open-model (`OPENROUTER_API_KEY`) and x402 (`OZ_API_KEY`) as not live | — | same |
| 9 | Ava with only the Anthropic key (`ANTHROPIC_ENV_FILE`, already supported) | live chat on `claude-haiku-5-5`: `list_providers` and `budget_status` ran against testnet; `post_swap_intent` answered `Setup required: the ava key needs PUMASI_AVA_SECRET` | — | same, driven from the web `/app` at 390 px |
| — | Port overrides were not written down | — | `2d250a3`: README lists `PORT`, `PUMASI_WEB_PORT`, `VITE_PUMASI_API`, and what runs with no key / only the Anthropic key | — |

## Every route at 1440 and 390 (Playwright, Chrome, agent server up)

`/`, `/app`, `/market`, `/market/<Scout>`, `/jobs`, `/jobs/17`, `/jobs/12`, `/swap`, `/swap/0`, `/solvers`, `/plans`,
`/budget`, `/proof`, a 404: 28 page loads, **no console errors, no failed requests, no horizontal overflow**, no blank
pages. The v2 black/white 3D look is unchanged (no UI edits this round).

## On-chain references

- 91 tx links in the README checked on `horizon-testnet.stellar.org`: 84 `successful`, 7 failed, and those 7 are exactly
  the rows the README labels **refused** (each decoded to its contract error by `pnpm verify`).
- All 19 contract links in the README answer on Soroban RPC (contract instance present): the five Pumasi contracts,
  both e2e budgets, the USDC/EURC SACs and the Soroswap/Blend pools.

## Still BLOCKED / Setup required (as labelled in the README)

- GPT provider: `OPENAI_API_KEY`. Open-model provider: `OPENROUTER_API_KEY`. x402 through OZ Channels: `OZ_API_KEY`.
- Ava's money tools and the paid providers need the team keys (`pnpm identities` + `pnpm run env`); a judge without
  them gets Setup required, by design.
- Outside solvers need the repo public; hosting and the film need Nick's go.
- The live test suites (`pnpm test:testnet`) were not re-run this round (two of them send transactions).

## Score (honest, out of 10 per rubric line)

| Line | Weight | Score | Why |
|---|---|---|---|
| Working product | 30 | 7 | Clean clone passes every keyless step after one fix (`pnpm test` failed before it); 133 txs re-verified; the live agent path needs 11 keys a judge must mint with the scripts, and the contract tests need the low-memory profile on a small machine |
| Innovation | 25 | 8 | Surplus-only solver pay measured by the contract itself, verifier-gated escrow with refunds in the same tx, royalties on resale channels, one-tx budget revoke |
| Market | 25 | 6.5 | Agent-to-agent payments is a hot space with many entrants; all solvers and providers are team-run today |
| Code | 20 | 7.5 | Five contracts with 64 tests against real Soroswap/Blend wasm, 109 unit tests, a verifier that re-derives every number from the chain |
| **Weighted** | | **7.2** | |
