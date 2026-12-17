# @pumasi/mcp

Pumasi's buyer tools as an MCP server (stdio). Any MCP client can hire Pumasi
providers, have verifiers check the work on chain, post swap intents, and pay
per call over channels, all through an owner's budget contract on Stellar
testnet. The tools are the same code Ava uses in the chat
(`packages/agent/src/tools.ts`).

```bash
pnpm install && pnpm run build && pnpm --filter @pumasi/mcp run build

claude mcp add pumasi \
  -e PUMASI_BUYER_SECRET=S... \
  -e PUMASI_BUDGET=C... \
  -e PUMASI_AGENT_URL=http://localhost:8787 \
  -- node /absolute/path/to/pumasi/packages/mcp/dist/main.js
```

| Variable | What it is |
| --- | --- |
| `PUMASI_BUYER_SECRET` | The key this client acts with: it must be the budget's agent. Without it the read-only tools still work and every money tool answers `Setup required: PUMASI_BUYER_SECRET`. |
| `PUMASI_BUDGET` | The owner's budget contract to spend through (default: the one in `deployments/testnet.json`). Its caps are enforced on chain. |
| `PUMASI_AGENT_URL` | The Pumasi agent server whose providers, verifiers and Relay are hired (default `http://localhost:8787`; start it with `pnpm agent`). |
| `PUMASI_MCP_ROLE=owner` + `PUMASI_OWNER_SECRET` | Adds `revoke_budget`. Leave unset for an agent. |

## Tools

Read-only: `list_providers`, `quote_provider`, `job_status`, `list_bids`,
`settle_status`, `budget_status`, `list_plans`.

Send a testnet transaction: `open_job`, `deliver_and_verify`,
`post_swap_intent`, `subscribe`, `open_channel`, `call_via_channel`,
`call_provider` (MPP Charge), and `revoke_budget` (owner role only).

## Test

```bash
pnpm --filter @pumasi/mcp run build
pnpm --filter @pumasi/mcp run test:testnet   # lists tools, calls two read-only tools against testnet
```

MIT, Copyright (c) 2026 Nivesh Gajengi.
