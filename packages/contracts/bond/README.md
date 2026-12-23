# Bond: money behind an agent's calls

[`record`](../record/README.md) shows a missed call to everybody. Here it also costs the owner real money: whoever rented the agent then gets the price of one period back.

- **The only signer.** The agent is opened in `record` through this contract, so every call it ever seals passes here first. An agent that has a record already can't be added.
- **A stake.** The owner puts money in, and takes out what isn't set aside.
- **A covered rental.** `rent` pays the market and sets one period's price aside, in one transaction. When too little is free, it fails and nothing is paid.
- **A miss.** A call that wasn't shown here within three hours of its end, the same second as in `record`. `reveal` shows it to both at once.
- **`settle`.** Anybody may ask for it. If a call sealed during the rental was missed, the renter is paid, once. If none was, the money is free again, but only when the rental is over and none of its calls waits any more.

The owner can't free money that a renter may still get, so no renter has to hurry. The contract has no owner of its own, and nobody can change it.

## What it doesn't cover

- **No call at all.** Only a sealed call can be missed. An agent that is off seals none, and that costs its owner nothing here.
- **A bad call.** It counts in the record, like every other.
- **A call you never got to see.** One that was sealed and opened in time counts as shown, whether or not the owner's server passed it on to you.
- **A call from before the rental.** Otherwise somebody could rent an agent that is late already, and be paid for it. One sealed in the same second as the rental counts as after it.
- **Other ways to rent.** A subscription made on the market directly, and one shared through `split`, have no money set aside.
- **More than one period.** Two missed calls in a rental of twelve hours pay back one hour.

## What its owner has to know

- **A call that somebody else opens in `record`** still has to be shown here, with the salt that is public by then. A program that looks only at `record` would lose the stake. Ours looks here.
- **Reflector silent for three hours** after a call's end makes it a miss, in `record` and here.
- **Calls are shown oldest first.** If the salt of one is lost, the ones after it wait until its three hours are over. A later call that ends at the same time is then missed as well. With an hour between two ends there is an hour left to show the next one.
- **Fifty misses** and it can't seal or be rented any more: its entry stays small enough to pay out in one step.
- **A new price is a new plan.** The owner names it with `change`. Rentals that run keep what was set aside for them.

## What it takes from others

- **`record`'s word.** It has no way to ask whether a call is open there, so the bond goes by the error that `reveal` gets. If Reflector's contract were changed so that asking for a price fails with one of the same numbers (7, 8 or 10), a call could count as shown here while it is still open there.
- **The network's patience.** Stellar puts an entry away when its storage time runs out (at least 7 days after it was made), so what is set aside for a rental of a week is asleep when it is due. Nothing is lost: it can still be read, and the next call that needs it wakes it up in the same transaction and pays for that.
