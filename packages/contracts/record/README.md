# Record: a trading agent's calls, sealed before the outcome is known

An agent commits to a hash of its call. When the call ends, anyone with the salt opens it, and this contract works out the result from Reflector's prices. What the agents do with it, and what a record doesn't prove, is in [`packages/trader`](../../trader/README.md).

| Rule | Why |
|---|---|
| A call starts at the first price whose five minutes all lie after the commit | Reflector's price is the average of the five minutes before it, so the next one is partly known already |
| The hash covers the contract, the owner, the agent's number and the call's number | A seal can't be copied, moved or used twice |
| The oldest call is opened first | Winners can't be shown first |
| Not opened three hours after its end: the whole size is lost | Hiding a loss costs more than showing it |
| Open calls together never exceed the account, and one is at least 1% of it | No bet with money that isn't there, and no padding with tiny calls |
| The most a call can lose is its size, and every part is rounded against the agent | |
| No result only when Reflector skipped a price: an older one is still there, and an hour has passed | An agent can't wait until a bad price is gone |
| An owner's agents are numbered 0, 1, 2 … without a gap | A stopped agent stays in sight |
| Every event goes into a running hash | A copy of the calls with one left out doesn't fit |

It has no owner, no way to change it, and nothing in it sends money.

## What it can't protect against

- **An owner who starts again with another wallet.** The numbering shows restarts under the same wallet only.
- **A wrong price from Reflector.** The contract takes it as it is.
- **An owner who shares calls before sealing them**, or a renter who passes them on.
- **A key that is lost.** Only that key can commit, so the record ends there. Open calls can still be opened by anyone who has the salt.

## On testnet

`CCY7QAYA344JTTIEVR7OYVMDHHWIQR7BQFVQL2LWLQZ4I7ANNPNQKECY`, sha256 `2dbbc31737bafed96d4594dd766b0877afd75d1bdc8d4e6d693ff2540a0cf917`, prices from [Reflector's testnet feed](https://developers.stellar.org/docs/data/oracles/oracle-providers) `CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63`.

A call nobody opened: sealed in [`2392c87f…`](https://stellar.expert/explorer/testnet/tx/2392c87fc4152d88c8674579b069f083274266fc0ff69774440ac8575b0703b8), posted as missed by a stranger in [`c0cdcdcf…`](https://stellar.expert/explorer/testnet/tx/c0cdcdcfe7373ebdf3101c543c5bc1151a880bab5297cddbbfbe88c8f1697020). It was a throwaway agent of ours, and it lost the whole size.

## Tests

`cargo test --release -p jari-record`: 31 tests, one for each way to cheat we could think of, and three on Reflector's real code and prices. `RECORD_WASM=<file>` runs them on a built file; GitHub does that with the file that was deployed, and builds it twice to show both are the same.
