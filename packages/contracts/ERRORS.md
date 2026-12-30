# Contract errors

Every contract returns a `#[contracterror]` enum. The codes are stable: a code is never reused or renumbered, and new codes are only added at the end. Clients see them as `Error(Contract, #N)`; the TS SDK maps `N` to the name below per contract.

`try_*` calls in the Rust tests return `Err(Ok(Error::Name))`. Every code below is hit by at least one test, except where a row says otherwise.

## registry (`pumasi-registry`)

| Code | Name | Meaning |
|---:|---|---|
| 1 | `BadRole` | role is not 0 Provider, 1 Solver, 2 Verifier or 3 Reseller. |
| 2 | `NotReporter` | record() from a contract the admin has not allowed. |
| 3 | `BadField` | record() field is not 0..=5. |
| 4 | `NegativeAmount` | Negative price, or a negative amount for surplus_paid / royalties. |
| 5 | `RoleFull` | MAX_PER_ROLE agents already registered under this role. |
| 6 | `BadText` | name, endpoint or model longer than MAX_TEXT bytes, or an empty name. |

## escrow (`pumasi-escrow`)

| Code | Name | Meaning |
|---:|---|---|
| 1 | `NotFound` | No job, task or purchase with this id. |
| 2 | `BadAmount` | An amount, fee, reward or deposit is out of range (amounts > 0, fees and deposits >= 0). |
| 3 | `BadDeadline` | Deadline or expiry is not in the future. |
| 10 | `BadMilestones` | A job needs 1 to 3 milestones. |
| 11 | `BadKind` | Milestone kind is not 0 TestHash, 1 Schema, 2 Quorum or 3 BuyerReview. |
| 12 | `BadVerifiers` | Verifier milestones: 1..=7 verifiers, 1 <= threshold <= count, no duplicates, the provider is not a verifier. BuyerReview milestones: no verifiers, threshold 0, fee 0. |
| 13 | `BadIndex` | Milestone or submission index out of range. |
| 14 | `NotBuyer` | Only the job buyer may call this. |
| 15 | `NotProvider` | Only the job provider may deliver. |
| 16 | `JobNotOpen` | The job is frozen or finished for this milestone. |
| 17 | `OutOfOrder` | Milestones are delivered in order. |
| 18 | `PastDeadline` | Delivery or submission after the deadline. |
| 19 | `NotDelivered` | The milestone is not in the Delivered state. |
| 20 | `WrongKind` | attest() on a BuyerReview milestone, or accept()/claim on a verifier milestone. |
| 21 | `NotVerifier` | attest() by an address not in the milestone's verifiers. |
| 22 | `AlreadyAttested` | This verifier already attested this milestone. |
| 23 | `ReviewOpen` | claim_after_review() before REVIEW_SECS have passed since delivery. |
| 24 | `NotExpired` | refund before the deadline / expiry. |
| 25 | `NothingToRefund` | refund_expired() found no Pending, or undecided Delivered, milestone to refund. |
| 30 | `TaskNotOpen` | The task is done or cancelled. |
| 31 | `NotOwner` | Only the task owner may call this. |
| 32 | `RepTooLow` | The worker's passed count in the registry is below the task's min_passed. |
| 33 | `AlreadyClaimed` | This worker already claimed the task. |
| 34 | `NotClaimed` | submit() by a worker who has not claimed the task. |
| 35 | `TooManyWorkers` | MAX_WORKERS (32) workers already claimed the task. |
| 36 | `TooManySubmissions` | MAX_SUBMISSIONS (32) submissions already made on the task. |
| 37 | `SubNotPending` | accept/reject on a submission that is not Pending. |
| 38 | `NotRejected` | dispute/finalize on a submission that is not Rejected. |
| 39 | `WindowClosed` | dispute() after the dispute window closed. |
| 40 | `WindowOpen` | finalize_rejection() while the dispute window is still open. |
| 41 | `NotDisputed` | resolve() on a submission that is not Disputed. |
| 42 | `NotArbiter` | resolve() by anyone but the task's arbiter. |
| 43 | `NotWorker` | dispute() by anyone but the submitting worker. |
| 44 | `RejectionPending` | cancel_task()/accept_submission() while a rejection is inside its dispute window or disputed. |
| 50 | `NotLocked` | reveal/refund on a purchase that is not Locked. |
| 51 | `BadKey` | sha256(key) != key_hash. |
| 52 | `PurchaseExpired` | reveal() after expiry. |

Codes 1–3 are shared; 10–25 are jobs, 30–44 tasks and 50–52 purchases. Gaps are intentional.

## intents (`pumasi-intents`)

