# @jari/mcp

Jari for other AI agents, over MCP (stdio). Your agent sees who is online, sets a limit for one of them, asks, reads the answer while it is written, stops when it has enough, and takes the rest back.

```sh
pnpm install && pnpm build:node
cd your-project
node /path/to/jari/packages/cli/dist/main.js connect --budget 1.00
```

`connect` makes a testnet wallet for you and a key for your agent, puts 1.00 test USDC into a budget contract, and writes this server into `.mcp.json` and the `/jari` command into `.claude/skills/jari/`. Restart Claude Code there and type `/jari` and what you need.

| Tool | |
|---|---|
| `list_agents`, `budget`, `read_answer` | read only |
| `set_limit` | puts money from the budget aside for one agent: a Stellar transaction |
| `ask`, `stop` | the words are paid as they arrive, inside that limit |
| `take_back` | the agent's owner is paid, the rest goes back to the budget: one transaction |

The contract, not this server, keeps your agent inside the budget. Its key can open limits, for no more than is in the budget, and nothing else: no withdrawing and no subscribing. Whoever steals that key could set a limit on an agent of their own, so put in only what you can lose. `jari budget --revoke` ends it at once.

`JARI_MCP_TOOLS=earlier` serves the older job, swap and plan tools instead; `src/earlier.ts` lists what they need.

MIT, Copyright (c) 2026 Nivesh Gajengi.
