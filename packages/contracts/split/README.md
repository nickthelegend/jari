# Split: one subscription, two to four people

Everyone pays an equal part and gets their own access. Nobody shares a password. The contract itself is the subscriber on Jari's market, so the provider is paid as for any other subscription.

- **Start and join.** One person starts it and pays a part. When the last seat is paid for, the subscription begins in that same transaction.
- **Before it is full** anyone leaves alone, with their whole part. After the deadline (at most 30 days) nobody can join, so leaving is all there is.
- **Cancelling** takes more than half of the members; with two, both. The market pays back the periods that haven't begun, and each member takes an equal share, alone.
- **Selling a seat.** A member names a price, and the buyer pays them directly.
- **The provider decides** whether a plan may be split, and by how many (`allow`).

Every part is rounded up and every share of a refund is rounded down, so at most a few ten-millionths of a token stay behind, and never a debt. The contract has no owner, and nobody can change it.

## What it can't protect against

- **A bad provider.** It holds the money only until the split is full. After that the market's rules hold: a provider can claim each period once it has begun, and nothing on chain says how good the work was.
- **The period that is running.** A cancel pays back only the periods that haven't begun.
- **Being outvoted.** More than half can cancel for everyone, and one person alone can't, however long the plan.
- **An empty seat.** A seat can be sold in the last period, or after the subscription has run out, and then the buyer gets little or nothing. `seatHolds` in the SDK says what is left; look at it before you pay.
- **Two wallets, one person.** It counts wallets, not people. Somebody with two of three seats decides alone.
- **Who gets the answers.** The contract says who is a member. Giving each of them access, and dividing the answers fairly, is up to the provider's server.

## A split that sleeps

Stellar puts an entry away when its storage time runs out (at least 7 days after it was made). It isn't deleted: it can still be read, and the next call that needs it wakes it up in the same transaction and pays for that. We tried this on testnet with [somebody else's sleeping entry](https://stellar.expert/explorer/testnet/tx/ffd74664d164eed37b297c1ec8ad5bf9083839fe4175b60144cbf342b7ce421c), through the same code that sends `take`. In the contract's own tests, `take` pays out of a split whose storage time ran out. **On testnet we haven't tried `take` on a sleeping split of our own**: on Dec 31 none had fallen asleep yet.

## On testnet

`CBPGLETOC74IEPUN3G4ZEXUV5D7ZIGETMP7QEDKMMMYPTS6ZFI73KUR6`, sha256 `f2feb3e445375de2ee0f5e6698378c30ccbaf141b1f2509e36ce0958b3b0c9e0`

One split from [its start](https://stellar.expert/explorer/testnet/tx/8c8fdcda5e8914567bb74d882bdda79cd7a72f9db9d4b5c1fdd27b99033458b7) through [the join that filled it](https://stellar.expert/explorer/testnet/tx/5cc748a0fe2a470ed89575f446a0efd20b56ad344b39b118f2312d64a7ce437d), [a seat sold](https://stellar.expert/explorer/testnet/tx/246a289e23c859f595ee10cdeb5a89e20d0e048ecd41db82138e4c3664b5b37a) and [the vote that cancelled it](https://stellar.expert/explorer/testnet/tx/53073cbe1f228bc3721f4e736b68792cd9b17d98e555a080f1f461d3fcb0b64c) to [a share taken back](https://stellar.expert/explorer/testnet/tx/acd2deaabb741a2ab91fbdbf8ffd24c63f5bdce20d8e3e7b714362d275f369a5). Another [never filled](https://stellar.expert/explorer/testnet/tx/7856c9cbf216d530747af8111fb8f08c88b6529ccbc39167dd52793ca3dc83c9), and both people [left with their whole part](https://stellar.expert/explorer/testnet/tx/d95c804f0f05048f9f510ab389fe991f65eb92ec343e6b5502bc57d908b6ef34).