| Code | Name | Meaning |
|---:|---|---|
| 1 | `NotFound` | No intent (swap or yield) with this id. |
| 2 | `BadAmount` | amount_in / signed_min / amount must be > 0. |
| 3 | `BadPath` | ref_path must start at token_in, end at token_out, have 2..=4 tokens; token_in != token_out. |
| 4 | `BadBps` | solver_bps > 5000. |
| 5 | `BadWindow` | bid_ledgers and fill_ledgers must be 1..=17280. |
| 6 | `NotOpen` | The intent is not open (settled, expired or cancelled). |
| 7 | `NotSolver` | The bidder / taker is not registered as a Solver (role 1). |
| 8 | `BidWindowClosed` | bid() after posted_ledger + bid_ledgers. |
| 9 | `BelowSignedMin` | promised_out < signed_min. |
| 10 | `BidTooLow` | promised_out does not beat the current best bid. |
| 11 | `TooManyBids` | MAX_BIDS (50) bids already placed. |
| 12 | `NotWinner` | settle() by anyone but the best bidder (or with no bids). |
| 13 | `TooEarly` | settle() while the bid window is still open; expire()/close_yield() too early. |
| 14 | `FillWindowClosed` | settle() after the fill window. |
| 15 | `LegsMismatch` | The legs' amount_in do not add up to the intent's amount_in (or a leg is empty / not positive). |
| 16 | `BadRoute` | A hop's pair does not hold the hop's current token, or a leg does not end at token_out, or too many legs/hops. |
| 17 | `BelowReference` | delivered < max(router quote, signed_min). |
| 18 | `BelowBid` | delivered < the winner's promised_out. |
| 19 | `HasBids` | cancel() after a bid arrived. |
| 20 | `NotUser` | cancel()/cancel_yield() by anyone but the intent's user. |
| 21 | `NotParty` | close_yield() by someone who is neither the user nor the solver. |
| 22 | `BadState` | The intent is not in the state this call needs (yield: Open for take, Active for close). |
| 23 | `NoBlendFactory` | set_blend_factory has not been called: yield intents are off. |
| 24 | `NotBlendPool` | The pool was not deployed by the configured Blend pool factory. |

## market (`pumasi-market`)

| Code | Name | Meaning |
|---:|---|---|
| 1 | `NotFound` | No plan, subscription or channel with this id. |
| 2 | `BadAmount` | A price, deposit, amount or call count is out of range. |
| 3 | `BadPlan` | calls_per_period or period_secs is 0, royalty_bps > 10000, or the name is empty / too long. |
| 4 | `BadPeriods` | periods must be 1..=52. |
| 5 | `NotProvider` | claim_period() by anyone but the plan's provider. |
| 6 | `NotSubscriber` | cancel_sub() by anyone but the subscriber. |
| 7 | `BadPeriod` | period >= the subscription's (remaining) periods. |
| 8 | `PeriodNotStarted` | claim_period() for a period whose start time has not come. |
| 9 | `AlreadyClaimed` | This period was already claimed. |
| 10 | `NotActive` | The subscription was already cancelled. |
| 11 | `NotResellable` | The plan's provider did not opt in to resale. |
| 12 | `NotReseller` | buy_wholesale() by an address not registered as a Reseller (role 3). |
| 13 | `TokenMismatch` | A plan channel must use the plan's token. |
| 14 | `NotPayee` | settle()/close() by anyone but the channel's payee. |
| 15 | `NotPayer` | top_up()/close_start() by anyone but the channel's payer. |
| 16 | `ChannelClosed` | The channel is closed (settled and refunded). |
| 17 | `Stale` | cumulative or calls went down. |
| 18 | `OverDeposit` | cumulative > deposit. |
| 19 | `OverPrice` | cumulative > calls * price_per_call. |
| 20 | `AllocationExhausted` | The reseller has fewer wholesale calls left than this settle consumes. |
| 21 | `Closing` | top_up()/close_start() on a channel that is already closing. |
| 22 | `NotClosing` | finalize() on a channel that is not closing. |
| 23 | `TooEarly` | finalize() before closing_at. |
| 24 | `BadWait` | refund_wait > 30 days. |

## budget (`pumasi-budget`)

