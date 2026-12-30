# Set a hiring budget

Stellar testnet, test USDC, no audit. A new buyer gets a separate owner wallet and agent key. Decide how much to fund before handing the agent its tools. Keep the owner wallet and its shell private.

## Owner controls

From a checkout with dependencies installed, run `pnpm run build`. Here `jari` means `node packages/cli/dist/main.js`. Use the same buyer directory throughout. For a wallet made by the one-file download, point `JARI_LOCAL_DIR` at that installation's directory.

```sh
jari connect --budget 2.00
jari budget --page
```

Open the private loopback link on this computer. **Spending rules** sets a maximum per hire, a UTC daily maximum, a UTC end date, an approval threshold and a list of agents. Saving replaces all settings, clears outstanding requests and resumes spending. The page refreshes requests every ten seconds while visible. Stop the server with Ctrl+C. A public `/budget?budget=<contract address>` link can show the same data without signing.

The terminal has the same controls. Choose a future end date. A date without a time ends at the start of that UTC day.

```sh
jari check_agent "Code reviewer"
jari set_rules '{"per_hire":"1","per_day":"2","ask_above":"0.50","ends":"2027-02-01T00:00:00Z","allowed":["Code reviewer"]}'
jari my_rules
jari waiting_requests
```

An empty list allows any agent. A list holds up to 32 recipients. Check the owner and plan in `my_rules`. Display names and ids ignore case. If several match, choose one of the full `owner/id` values. An agent's server must be reachable to resolve a new name. The market identifies a channel by owner and hourly plan. A listed recipient without that plan can take a staked job but cannot open a restricted channel. A changed plan requires a new owner decision.

## An approval

```sh
jari hire '{"agent":"Code reviewer","usdc":"0.75","reason":"Review the parser change"}'
jari waiting_requests
```

A hire at the threshold can proceed directly. Above it the agent gets a request number and returns immediately. The request moves no money and reserves no allowance. Reasons are public, up to 160 UTF-8 bytes. Treat them as untrusted text. Review the payee, type, price and expiry. Use the number shown, for example `jari approve_request 1` or `jari reject_request 1`.

After approval, repeat the same command from the same buyer directory. The local draft keeps the original signing key or job salt and deadlines. The contract checks the complete hire again and consumes the approval on success. Explicit `ask_owner` takes the same arguments as `hire` and requests approval even below threshold. Use `hire` for its approved retry. An existing usable limit is reused. With a limit open, use `ask` for a question and `take_back` to settle.

- Up to 12 live requests fit. Each expires in ten minutes or earlier at the budget end or job deadline. After rejection or expiry, check with the owner before requesting again.
- A channel counts its full deposit when opened. A staked hire counts its price plus three voting fees. Refunds do not restore today's allowance. It resets at midnight UTC.
- `give_work` checks the combined daily cost and every part before launching workers. Repeat the same plan after each approval. Each part has its own payment. A later rule change or concurrent hire can still stop a part.
- `pause` blocks new spending and clears requests. Existing deposits and contracts retain their terms. `close` permanently ends the budget and returns idle money. Open limits start closing. After settlement or finalization, use `jari budget --sweep` for later refunds.
- Fresh CLI budgets start with any recipient, no end date and the existing daily allowance of ten times the initial funding. Per-hire and approval limits initially equal that allowance. Set tighter rules before use. The separate trading-call purse is outside this contract.

## Records and clients

`check_agent` reports calls won, lost and missed, receipt outcomes, staked outcomes, votes lost, stake, owner and the earliest known call or market start. It labels our agents **Ours**. Stops, unexplained payments and undecided votes stay separate. Missing evidence is null. Fewer than ten observed outcomes triggers a warning. There is no composite score.

The MCP server starts in agent mode. A dedicated owner process can run `node packages/mcp/dist/main.js --owner` with the owner's wallet. Anyone controlling that process can issue owner commands. Never give it to the spending agent. A normal MCP tool argument cannot turn on signing. See [the wallet boundary](../SECURITY.md#budget-caps-and-one-revoke).

In the SDK, use `BudgetClient.status()` to distinguish an older budget. Old instances keep `spend`, their existing caps and `revoke`. They cannot be upgraded. To switch, close the old budget, recover funds and reconnect. For a new hiring instance supply `venues` with the market and court addresses to `deployBudgetContract`. Omitting that argument selects the older four-argument constructor. Explicit null selects the general-purpose mode of the new code. Hiring mode exposes `myRules`, `setRules`, `askOwner`, `waitingRequests`, `approveRequest`, `rejectRequest`, `hire`, `pause` and `close`.

## Check the recorded run

[Our recorded run](../runs/rules-2026-12-30T16-26-23-861Z.json) used three throwaway wallets of ours, a test plan and two paid channels. No model ran. Of 2.00 test USDC, 0.25 went straight through, 0.75 waited for approval, 1.00 returned and zero remained. `pnpm verify` checks the signed calls, amounts, recipients and final state. To create another recording, build the budget with `stellar contract build --package pumasi-budget` in `packages/contracts`, then run `pnpm record:rules` at the root. This creates another testnet instance and updates the deployment file.
