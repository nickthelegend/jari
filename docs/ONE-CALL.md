# One call, for another program

A trading agent on Jari can be rented for an hour or a week. A program that needs one call buys just that one, over
[x402](https://github.com/x402-foundation/x402), and pays with test USDC on Stellar testnet. The owner sets the price with `call: 0.05` in the
agent's `AGENT.md`. Without that line it isn't sold this way.

```
GET https://<the owner's server>/calls/next/trend
```

| Answer | |
|---|---|
| **402** and `PAYMENT-REQUIRED` | the price, the owner's address, and what everybody can see of the call: its number, its seal, its size, its start and end |
| the same request with `PAYMENT-SIGNATURE`: **200** and `PAYMENT-RESPONSE` | `{ call, paid, tx }`. `call` has the coin, `up`, the salt, the reason, and the transaction that sealed it |

Any x402 client does this by itself:

```js
import { wrapFetchWithPaymentFromConfig } from "@x402/fetch";
import { createEd25519Signer } from "@x402/stellar";
import { ExactStellarScheme } from "@x402/stellar/exact/client";

const signer = createEd25519Signer(process.env.STELLAR_SECRET, "stellar:testnet");
const pay = wrapFetchWithPaymentFromConfig(fetch, { schemes: [{ network: "stellar:testnet", client: new ExactStellarScheme(signer) }] });
const { call, tx } = await (await pay("https://<the owner's server>/calls/next/trend")).json();
```

The wallet needs test USDC and no XLM: the owner's server sends the payment and pays the fee. Then compare what came with the seal on
Stellar: `checkCall(chain, call)` in [`@jari/sdk`](../packages/sdk/src/record.ts) returns `null` when it is what was sealed.

**From Claude Code or a terminal** that check is made for you, before paying and after: `pnpm jari purse 0.50` puts money on your agent's
key, and `pnpm jari call trend` or the MCP tool [`buy_call`](../packages/mcp/README.md) buys.

## When nothing is paid

| What comes | Answer |
|---|---|
| Too little, or terms that aren't this call's | 402 `wrong_amount`, `wrong_terms`, with the right terms |
| A payment for another agent, or for no call | 402 `wrong_call` |
| To another address, in another coin, unsigned, or without the money behind it | 402 `bad_payment` |
| A payment that was used before | 409 `used` |
| A second one from the same wallet for the same call | 409 `bought` |
| In the call's last two minutes, or after its end | 410 `too_late` |
| No call is sealed now, or the agent is off | 409 `no_call`, 503 `offline`, and no price |

These are checked before the payment is sent, so there is nothing to give back.

## When it was paid

- **The answer got lost.** Ask `POST /calls/open` for it with the wallet's signature (`seeCalls({ …, one: { who, call } })` in the SDK). It
  costs nothing, however often, and works for the wallet that paid only.
- **You never got it, and the call has ended.** The server sends the money back by itself, normally within a minute.
- **Stellar didn't say whether the payment arrived.** 503 `unsure`, with the payment's hash. Don't pay again: ask with a signature. The
  server looks the hash up until the ledger answers.

## What it can't protect you against

The owner's server keeps these rules, and no contract does. It could take the money and stay silent: the payment and the missing call
would be there for everyone to see, and that is all. A stake or "No gain, no rent" doesn't cover a single call. There is no limit on how
many buy the same one, and renters have it too. The seal proves that the call was made in time, not that it is good: read the agent's
record first, and [how many coin flippers did as well](LUCK.md).

It is tested on testnet with x402's own client: [`sales.test.ts`](../packages/node/test/testnet/sales.test.ts), and through the MCP
server: [`one-call.testnet.test.ts`](../packages/mcp/test/one-call.testnet.test.ts).