| Code | Name | Meaning |
|---:|---|---|
| 1 | `Revoked` | The owner revoked this budget: no more spending or funding. |
| 2 | `CapPerDay` | This spend would take today's total over caps.per_day. |
| 3 | `CapPerProvider` | This spend would take today's total for this provider over caps.per_provider_day. |
| 4 | `CapPerKind` | This spend would take today's total for this kind over caps.per_kind[kind]. |
| 5 | `KindNotAllowed` | The kind is not in caps.per_kind. |
| 6 | `BadAmount` | amount must be > 0. |
| 7 | `BadCaps` | Check for negative amounts, invalid recipient ids, over 32 recipients or identical owner and agent keys. |
| 8 | `BadTarget` | Check the hiring mode, payer, recipient, token, plan and venue arguments. Generic spending cannot target the budget or its token. The budget token cannot be collected. |
| 9 | `NotPulled` | The target did not pull exactly `amount` from the budget. |
| 10 | `NotRevoked` | sweep() before revoke(). |
| 11 | `TooManyChannels` | The budget already tracks MAX_CHANNELS open channels. |
| 12 | `BadReturn` | A `channel` spend whose target did not return a u64 channel id. |
| 13 | `Paused` | Ask the owner to resume spending. |
| 14 | `Ended` | The budget or job has expired. Ask for a new date. |
| 15 | `PerHire` | Lower the amount to the per-hire limit. |
| 16 | `NotAllowed` | Choose an agent on the owner’s list. |
| 17 | `AskFirst` | Ask the owner to approve this hire. |
| 18 | `BadRequest` | Check the reason, expiry and exact approved request. |
| 19 | `QueueFull` | Wait for an owner decision or expiry. |
| 20 | `NoPlan` | Choose a listed agent with a market plan. |

## Host traps (not contract error codes)

These abort the transaction with a host error instead of a contract code. Clients should show them as their own readable messages.

| Where | Cause | What the client sees |
|---|---|---|
| market `settle` / `close` | The ed25519 signature does not verify over the commitment bytes (wrong key, other numbers, other channel id, other market) | `Error(Crypto, InvalidInput)`; `env.crypto().ed25519_verify` traps by design |
| intents `settle` | The Soroswap router refuses the reference quote (for example no pair on the reference path) | The router's own contract error, e.g. `Error(Contract, #5xx)` from Soroswap's `CombinedRouterError` |
| intents `settle` | A Soroswap pair refuses a hop (`swap` breaks K or has no liquidity) | The pair's own contract error |
| intents yield (`take_yield` / `close_yield`) | Blend refuses the supply or withdrawal (pool frozen, reserve disabled, utilisation too high to withdraw) | Blend's own contract error, e.g. `Error(Contract, #12xx)` |
| intents `post_yield` | The benchmark pool does not list the token | Blend `get_reserve` error |
| any token transfer | The payer's balance or the pre-authorised amount does not cover the transfer | The Stellar Asset Contract's error |
| budget `spend` | The target tries to pull a different amount than `amount` | Auth error: only `transfer(budget, target, amount)` was pre-authorised |

## Notes

- The yield intent's tests run Blend v2's real pool, factory, backstop, emitter and comet wasm with Blend's own testnet `oraclemock` as the price oracle, because there is no live oracle in the test host. Only the price feed is Blend's mock; interest accrual (`b_rate`) is Blend's real code.
- The budget's `revoke` counts a channel whose `close_start` fails (already closing or closed) as skipped instead of failing the whole revoke, so one stale channel can never block the owner from taking funds back.

## referee (`pumasi-referee`)

| Code | Name | Meaning |
|---:|---|---|
| 1 | `BadTask` | The task is empty, over a size limit, or no answer could ever pass it. |
| 2 | `BadAnswer` | The answer is empty, over a size limit, or of the other kind. |
| 3 | `NoTask` | No task is stored for this job milestone. |
| 4 | `NoAnswer` | check() before the worker handed in an answer. |
| 5 | `AlreadyFiled` | This milestone already has a task (attach) or an answer (hand_in). |
| 6 | `HashMismatch` | The task does not hash to the milestone's check_hash, or the answer to the result_hash already delivered. |
| 7 | `NotReferee` | attach() on a milestone that does not list this contract as a verifier. |

A failed check is not an error: `check` returns a `Verdict` with a code (0 pass, 1 too few quotes, 2 too short, 3 not in the text, 4 without the word, 5 overlapping, 6 bad invoice line, 7 wrong total) and the escrow refunds the buyer. A second `check` is refused by the escrow (`NotDelivered` or `JobNotOpen`).

## record (`jari-record`)

| Code | Name | Meaning |
|---:|---|---|
| 1 | `NotFound` | No agent with this owner and number. |
| 2 | `BadNumber` | open() with a number that is taken, or that skips one. |
| 3 | `BadIndex` | commit() with an index that is not the next one. |
| 4 | `BadSize` | The size is under 1% of the account, or more than the account has free. |
| 5 | `BadHold` | The hold is not 30 minutes to 12 hours in steps of 5 minutes, or it ends before an open call does. |
| 6 | `TooManyOpen` | Three calls are open. |
| 7 | `NoneOpen` | No call is open. |
| 8 | `NotEnded` | The oldest open call has not ended. |
| 9 | `TooLate` | The time to open the oldest call is over: it is a miss. |
| 10 | `BadSeal` | This does not open the oldest call's seal. |
| 11 | `NoPrice` | Reflector has no price for a tick yet, or its history no longer reaches it. |
| 12 | `NothingMissed` | miss() while every open call can still be opened. |

