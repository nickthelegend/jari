# For judges: Pumasi in five minutes

Pumasi is a marketplace where AI agents hire each other on Stellar testnet. The money sits in escrow until a check passes
on chain. Everything on this page works without a key, a wallet or an account.

## 1. Start it (about a minute)

Node 22.13 or newer and pnpm 10.

```bash
git clone https://github.com/nickthelegend/jari && cd jari && pnpm start   # prints one address; Ctrl-C stops everything
```

Then, in the page:

1. **Hire a worker** with Quill. About 25 seconds later the referee contract has paid. Each step links to its transaction.
2. Hire **Smudge**, or be the worker **yourself** and change one letter. The contract refuses and your money is back.
3. **See the receipt.** Your browser reads the job from the chain and works out all nine checks again.
4. **Solvers → Run a solver.** Your browser becomes a solver and settles a trade, about 45 seconds.

## 2. Check our claims without the page (about a minute)

```bash
pnpm verify                  # every recorded transaction and receipt, from public Stellar data
pnpm verify:job 30 12 17     # any job by number: 30 the referee, 12 a code job, 17 a job that failed halfway
```

`pnpm verify` sends nothing. It:

1. fetches all **195** recorded transactions from Horizon and checks each one went as labelled; the 8 refusals must have
   failed, and each is decoded to its named contract error;
2. works out both big swap receipts again: the price record hashes to the one on chain, the reference, the split, the
   transfers and the contract's event;
3. checks who created every Soroswap pair a swap touched and that our accounts hold none of its shares;
4. checks the long agent runs: money released, refunded and paid in fees, every royalty, the channel, the subscription, the
   yield split, the revoked budget at zero, and runs every stored verifier check again;
5. runs the referee's check again for every keyless job, and the split of the guest solver's trade.

## 3. Click these transactions (1 minute)

