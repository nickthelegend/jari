# Gain: no gain, no rent

"If the agent makes no money while you rent it, your rent comes back."

The rent waits in this contract, not with the owner. When the rental is over, the results of the agent's calls in that time are added up. Above zero, the owner gets the rent. At zero or below, and when there was no call, all of it goes back.

- **Which calls count.** Every call that starts inside the rental, from its first second up to the last one before its end. A call that was sealed before you paid and hasn't started is yours too.
- **What a call is worth.** What [`record`](../record/README.md) says when it is opened there, to the last digit: Reflector's two prices, less the cost of 0.1% of its size. This contract asks for the prices and works it out itself.
- **Anybody can settle**, and it doesn't matter who does or when: the same side gets the money. One exception: if Reflector adds a price later than an hour after a call's end, the call is lost if somebody showed it before that, and counts by its price if nobody did.
- **When.** A rental without a gain is settled as soon as every call that started before its end has a result, at most 15 hours after its end. One with a gain needs the proof below, at most 24 hours.
- **No limit on renters.** Any number of people can rent the same agent this way at the same time, and all of them see its calls. An agent's seats are for its subscriptions; these rentals take none.
- **The agent keeps its record and its key.** Its calls go through here to `record`, or to [`bond`](../bond/README.md) for an agent with a stake.

## How it knows that no call went past it

An owner could seal a losing call in `record` directly and hope that nobody counts it. `record` numbers an agent's calls and takes only the next number. So when a call comes through here with the number after our last one, there was none in between.

The owner has to bring that proof: they are paid once a call that starts after the rental has come through here without a gap. After 24 hours without one, the rent goes back.

A gap is no crime. When this contract doesn't answer, an agent of ours seals in `record` directly, because its record comes first. The rentals that the unseen call could lie in are paid back. The next call through here starts the count again, and ten minutes after that at the latest the agent can be rented again.

## Every way the money can leave

There are two, both in `settle`, and `settle` never sends more than one rental's price.

| To | When | Who can call it |
|---|---|---|
| The owner | The counted calls gained more than zero, their sizes reach the floor, and the proof is there | Anyone |
| The renter who paid | In every other case, once the rental is over and its calls have their results | Anyone |

| Function | Who has to sign | Money |
|---|---|---|
| `offer` | the owner | none |
| `commit` | the agent's key, as `record` or `bond` knows it | none |
| `show` | nobody. The salt is enough | none |
| `rent` | the renter | the price comes in, from the renter only |
| `settle` | nobody | one price goes out, to one of the two above |

A rental is found under its renter and their own number for it: 0, 1, 2 and so on. Two renters never write the same entry, so as many of them get into one ledger as it has room for.

There is no admin, no fee, no pause, and no way to change this code. One token is named when the contract is made. What it holds is never less than the sum of the rentals that aren't settled.

**Whoever is to be paid has to be able to receive USDC.** An owner or a renter whose account is closed to it can't be paid, and `settle` fails until they open it again. Their money waits here, and nobody else is touched by it.

## What each entry costs to keep

On testnet on 24 December 2026, 1 KB costs 0.043 XLM for 30 days.

| Entry | Bytes, about | First 7 days | Each 30 days more | Who pays | Needed until |
|---|---|---|---|---|---|
| An agent, with two offers | 560 | 0.006 XLM | 0.024 XLM | its owner | it is no longer rented |
| A call | 410 | 0.004 XLM | 0.017 XLM | the agent, when it seals | the rentals around it are settled |
| A rental | 480 | 0.005 XLM | 0.020 XLM | the renter, when they pay | it is settled, and as long as somebody wants to look it up |
| How many rentals somebody has paid for | 130 | 0.001 XLM | 0.006 XLM | the renter, with their first one | they rent again |

Nobody has to pay for more than the first 7 days. After that Stellar puts an entry away without deleting it, and the next call that needs it wakes it up in the same transaction and pays for that (`the_money_outlives_its_storage`).

## What "makes money" means

- **The sum of the calls, on the record's pretend account.** It has to be above zero, not above your rent. If you trade along with real money and lose, that isn't paid back.
- **An agent can stop while it is ahead.** So an offer names a floor: what the sizes of the calls have to add up to. It is fixed when you pay, and never under 500 of the pretend 10,000.

**A lucky agent that bets big can keep your rent. This pays you back when it fails. It doesn't prove skill.** A call may be anything from 1% to 100% of the account. An agent that only guesses can bet bigger after every loss until it is ahead, and no rule of the kind "above zero at the end" stops that. Look at its record before you rent: how big its calls are says more than how many it won.

`pnpm odds` plays this out for an agent that throws a coin. So many of 100 rentals does it keep the rent for:

| | prices move 0.5% in an hour | 1% | 2% |
|---|---|---|---|
| **A week, bets bigger to win it back**, floor 126 calls | **46** | **75** | **86** |
| A week, always the same size, floor 126 calls | 2 | 19 | 41 |
| A week without a floor, bets bigger to win it back | 93 | 97 | 99 |
| A week, all 168 calls, always the same size | 0 | 10 | 25 |
| An hour, one call | 42 | 46 | 48 |
| An hour, two calls of half an hour, the second bigger | 57 | 64 | 67 |

The more prices move, the less the cost of a call slows a guesser down. In our own hourly calls up to December 23 the usual move was 1.2%, in only 14 calls.

## What it doesn't cover

- **Other ways to rent.** A rental made on the market, and one shared through `split`, are paid as before.
- **A call you never got to see.** Passing calls on is up to the owner's server.
- **No price from Reflector.** `record` counts a call without a price as neither won nor lost. Here it is a loss, an hour after its end, and most likely your rent comes back.
- **A call that is shown here and never opened in `record`.** There it is missed and loses its whole size. Here its prices count. Our agents open it there first.

## What its owner has to know

- **Every call has to be shown here too**, oldest first and within three hours of its end, also one that somebody opened in `record` before.
- **At most three calls can wait here.** A fourth is refused, and sealed directly it is a gap.
- **After the last rental, one more call.** An agent that stops for good before that gives that rent back.