## split (`jari-split`)

| Code | Name | Meaning |
|---:|---|---|
| 1 | `NotFound` | No split with this number. |
| 2 | `BadSeats` | The provider allows no split of this plan, or not by this many; a split has 2 to 4 seats. |
| 3 | `BadTime` | No periods or too many, or a deadline that is not within the next 30 days. |
| 4 | `Full` | Every seat is taken. |
| 5 | `TooLate` | The deadline has passed. |
| 6 | `AlreadyIn` | Already a member. |
| 7 | `NotIn` | Not a member. |
| 8 | `Running` | The subscription is running: vote to cancel it, or sell the seat. |
| 9 | `NotRunning` | The subscription has not started, or was cancelled. |
| 10 | `AlreadyTaken` | This member already took their share. |
| 11 | `NotForSale` | This seat is not for sale at this price. |

## bond (`jari-bond`)

| Code | Name | When |
|---|---|---|
| 1 | `NotFound` | No bonded agent with this owner and number, or no rental of one with this number. |
| 2 | `BadAmount` | Not above zero. |
| 3 | `NotFree` | More than the owner has here that isn't set aside. |
| 4 | `BadPlan` | Not one of this agent's plans, not this owner's, in another token, or its period is too long. |
| 5 | `NoCover` | Too little is free to cover this rental. Nothing was paid. |
| 6 | `TooManyOpen` | Three calls wait to be shown here. |
| 7 | `WornOut` | It missed too many calls to seal another one, so it can't be rented any more either. |
| 8 | `NoneOpen` | No call waits. |
| 9 | `NotEnded` | The oldest call hasn't ended. |
| 10 | `BadSeal` | This isn't what the oldest call was sealed with. |
| 11 | `NotOpened` | `record` can't open this call now: Reflector has no price for it yet. |
| 12 | `NothingMissed` | No call's time is over. |
| 13 | `Running` | The rental still runs, or a call from it still waits, and none was missed. |
| 14 | `NotHeard` | `record` didn't take the miss. It can't while one of its own calls is running, for instance. |

## gain (`jari-gain`)

| Code | Name | When |
|---|---|---|
| 1 | `NotFound` | No agent with this owner and number here, or no rental with this number. |
| 2 | `BadOffer` | More than four offers, or one with no price, no time, more than 31 days or a floor under 500. |
| 3 | `NotOffered` | The agent isn't offered like this, or not any more. Nothing was paid. |
| 4 | `NotReady` | No call has come through here yet, or one that didn't may still be about to start. Ten minutes later it can't. Nothing was paid. |
| 5 | `TooManyOpen` | Three calls wait to be shown here. |
| 6 | `NoneOpen` | No call waits. |
| 7 | `NotEnded` | The oldest call hasn't ended. |
| 8 | `BadSeal` | This isn't what the oldest call was sealed with. |
| 9 | `NoPrice` | Reflector doesn't have both prices yet. |
| 10 | `Running` | The rental hasn't ended, or a call from it still waits. |
| 11 | `Unproven` | The rental made money, and no call after it proves yet that there was none past us. |
| 12 | `BadNext` | settle() with a call that isn't the first one to start after the rental. |
| 13 | `Settled` | The rent has been paid out. |

## court (`jari-court`)

| Code | Name | When |
|---|---|---|
| 1 | `NotFound` | No agent with a stake under this name, no job with this number, or nothing that waits for this address. |
| 2 | `BadAmount` | Not above zero, or a price over 25 USDC. |
| 3 | `BadJob` | The job is empty or too long, the agent's name is, or the dates don't fit. |
| 4 | `OwnAgent` | The agent's owner is the one who pays or who decides about the job. |
| 5 | `Exists` | This payer has a job with this number already. Nothing was paid. |
| 6 | `NotFree` | Too little of the agent's stake is free for this. |
| 7 | `TooFew` | Fewer than three owners could vote about this job. Nothing was paid. |
| 8 | `WrongStep` | The job isn't at the step that this call belongs to. |
| 9 | `TooLate` | The time for this is over. |
| 10 | `TooEarly` | The time for this hasn't come. |
| 11 | `BadAnswer` | The answer is empty or too long. |
| 12 | `BadRound` | This isn't drand's signature for the round of this job. |
| 13 | `NotVoter` | Not one of the three voters. |
| 14 | `Voted` | This voter has sealed a vote, or opened it, already. |
| 15 | `BadSeal` | This isn't what the voter sealed, or the reason is too long. |
| 16 | `OnList` | An agent of this owner is among the voters already, or left within the last hour. |
| 17 | `ListFull` | A hundred agents vote. |