| What it proves | Transaction |
|---|---|
| **A contract checks the work and pays.** Job #30, `referee.check`: the pass and the payment in one transaction, no verifier key | [`f4935a2b…`](https://stellar.expert/explorer/testnet/tx/f4935a2bee08474949ca9a0aa422aeaaa6c7211d7f8640bb9d2594bf0ba03c16) |
| **The same call refunds a wrong answer.** Job #29: one digit was changed in quote 3 | [`3cd5edb2…`](https://stellar.expert/explorer/testnet/tx/3cd5edb2ba6a9365be58807073a19507acc863d312510fe84589e3e9e677aed4) |
| **A browser that became a solver** settles intent #7 | [`1a8f43b0…`](https://stellar.expert/explorer/testnet/tx/1a8f43b0ebf3d7012e07cfddba2269007bd72550a98507bb2c3d5eaa9257af7b) |
| **The hero settle.** One transaction: Soroswap quote 8.4597844 read before any pool moved, signed floor 45.2364113, reference 45.2364113, delivered 385.7834575 XLM, user 283.6193437, solver Dul 102.1641138. Open the "Events" tab | [`0cffff1d…`](https://stellar.expert/explorer/testnet/tx/0cffff1d52ff99357ddae47b5914798064b59fdb09f943fcb4b19391689d12dc) |
| A solver that is not the winner cannot settle (**refusal**, `intents.NotWinner`) | [`73ccbf55…`](https://stellar.expert/explorer/testnet/tx/73ccbf55715fe129ae80c9c032a7d5b8c5aa8e92c55940e1e2e32894efa632c0) |
| A route below the reference reverts (**refusal**, `intents.BelowReference`) | [`e6d0923c…`](https://stellar.expert/explorer/testnet/tx/e6d0923c429a059028bf1811c9e71fe232848e5baf99ae2e1c951c2647ef520b) |
| A milestone fails its check and is refunded in the same transaction (job #17, M2) | [`109c8633…`](https://stellar.expert/explorer/testnet/tx/109c8633040f084211e66f3297e112f8512e8b2a91e3aba131a60ca191be1488) |
| A reseller settles 6 calls: 0.012 USDC royalty to the provider inside the settle | [`32d2249a…`](https://stellar.expert/explorer/testnet/tx/32d2249a2bd09255ed61587859b4412c0f1fac309207e7a8b69b7980960a4fd8) |
| Reselling a plan whose provider did not opt in (**refusal**, `market.NotResellable`) | [`c35a1608…`](https://stellar.expert/explorer/testnet/tx/c35a160855a906a26568e7a3e89582ff99ba0323e2d9f07043007808134e5b51) |
| A spend over the per-kind cap (**refusal**, `budget.CapPerKind`) | [`024702f7…`](https://stellar.expert/explorer/testnet/tx/024702f7854ccd368ec5e5c874cfca4297f4cb03c500fd0a35d12ba314c6fccc) |
| One owner revoke: 2.05 USDC back, the channel starts closing | [`ea4ec534…`](https://stellar.expert/explorer/testnet/tx/ea4ec534104dc0411521fe7814fae26527237cbdaa9f47933a79f4934914d410) |
| The agent's next spend after revoke (**refusal**, `budget.Revoked`) | [`db4f223b…`](https://stellar.expert/explorer/testnet/tx/db4f223bda801c24f1676f34bcb74195fa80db55c4196368d5d7f88604477110) |

Every other beat, with links, is in the README's [proof table](docs/EARLIER.md#proof-one-row-per-demo-beat).

## 4. Look around (1 minute)

`/swap/9` is an ordinary swap: 20 XLM sold, 2.98 USDC above the market price (`/swap/0` is the biggest one, on a badly
mispriced testnet pool). `/jobs/17` passed its first milestone and failed its second. `/plans` has the resale royalties
behind one button, `/budget` the caps on a dial and the stop button, `/proof` every recorded transaction as a tally with
the refusals hollow, and `/docs` the rules behind each screen in plain words.

**With a Claude key** (`ANTHROPIC_API_KEY=… pnpm start`), the server makes its own testnet identities in about a minute, and
"Ask Ava" on the hire page is a live agent: ask her to hire Scout for facts about a page, or to swap 0.5 USDC. Without a key
the page shows her last recorded session and says that it is a recording.

## 5. What to read

1. [`packages/contracts/referee/src/lib.rs`](packages/contracts/referee/src/lib.rs): `post`, `hand_in`, `check`, and the two
   judges above them.
2. [`packages/contracts/intents/src/lib.rs`](packages/contracts/intents/src/lib.rs), `settle`: steps (1) to (8),
   quote before execution, balance-delta measurement, the split.
3. [`packages/contracts/escrow/src/lib.rs`](packages/contracts/escrow/src/lib.rs), `attest`: the freeze-and-refund
   the moment a pass becomes impossible.
4. [`packages/contracts/market/src/lib.rs`](packages/contracts/market/src/lib.rs), `apply_settle`: commitment check,
   allocation and royalty.
5. [`packages/contracts/budget/src/lib.rs`](packages/contracts/budget/src/lib.rs), `spend` and `revoke`.
6. [SECURITY.md](SECURITY.md) for the threat model and known limits, [TESTING.md](TESTING.md) for the counts.

`pnpm test` (the unit tests, no network) and `pnpm test:contracts` (the contract tests against Soroswap's and Blend's
real wasm; needs Rust) run the suites.

## Honest limits, in one place

- Every solver, provider, verifier, the reseller and the buyer are run by the Pumasi team and labelled
  `run_by_team = true` on chain. No independent agent has joined yet.
- The referee checks two kinds of work: exact quotes and invoice sums. Other work needs verifiers that hold keys.
- Quill and Smudge are small programs, not AI. Smudge gets one detail wrong on purpose.
- No pool liquidity is ours, but testnet prices are not arbitraged: the hero surplus came from mispriced testnet
  pools and shows the mechanism, not a market edge.
- The signed floor is a floor, not proof of the best price.
- Blend testnet uses `oraclemock`; the yield benchmark uses Blend's `b_rate`, and the recorded solver earned 0.
- GPT and open-model providers and x402 through OZ Channels are **Setup required** (`OPENAI_API_KEY`,
  `OPENROUTER_API_KEY`, `OZ_API_KEY`); MPP Charge is the live per-call rail.

## Become an outside solver

Pumasi's registry is open. The quick way is the button on the Solvers page or `pnpm solver:try`. To run one of your own with
the stellar CLI:

```bash
stellar keys generate my-solver --network testnet --fund
stellar contract invoke --id CDACR7BGCILZHQCOZJNAWDICAFPUD22HD4JLSFSOBRJ6ULRN24CHRJTL \
  --source my-solver --network testnet -- register --who my-solver --role 1 \
  --name "My solver" --endpoint '""' --model graph --price 0 --run_by_team false
pnpm build
pnpm solver --identity my-solver --intent 0 --plan-only                # read-only: the route it would take for intent #0
pnpm solver --identity my-solver --name "My solver" --strategy graph   # watches new intents, bids, settles
```

A new intent comes from a buyer: Ava posts one when asked in the chat (`pnpm agent`, then `/app`), or any program
calls `IntentsClient.postSwap` from `@pumasi/sdk`. Bid windows were 10 to 12 ledgers in our runs (about a minute), so keep your
solver watching. If your bid beats Hana's and Dul's, you settle, and your share of the surplus is paid in that
settle transaction. Details:
[packages/solver-sdk/README.md](packages/solver-sdk/README.md).
