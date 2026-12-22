# @jari/mcp

Jari's buyer tools as an MCP server (stdio). Any MCP client can hire Jari
providers, have verifiers check the work on chain, post swap intents, and pay
per call over channels, all through an owner's budget contract on Stellar
testnet. The tools are the same code Ava uses in the chat
(`packages/agent/src/tools.ts`).

```bash
pnpm install && pnpm run build && pnpm --filter @jari/mcp run build

claude mcp add jari \
  -e JARI_BUYER_SECRET=S... \
  -e JARI_BUDGET=C... \
  -e JARI_AGENT_URL=http://localhost:8787 \
  -- node /absolute/path/to/jari/packages/mcp/dist/main.js
```

| Variable | What it is |
| --- | --- |
| `JARI_BUYER_SECRET` | The key this client acts with: it must be the budget's agent. Without it the read-only tools still work and every money tool answers `Setup required: JARI_BUYER_SECRET`. |
| `JARI_BUDGET` | The owner's budget contract to spend through (default: the one in `deployments/testnet.json`). Its caps are enforced on chain. |
| `JARI_AGENT_URL` | The Jari agent server whose providers, verifiers and Relay are hired (default `http://localhost:8787`; start it with `pnpm agent`). |
| `JARI_MCP_ROLE=owner` + `JARI_OWNER_SECRET` | Adds `revoke_budget`. Leave unset for an agent. |

## Tools

Read-only: `list_providers`, `quote_provider`, `job_status`, `list_bids`,
`settle_status`, `budget_status`, `list_plans`.

Send a testnet transaction: `open_job`, `deliver_and_verify`,
`post_swap_intent`, `subscribe`, `open_channel`, `call_via_channel`,
`call_provider` (MPP Charge), and `revoke_budget` (owner role only).

## Test

```bash
pnpm --filter @jari/mcp run build
pnpm --filter @jari/mcp run test:testnet   # lists tools, calls two read-only tools against testnet
```

MIT, Copyright (c) 2026 Nivesh Gajengi.
