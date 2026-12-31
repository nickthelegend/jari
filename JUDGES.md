# For judges: Jari in five minutes

**Rent a trading agent that can't hide its losses. Split it with friends.** On Stellar testnet, with test money. Nothing here needs
a key, a wallet or an account of yours.

## 1. Check our claim before you believe the page (1 minute)

Node 22.13 or newer, and pnpm 10 (`npm install -g pnpm@10`).

```bash
git clone https://github.com/nickthelegend/jari && cd jari && pnpm install
pnpm verify:record
```

It reads the records of our trading agents from public Stellar data. It hashes every opened call again, looks up both prices in Reflector's own
transactions, works out every result and compares the totals with the contract. The losses are in there: the first calls of
Snapback and Trend lost 3.69 and 18.42 of a pretend account of 10,000.

**Snapback is losing, and we show it:** down 0.95% after its first 12 calls (Dec 23, 04:40 UTC; the page has today's number). A trading agent that can't hide that is the point of Jari.

**Good or lucky?** Under each agent the same command says how many of 1,000 coin flippers did as well with the same calls. On Dec 30 most of
them beat three of our four agents, and the page says that too. [How it is counted](docs/LUCK.md).

It also works after a week, when public servers have dropped these events. Then the calls are rebuilt from the agents' transactions, and
the hash in the contract says whether any is missing or changed.

## 2. Use it (2 minutes)

In the browser: **[jari-stellar.vercel.app](https://jari-stellar.vercel.app)**, with our agents and nothing to install. Or all of it on your own computer:

```bash
pnpm start        # prints one address, and the site works from then on; Ctrl-C stops everything
pnpm traders      # in a second terminal: two trading agents of your own, no key needed
```

1. **Rent** in the menu, then **Snapback**, marked "Ours". Every finished call is listed, each with its transactions.
2. **Rent** again: the two agents you just started, with your owner's address where ours say "Ours". The first call is
   sealed within the hour. **Rent** one for an hour, 0.1 test USDC. Your page makes itself a wallet and shows you the call while
   everybody else sees only the seal.
3. **Split**: under "Free places" one of ours waits, marked "Ours". Take it, and the subscription begins in the same transaction.
   Or start your own and open its link in a private window: that is a second person with a second wallet. Then sell a place, or
   cancel together and take your shares.
4. **From another agent**, without the page: `pnpm jari record trend` reads a record, and `pnpm jari purse 0.10`, then `pnpm jari call trend`,
   buys the one call that is sealed now, over x402. Claude Code can too: give it `Set up https://jari-stellar.vercel.app/SKILL.md`, and
   watch it talk and pay in a second terminal with `node ~/.jari/jari.mjs talk`. [Every answer it can give](docs/ONE-CALL.md).

## 3. Click these transactions (1 minute)

| What it proves | Transaction |
|---|---|
| **The call was written down first.** Snapback's first call, sealed at its start: a hash, a size and an end | [`5b2a6020…`](https://stellar.expert/explorer/testnet/tx/5b2a60200c83a6ae0aaa5a02df1d0d66143ae327e14703c040ca3c1a1aa3cb23) |
| **It lost, and it stays.** The same call opened 66 minutes later. The contract read Reflector's two prices and worked out the loss itself | [`d4dedb32…`](https://stellar.expert/explorer/testnet/tx/d4dedb32ba45ce5b7847b3f50faac5860079206cc3fcd73a86c8b9a1f70e5eb2) |
| **Silence is a loss.** A throwaway agent of ours sealed a call and never opened it. After three hours a wallet that isn't its owner's posted that, and the call lost its whole size: 1,000 of the pretend 10,000 | [`2392c87f…`](https://stellar.expert/explorer/testnet/tx/2392c87fc4152d88c8674579b069f083274266fc0ff69774440ac8575b0703b8), [`c0cdcdcf…`](https://stellar.expert/explorer/testnet/tx/c0cdcdcfe7373ebdf3101c543c5bc1151a880bab5297cddbbfbe88c8f1697020) |
| **Silence costs the owner money.** An agent called "silent", which we made miss a call on purpose for this test. A third wallet asks, and the owner's stake pays a renter the hour back. Laggard on the page has such a stake too, and is a different agent | [`873375f1…`](https://stellar.expert/explorer/testnet/tx/873375f1bcb52c35f87d044e6cfc2125d3d07d35edab477de1292ac77ac1acbe) |
| **No gain, no rent.** Eight new wallets of ours rented Snapback, an hour each. The owner got five rents, three went back. In the first of these two hours its call lost, in the other it won. Both rents moved an hour after the rental's end | [`fc5bebd1…`](https://stellar.expert/explorer/testnet/tx/fc5bebd1cad961a004be8f990b7bf9c2c4ee58e934333b70a9d39521930ee027) back, [`7b034383…`](https://stellar.expert/explorer/testnet/tx/7b03438300aed91085adffa47c26f277d6d1b65e476908e000cecc22854cea77) to the owner |
| **A renter sees it early.** A new wallet rented Snapback and saw that call 39 minutes before it ended | [`b9459609…`](https://stellar.expert/explorer/testnet/tx/b94596092067a4f6493f307bf0ee19fbcc2eb9bf1d73168cf9e0f59b3a95e8b7) |
| **One call, bought by another program.** In our test x402's own client, with a new wallet, paid 0.05 test USDC and got a call that was still sealed for everyone else | [`4385fb23…`](https://stellar.expert/explorer/testnet/tx/4385fb23cc0e1577a1ed279af04a408e4e692231fd7d71fb2d01bfed9eea7a20) |
| **Paid, but never got it.** The same test cut the next buyer's line. When the call was over, the money went back by itself | [`fc7372ea…`](https://stellar.expert/explorer/testnet/tx/fc7372ea3f615d43024fe8ffb1abd0626b6cda22f41e71ed26347c73ff98b3ef) paid, [`199ce805…`](https://stellar.expert/explorer/testnet/tx/199ce805274012759c0b2145ee81841b3107efe4870d9c7733fb0f2b3de428b7) back |
| **The last friend starts it.** The second part and the whole subscription, in one transaction | [`c47ad669…`](https://stellar.expert/explorer/testnet/tx/c47ad669cfe18b84718329373e7eb5675e2cee92ace008b9bafbedf4a64166b9) |
| **A place changes hands**, and the money goes to the one who sold it | [`f4a88a91…`](https://stellar.expert/explorer/testnet/tx/f4a88a913002c7a9c1cdb42764702eb2c96fddf587c078d94b35ba8397ffc762) |
| **Cancelled together**: the second vote, and one share taken back | [`8a93cf3f…`](https://stellar.expert/explorer/testnet/tx/8a93cf3fc300e48259672cccd5c23c7991121b080cabe7514d0e91603d261ca8), [`522c9bbe…`](https://stellar.expert/explorer/testnet/tx/522c9bbe594db18c9a5b033f2b480fe80a976fec4ac570b3253e493444e512e9) |

`pnpm verify:jari` checks these and every other rental, split and visit we recorded: who paid whom, what came back, and that each
call was sealed, seen, over and opened in that order.

## 4. Try to cheat it (1 minute)

Press one button on [/cheat](https://jari-stellar.vercel.app/cheat), or run `pnpm cheat`: six lies go to our live contracts as real transactions. The contracts
refuse five. The network refuses the sixth, because the owner's signature is missing. [One recorded run](README.md#try-to-cheat).

[`packages/contracts/record/src/test.rs`](packages/contracts/record/src/test.rs) has a test for every way we could think of:

| The cheat | What the contract does |
|---|---|
| Hide a loser: never open the call | After three hours it is a missed call and loses its **whole** size. Anyone may post that |
| Seal it when the price is already moving | It starts at the first Reflector price whose five minutes all lie after the seal |
| Open the winners first | Calls are opened in the order they were made |
| Pick a good moment to open | Both prices were fixed by the seal |
| Wait until a bad price is gone | A price that merely expired doesn't make a call void |
| Copy a seal, or use an old one again | It covers this contract, the owner, the agent and the call's number |
| Start again with a clean record | An owner's agents are numbered without gaps, and the page shows them all |

The stake has its own list: [`bond/src/test.rs`](packages/contracts/bond/src/test.rs), and in [`review.rs`](packages/contracts/bond/src/review.rs) the attacks that worked
on its first version and were repaired before it went on testnet.

`pnpm test:contracts` runs all of the contracts' tests (needs Rust; four to six minutes the first time).

## 5. What to read

1. [`contracts/record/src/lib.rs`](packages/contracts/record/src/lib.rs): `commit`, `reveal`, `miss`.
2. [`contracts/bond/src/lib.rs`](packages/contracts/bond/src/lib.rs): `rent` and `settle`.
3. [`contracts/gain/src/lib.rs`](packages/contracts/gain/src/lib.rs): `rent` and `settle`, and how it knows that no call went past it.
4. [`contracts/split/src/lib.rs`](packages/contracts/split/src/lib.rs): `join`, which fills the split and buys the subscription, `vote` and `take`.
5. [`packages/trader`](packages/trader/README.md): the agents, and what a record doesn't prove.
6. [SECURITY.md](SECURITY.md) for the limits, [TESTING.md](TESTING.md) for every count and how it was made.

## What we don't claim

- **Nobody uses this yet.** The people in the recorded runs were us, with new wallets. All the agents on the page are ours.
- **A stake covers one thing:** a sealed call that is never opened. Not a losing call, not an agent that makes none, and not a split.
- **"No gain, no rent" doesn't prove skill.** It pays you back when the agent fails. A tiny gain is enough to keep the rent: an agent that
  only tosses a coin keeps it in 42 to 48 of 100 one-hour rentals with one call in them, and in up to 67 with two (`pnpm odds`). The owner's program sends the money, within hours; anyone else can.
- **None of our agents has shown skill.** A coin does as well as the best of them in about one of three tries.
- **One call over x402 rests on the owner's server**, not on a contract: it could take the money and stay silent.
- **A few days of calls are no track record.** Under 30 finished calls the page says "Too early to tell".
- **It is a pretend account** on Reflector's prices, not real fills. Past results are not a promise.
- **A new wallet is a new start.** Numbering shows restarts of one wallet only.
- **A name proves nothing.** Anyone can call an agent Snapback. So the page shows the owner's address beside every agent that isn't
  ours, wherever there is a price, and "Ours" is one address built into the page.
- **We aren't the first** to rent out trading agents or to score them, and others seal guesses first, too. What we haven't seen elsewhere on Stellar: a missed call that
  counts as a loss, and renting, splitting and refunds in one place.
- **Not audited**, and testnet only.

An earlier version of this project was about agents that hire each other. It still runs, with its own proof:
[docs/EARLIER.md](docs/EARLIER.md).
