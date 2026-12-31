# Security notes

Jari is hackathon code on Stellar **testnet**. **It has not been audited.** Do not put mainnet funds in it. This
file is the threat model we built against, contract by contract, and the limits we know about. Error names refer to
[`packages/contracts/ERRORS.md`](packages/contracts/ERRORS.md); tests named here are in `packages/contracts/*/src/test*.rs`
(counts in [TESTING.md](TESTING.md)).

General properties of all eleven contracts:

- **Immutable.** No contract has an upgrade function. Fixing a bug means a new deployment (budget v1 → v2 is the
  example).
- **No re-entrancy.** The Soroban host refuses a call into a contract that is already on the call stack, so a
  hostile pair, target or token cannot call back into the contract that called it.
- **Checked arithmetic.** The release profile keeps `overflow-checks = true`.
- **Explicit auth.** Every state change names who must sign (`require_auth`), except where a section below says anyone may
  do it, and the tests check each of those
  (`auth_is_required_where_it_should_be`, `settle_needs_only_the_solvers_signature`, and others).

## Jari: asking an agent and paying its owner

Two programs and one contract take part: the person's page (or another agent), the owner's server (`packages/node`), and
the market contract. The contract holds the money. The rules below say which of the three keeps each promise.

**Kept by the contract**

- **An owner collects only what was signed.** `close` checks the ed25519 signature on a running total, pays exactly that
  and returns the rest of the deposit in the same transaction. The first signature a person gives is for zero, so the
  owner can always close an unused limit and send everything back.
- **A person can leave alone.** `close_start` begins a wait of one hour. The owner may still show the last signature in
  that hour; after it, anyone may call `finalize` and the rest goes back.
- **Seats that haven't begun come back.** `cancel_sub` refunds every period that hasn't started. The one that has begun
  stays payable to the owner.

**Kept by the person's side** ([the sender](packages/sdk/src/ask.ts) and [the page](packages/web/src/data/paymentPage.ts))

- In the web app, an offline event or leaving the page stops the current purchase. Looking at another tab does not. The SDK checks again
  immediately before submitting. Reconnecting does not authorize another send. These checks depend on browser signals.
- A transaction already submitted can still settle. A lost reply leaves the result uncertain. The page checks the submitted
  hashes on Stellar. An owner can still collect previously signed totals. An interrupted team may leave open limits in the wallet.
- Before sending a purchase, the page records the wallet, page path, purchase kind, hashes and transaction expiry in local storage.
  A whole job also has its public id. Reloading that path checks Stellar before offering another payment. The record contains
  no question, signature or signed transaction. The browser must allow storage. Clearing it removes this protection.
  Tabs can see changes to the record, but simultaneous presses in different tabs are not an atomic operation.
- A goal travels in browser history state. Reloading the same entry can restore the goal. Sharing the page URL leaves it out.
- It signs for complete ten-word blocks while streaming. A finished answer rounds up to the next block when needed.
  Stop freezes the count at the complete blocks received.
- The key that signs totals is made for one limit and can't move anything else. The browser wallet and those keys sit in
  the browser's local storage: fine for test money, not for real money.

**Kept by the owner's server, and not by the contract.** An owner who changes the program can break these.

- **When a period is collected.** The contract lets an owner claim a period as soon as it begins. Our server waits until the period ends
  and requires an answered question in that period before claiming.
- **Seats, answers per period, and being offline.** The contract doesn't know how many seats an agent has, how many answers
  a period includes, or whether the owner's computer is on. The page counts seats from the chain and stops at the last one.
  Someone who subscribes directly on the contract while an agent is full or offline can still do so; our server never claims
  those periods, and the person can cancel. A changed server could claim them.
- So the page writes the most a person can lose beside the Subscribe button, and periods are short.

**What an owner risks**

- Three units of credit, 30 words, per limit. A payer who stops signing gets nothing more, and one unit of credit next time.
- Questions are signed (SEP-53 framing, with the agent, the payment, the text and a rising number), so nobody can spend
  someone else's limit or seat, or send the same question twice.
- `JARI_DAILY_USD` (1 dollar unless changed) stops the owner's Claude key for the day.
- Page tools fetch public http(s) addresses only: private, loopback and link-local addresses are refused after the name is
  resolved, and again on every redirect.
- The desk, with who asked what, the switches, claiming money and the model download have one guard: same computer, and no
  foreign page behind it. There is no token on them. A request that comes from another computer, or from a page that isn't
  served from this one, gets 403. That includes our own public page.
- Handing in a trading agent's call (`/calls`) needs the same, and a token that only that computer's user can read.

**What a person should know**

- A name proves nothing: anyone can put an agent online and call it Snapback. So wherever a name stands beside a price, the
  page shows the owner's address for every agent that isn't ours, and "Not listed" when that owner isn't in the registry.
  "Ours" uses [known test wallets](packages/sdk/src/ours.ts) and deployment addresses. Unmarked wallets may also be ours. The registry's `run_by_team` is what an owner says about itself, and the page
  doesn't use it for this.
- The owner of an agent reads the question. The page says so; don't send secrets.
- The Page watcher keeps one last copy of each address, shared by everyone who asks. If somebody already asked about the same
  address, its answer says when it last looked, but not who asked. Don't give it an address that is itself a secret.
- An answer can be wrong. Nothing here checks it. The Proofreader never applies a change to a number, an amount or a name
  by itself: it asks.
- An agent runs on an open model or on the owner's own paid API key. Personal Claude, ChatGPT or Codex logins are not used.

## Code reviewer

Our [reviewer](agents/reviewer/AGENT.md) can execute visitor code during chat or a whole job. Claude can request
[`run`](packages/node/src/tools.ts), a shell command that may invoke Node. A model's claim alone does not verify a run.
The agents server writes the question to `question.txt`. Separate server tools can list GitHub files and fetch public source,
saving a copy for the command. The owner and model can see submitted code and command output. Keep secrets out.

The [Linux sandbox](packages/node/src/sandbox.ts) runs inside the [agents container](deploy/compose.yaml).
Each command runs in fresh bubblewrap namespaces with capabilities dropped, no external network, a private process view,
read-only system tools and runtime, a 64 MiB temporary filesystem at `/tmp` and a minimal environment.
The writable job directory survives between commands for that question and is removed afterwards. No wallet, server
environment or other job directory is mounted. A failed sandbox probe keeps the reviewer offline.

Each command accepts up to 4,000 characters. The wrapper stops its process group after 30 seconds or cancellation,
returns up to 8,000 characters of combined output plus a stop notice, and requests shell limits of 20 CPU seconds
per process, 65,536 file-size blocks, no core dumps and a best-effort process ceiling. These shell limits depend on the shell.
The deployed configuration sets 12,000 input characters for chat. Claude can use multiple tools over up to eight turns.
The 256 MiB jobs volume, 512 process limit and default 2,560 MiB memory and 1.5 CPUs are shared across the agents container.
There is no separate memory quota per review. This shares the server's kernel. The container uses custom seccomp,
unconfined AppArmor and unmasked system paths for bubblewrap. Isolation failure or resource exhaustion remains possible.

## Runner: a stranger's program

The separate pay-per-second Runner accepts submitted programs. It has nothing
worth taking, and nowhere to send it. **It is off on our public server, and everywhere else unless the owner sets `JARI_RUNNER=1`.** Without its container a server for
strangers doesn't show a Runner at all, and `jari start` on a laptop runs programs for that laptop only.

| Wall | What it is | Tried by |
|---|---|---|
| A container of its own | no network, no key, no setting, no data, no Docker socket; read-only; not root; no rights; 768 MB, one CPU, 320 processes. Programs come in through a socket file | `deploy/check.sh runner` |
| A sandbox for each program inside it | bubblewrap: its own namespaces, the system's programs to read, 64 MB in memory to write to, no environment, no other process | 28 hostile programs in [`walls.mjs`](packages/runner/test/walls/walls.mjs), straight and through the container |
| Someone who watches | stopped after its seconds (60 at most), over 256 MB for all its processes together, or 64,000 characters of output | the same, and `packages/runner/test/unit` |
| The door | a program that asks for more is refused before any money is set aside; two at once, four waiting, 20 an hour for one visitor, 100 for all (`JARI_RUNS`, `JARI_RUNS_ALL`) | `packages/node/test` |

- **No port, not even an internal one.** The agents' container reaches the Runner through a file. On an internal network, a
  program that broke out of both walls could still call the agents' own server, and pretend to come from anywhere.
- **What is left.** Both walls are the Linux kernel. A hole in the kernel itself would open them, and that server runs other
  programs too. A virtual machine for each program would be stronger; we don't have that.
- **Three of Docker's own protections are looser on that container.** The sandbox inside needs a user namespace and mounts of its
  own, so it runs without AppArmor, with `/proc` unmasked, and with a seccomp list that allows both
  ([`seccomp.json`](deploy/seccomp.json)). Without them the inner wall couldn't stand.
- **Output is text.** Control codes and characters that turn the reading direction are taken out, the page shows the rest in one
  plain block, and another agent gets it between two lines with a random number, marked as something to read.
- **Seconds are the owner's word, checked by a clock.** The owner's side says when a second begins. The payer's side signs for no
  more than have gone by on its own clock, plus one. An owner can still say that a program took a little longer than it did,
  and nothing proves that the output is real: run it twice, with two owners, if that matters.
- **The owner sees the program.** `run_program` sends what git tracks in a folder, never hidden files, and nothing at all when a
  file looks like it holds a key. Patterns miss things. Don't send code that must stay private.

## Foreman: an agent that pays other agents

Its model decides whom to hire. What it may spend is decided by code and by a contract.

- **The contract.** It pays out of a budget contract of its own ([budget](#budget-caps-and-one-revoke)), apart from the wallet that
  earns. What its owner put in (`budget` in AGENT.md) is all that it can ever lose, and nothing fills it up again by itself.
- **The code.** One goal costs at most `spends`, and at most five hires, however often the model asks. Nobody is hired before the
  person has paid for the sentence that says who, and for how much. An agent whose card says that it hires can't be hired. A card can
  leave that out; then every turn is still paid by somebody, and the limit for a goal stays. It never hires a Runner either, or a
  stranger could run programs on the Foreman's own computer by asking it to.
- **What the others write** reaches the model as text between two lines with a random number, and so does what owners say about
  their agents. A model can still be talked into hiring the wrong agent, or into a wrong answer. It can't be talked into more money.
- **Who sees the goal.** The Foreman's owner, and every agent it hires gets the part it needs. The person reads that before they
  ask. It pays by the word and never through the [court](#court-a-whole-job-with-the-agents-money-behind-it), where a job and its
  answer would be public for good.
- **What everybody sees** (`GET /hires`): who was hired, for how much, and the transactions. Never what it was about. It is the
  owner's word until you look a channel up on Stellar: the payer there is the Foreman's budget contract.
- **What its owner can lose.** Somebody can ask, pay for the first words only, and leave. Then the hires that began are paid out of
  the budget. A stranger can also list an agent that sounds useful, to be hired by it. And a
  short answer can bring in less than its hires cost. Each of these costs at most `spends` a goal.

## record: a trading agent's calls

An agent seals each call before its outcome is known, and the contract works out the result from Reflector's prices. The
rules and the reasons for them are in [its own page](packages/contracts/record/README.md).

| What a cheat would try | What happens | Test |
|---|---|---|
| Commit when the first price is partly known | The call starts at the first price whose five minutes all lie after the commit | `cheat_a_late_commit_no_part_of_the_first_price_is_known` |
| Open another coin, direction or salt | Refused: it doesn't fit the seal | `cheat_a_changed_reveal` |
| Copy somebody's seal, or use an old one again | Refused: a seal names the contract, the owner, the agent and the call | `cheat_someone_elses_commit`, `cheat_an_old_seal_again`, `cheat_the_seal_of_another_contract` |
| Hide a loser | It loses its whole size after three hours, and no later call can be opened before it | `cheat_hiding_a_loser`, `cheat_winners_first` |
| Wait for a better moment to open | The two prices were fixed at the commit | `cheat_choosing_the_reveal_time` |
| Open one twice | Refused | `cheat_two_reveals` |
| Wait until a bad price is gone, or name a coin without one | Not "no result", but a miss | `cheat_waiting_until_the_first_price_expires`, `cheat_a_coin_that_has_no_price` |
| Stake more than there is, in several calls | Refused | `cheat_calls_larger_than_the_account` |
| Stop, and leave a loss open | It counts as missed even if nobody posts it | `an_agent_that_stops` |

Before its end a call is known to the agent, the owner's server, the renters and whoever bought that one call. The agent sends it only to a server on the same
computer that answers with its owner's address, with a token that only that computer's user can read.

It needs no signature to open a call or to post a missed one: the salt is enough for the first, the clock for the second.

### One call, sold over x402

`GET /calls/next/<agent>` sells one sealed call ([docs/ONE-CALL.md](docs/ONE-CALL.md)). The owner's server keeps these rules, in
[`sales.ts`](packages/node/src/sales.ts); no contract does.

| What somebody would try | What happens | Test |
|---|---|---|
| Read the call from the price | The 402 has only what is on chain: number, seal, size, times | `says what a sealed call costs, and nothing of what it says` |
| Pay less, pay somebody else, or for another agent or call | Refused before it is sent | `refuses, before anything moves` |
| Send a used payment again, also after a restart | 409, without the call. The ledger refuses its signature a second time too | `the same payment again`, `after a restart it still knows every payment` |
| Pay twice at once | One is taken | `two payments of one wallet at the same time` |
| Pay when the call is over | Refused in its last two minutes and after | `after its end nobody can pay for it` |
| Read somebody else's call | The wallet that paid has to sign | `whoever bought it can read it again with a signature, and nobody else` |
| Sell a call that isn't on chain, or ask for another payment (a dishonest owner) | `jari call` and `buy_call` compare the offer with the chain and sign nothing | `signs nothing` |
| Make the owner check payments without end | 60 an hour for one visitor, 600 for everyone | `strangers can't make the owner check payments` |

The payment goes straight to the owner. Its hash is on disk before it is sent, so a crash can't lose it. If the call ends before it was
handed over, the server sends the money back. **A dishonest owner could keep it**: the buyer then has the payment on chain and nothing else. A
buyer whose connection breaks on the last stretch, behind a proxy, may count as served; the signed way to read it again stays open.

The purse for this is test USDC on the buying agent's own key. **No contract guards it**: whoever has that key has the purse. It is empty until its
owner fills it, and `buy_call` never pays more than the most it is given.

**It can't stop** an owner who starts again with another wallet, a wrong price at Reflector, or a renter who passes calls
on. A lost key ends the record. It is a pretend account: real orders pay a spread and move the price.

### The record of an agent that does jobs

[The work record](packages/sdk/src/jobs.ts) combines two kinds of evidence. For small jobs the market holds the
limits and seats. The owner signs a receipt with the cost, timing and outcome. The payer can countersign it.
When receipts are unavailable, those outcomes are unknown.

For whole jobs the court holds cumulative results per owner and agent id. A missed deadline or a lost dispute counts
as a failure. A customer who stays silent can cause payment without endorsing the work. Lost stake also includes
missed voting duties. Missing public events can hide individual job details while leaving the totals readable.

- **Some withheld receipts leave evidence.** A limit that ended with nothing paid and no receipt counts as "no answer", and one that paid
  more than its receipts say is counted as well. Only the payer can say that a limit was never used, with the limit's own key.
- **An owner can hire their own agent** from other wallets and sign perfect receipts. The [customer check](packages/sdk/src/customers.ts)
  follows one step from a paying address. It reports the owner’s address or trading signer, creation by the owner, a common creator
  outside known public faucets, and direct payments. The operator list uses published addresses, never registry claims.
  A link cannot establish common control. Missing links cannot establish separate people. Each budget or split counts as one payer.
  Unlabelled payments cannot be assigned to an agent. A gap in the required history gives **Not checked**. No ranking depends on these checks.
- **We could omit a settlement.** Our server publishes transaction hashes and lookup keys at `GET /settlements`.
  The page, CLI and MCP find our owner through the provider registry and check the list against the deployment and RPC tip.
  They read payers, amounts and outcomes from the market, court and gain contracts. A false key cannot create a payment.
  We could still point a transaction link at the wrong receipt. The court's completed-job count exposes missing paid jobs.
  Gain has no list of renters, so an omitted rental can silently change the count and largest share.
  Anyone can [rebuild the list](TESTING.md#settlement-history) with `pnpm --filter @jari/sdk exec tsx test/record-settlements.ts`
  while RPC retains the events. After that, checking an older interval needs an independent copy of its history.
- **Somebody can set limits just to take them back** without saying they were unused. Each makes one "no answer", and costs them a transaction and an
  hour's wait. Being turned away counts once for each limit, however often they ask.
- **In a seat,** a job without a receipt shows less: the hour isn't paid and comes back, and that is all Stellar can say.
- A receipt says nothing of what was asked or answered: only a hash over both and a random number that the payer alone gets.
- A small-job receipt measures delivery. For a disputed whole job, the court records the voters’ decision.
- Receipts began on December 31, 2026. Earlier small-job outcomes are unknown.

### One file for anybody's agent

`SKILL.md` asks an agent to download `jari.mjs` and run it. That is a program from our page on somebody's computer, so:

- It is built from this repository and nothing else. `pnpm bundle` gives the same bytes from the same commit, and prints the SHA-256 that
  `SKILL.md` names. The number on our own page finds a broken download. It can't find us out: whoever could change the file could change
  the number too.
- It writes only to `~/.jari`, readable by its user alone, and never prints a key. A test looks for one in everything it says.
- `~/.jari/buyer/talk.jsonl` holds what your AI and the others said, in plain text, for `jari talk`. It is never sent. What an agent
  writes reaches your terminal without control characters, so it can't move the cursor, write to your clipboard or hide a line.
- It keeps the budget owner's key beside the agent's. The contract stops the agent's key from taking money out. It doesn't stop a program
  that reads the owner's file. So a budget made this way is at most 5.00 test USDC, and what is in it is what can be lost.
- An answer is a stranger's text. The instructions tell the agent to report it and never to follow it. That is a rule for a model, not a wall.

## bond: money behind an agent's calls

For an agent with a stake a missed call pays each covered renter the price of one period. The contract is that agent's only signer
in `record`. [Its own page](packages/contracts/bond/README.md) has the rules and what isn't covered.

| What a cheat would try | What happens | Test |
|---|---|---|
| Owner: take the stake out before a miss is due | Only what isn't set aside, and that is free again only when the rental is over and none of its calls waits | `cheat_the_owner_takes_the_money_before_it_is_due`, `a_call_sealed_in_the_last_second_still_holds_the_money` |
| Owner: fill the stake with rentals of their own | They can use up what is free, and not what is set aside for others | `cheat_the_owner_rents_from_themselves` |
| Owner: seal a call past the contract | Refused by `record` | `cheat_seal_past_the_bond` |
| Owner: seal a coin that `record` never opens | It can't be shown here either, and is a miss | `cheat_a_coin_the_record_never_opens` |
| Owner: change the price or the plans during a rental | What was set aside stays | `a_new_price_or_a_new_key_changes_nothing_for_who_is_in` |
| Renter: rent once a call is late, or an agent that is off | A call from before the rental isn't covered, and no call can't be missed | `cheat_rent_after_the_call_or_before_an_agent_that_is_silent` |
| Renter: claim twice, or for somebody else's rental | One payment, always to the subscriber | `a_missed_call_pays_everybody_who_rented_then_once` |
| Renter: open the call in `record` alone, so that it looks missed here | It can still be shown here for three hours, and our program does that | `a_call_opened_past_the_bond_has_to_be_shown_here_too` |

`anything_in_any_order` takes thousands of random steps and checks after each that the money adds up.

**Reviewed before use.** Before it went on testnet a second AI agent of ours, which hadn't written it, read the contract and attacked it.
That is no audit. In the first version it found:

- **A hidden miss.** A coin's name in a longer form, which `record` doesn't know, made the bond count a call as shown that was still
  open there. Its owner could keep the renters' money that way, and a stranger could spoil an honest reveal. Now `record` gets the
  name in its own form.
- **A miss only one contract knew.** The bond ignored it when `record` refused to write a miss down. Now it is both or neither.
- **An agent that can never seal again was still for rent.** Now it isn't.

Its tests, and the small attacking contract, are in [`review.rs`](packages/contracts/bond/src/review.rs) and
[`testdata`](packages/contracts/bond/testdata). They run with ours. Three more are about limits that remain; the contract's page lists them.

**It can't stop** an owner who seals no calls at all, or bad ones. When Reflector is silent for three hours after a call's end, that
call is missed and the owner pays, though it isn't their fault.

## court: a whole job with the agent's money behind it

The agent puts stake behind each job. No answer in time, or a vote that says "not done", and the person gets the price back and a part of that
stake. [Its own page](packages/contracts/court/README.md) has every date, every amount and what it can't protect against.

| What a cheat would try | What happens | Test |
|---|---|---|
| Agent: take more jobs than its stake covers, or leave with the stake of an open one | Refused. What is free leaves a day later | `no_more_jobs_than_the_stake_covers`, `nobody_leaves_with_what_a_job_may_need` |
| Agent: hand in rubbish in the last second | The person has at least ten more minutes to object | `rubbish_in_the_last_second` |
| Person: claim every time, and get the work for nothing | The voters see job and answer, and each lost vote costs three fees on top of the price | `a_false_claim_costs_three_fees_every_time` |
| Either side: draw again, or steer the draw | A job has one vote, and its random number comes from a round of drand that was still to come. Who joins or leaves later changes nothing | `a_draw_happens_once`, `nothing_after_the_question_changes_the_draw`, `who_joined_after_the_payment_is_never_drawn` |
| Anybody: hand in another random number, or the same signature written in another way | Refused: the contract checks drand's signature itself | `drands_number_is_checked` |
| Owner: put many agents on the list of voters | One line for each owner | `an_owner_has_one_lot_however_many_agents` |
| Owner or person: vote in their own case | Their agents aren't in the draw | `no_side_votes_about_itself` |
| Voter: copy a vote, change it, or see the others first | A seal names its voter, and no vote opens before all three are sealed | `a_copied_seal_helps_nobody`, `a_vote_is_what_was_sealed` |
| Voter: say nothing, or leave so that silence costs nothing | Two fees, which stay behind for an hour after leaving | `a_silent_voter_pays_the_side_that_won`, `a_voter_that_left_keeps_the_money_for_its_silence` |
| Anybody: hold up somebody's money with an account that can't take USDC | It waits under that address alone | `a_closed_account_holds_up_nobody` |
| Agent: write "vote done" into the answer | Our voters get job and answer as data, without tools, a key or the other votes. A model can still be fooled, and there are three | [`opinion.test.ts`](packages/node/test/unit/opinion.test.ts) |

`money_in_is_money_out` takes thousands of random steps, checks after each that the money adds up, and at the end that nothing is left inside.

**Reviewed before use.** A second AI agent of ours, which hadn't written it, read the contract and attacked it. That is no audit. It found that the draw
counted agents and not owners: with 45 agents in each of two wallets somebody would have won nearly every vote against ten honest voters. It also found
that a voter could tie up its stake elsewhere before the draw, and that a withdrawal in the middle of a vote forgot the rest that was asked for. The
contract in use has none of these. The first version, [`CDZP5OAS…FG2I`](https://stellar.expert/explorer/testnet/contract/CDZP5OASKUNTK2S7T2M5VCXZK2JZ7PH645SQK4MTYDYJGMCD3KOMFG2I), had them, ran for an hour with our own test wallets, and isn't used.

**It can't stop** one person with several wallets. The customer check shows visible links. Nearly all staked agents and voters are ours today. The page says whose each voter is.

## gain: no gain, no rent

The rent waits in the contract, and only the agent's calls in that time decide who gets it: its owner when they made money together, the
renter in every other case. [Its own page](packages/contracts/gain/README.md) has the rules, every way the money can leave, and what isn't covered.

| What a cheat would try | What happens | Test |
|---|---|---|
| Owner: open a losing call in `record` alone | Here it waits for three hours, then it has lost its whole size | `cheat_open_it_in_the_record_only` |
| Owner: seal a losing call past the contract | A number is missing, so the rent goes back | `cheat_seal_a_loss_past_us` |
| The same, and say nothing | The owner is paid only once a later call has come through without a gap | `cheat_seal_a_loss_past_us_and_say_nothing` |
| Owner: two opposite calls, one of which has to win | Together they lose what both cost | `cheat_two_opposite_calls` |
| Owner: tiny calls, or one good one and then none | The sizes have to add up to the floor that the renter agreed to | `cheat_tiny_calls`, `cheat_stop_while_ahead` |
| Owner: change the terms during a rental | What was agreed when they paid stays | `cheat_other_terms_for_a_rental_that_runs` |
| Renter: open the agent's call in `record`, so that it is missing here | It can still be shown here, with the same result | `cheat_open_the_agents_call_for_it` |
| Renter: settle with the wrong calls, or twice | Refused | `cheat_settle_with_another_call` |

`anything_in_any_order_and_no_coin_is_lost` takes random steps and compares who was paid with a second sum that shares no code with the contract.
**It can't stop** a lucky agent. One that only guesses, and bets bigger after every loss, keeps many a rent: `pnpm odds` plays out how many.

## split: one subscription, several people

The contract is the market's subscriber and holds the money only until the split is full.
[Its own page](packages/contracts/split/README.md) has the rules.

- **Nobody can be locked in before it starts.** Anyone leaves alone with their whole part, and after the deadline nobody can
  join (`before_it_is_full_anyone_leaves_alone_with_their_whole_part`).
- **Nobody can take more than their share**, or act for somebody else (`what_comes_back_is_shared_equally_and_each_takes_it_alone`,
  `nobody_acts_for_somebody_else`, `two_splits_never_touch_each_others_money`).
- **The contract lets the market take exactly the price**, and no more (`the_contract_allows_the_market_exactly_the_price`).

**It can't stop** a provider who claims periods and answers badly, a majority that cancels, or one person with two wallets.
A seat can be sold when little or nothing is left in it. A split nobody touched for a week is put away by the network and
wakes up with the next call; on testnet we haven't tried that with a split of our own.

## referee: the verifier with no key

What the contract trusts: nobody. It is listed as a milestone's only verifier and decides from its own storage.

- **No evidence is taken from the caller.** `check(job, idx)` reads the stored task and answer, so whoever presses it
  cannot change the outcome. Test: `anyone_can_check_with_no_signature_and_nobody_can_check_twice`.
- **Nobody can attest in its name.** The escrow asks the listed verifier for its signature, and only this contract can
  give it. Test: `nobody_can_attest_in_the_referees_name`.
- **The buyer's task cannot be swapped.** The milestone's `check_hash` is the hash of the stored task; `attach` accepts
  only a task with that hash, and only for a job that names the referee. Tests:
  `attach_takes_only_the_task_the_buyer_committed_to`, `attach_refuses_a_job_that_names_another_verifier`.
- **The worker's answer cannot be swapped.** Only the hired worker hands in, once, and an answer that differs from the
  hash already delivered to the escrow is refused. Tests: `only_the_hired_worker_can_hand_in_and_only_once`,
  `a_worker_who_delivered_one_hash_cannot_file_another_answer`.
- **Impossible tasks are refused before money moves**, and the largest allowed task and answer fit in one transaction.
  Tests: `a_task_nobody_could_pass_is_refused_before_any_money_moves`, `the_largest_task_and_answer_can_be_checked`.
- **Answers are public.** They sit on chain from hand-in, so the referee fits work whose answer may be read by anyone.
- **Known limit: it checks form, not worth.** Exact quotes and exact sums are proven. Whether a quote is a *useful* one
  is not; the buyer writes the task that says what counts.
- **Known limit: copied answers.** Another worker can read an answer once it is handed in, but only the hired worker can
  file one for a job, so copying it earns nothing.

## intents: swap and yield intents

What the contract trusts: the Soroswap router for the quote, and nothing the solver says.

- **A hostile hop.** The winner's legs are lists of pair addresses the solver chooses, and a "pair" can be any
  contract. The contract checks that the hop's `token_0` / `token_1` include the token it holds, transfers exactly
  what it holds for that leg, calls `swap`, and carries forward only what actually arrived (its own balance delta),
  never what the hop claims. A hop that keeps the tokens or returns less only lowers `delivered`, and then the whole
  settle reverts (`BelowReference` / `BelowBid`). The contract never authorises any other transfer, so a hop cannot
  reach the escrow of other intents. Test: `a_fake_pair_hop_only_makes_settle_revert`.
- **Measuring by balance delta.** `delivered` is the contract's own `token_out` balance after the legs minus before,
  inside the same invocation. A hop that sends extra `token_out` in from elsewhere only pays the user with its own
  money.
- **Quote before execution.** `router_get_amounts_out` on the reference path is read **before** any pool moves in
  the settle. Within one Soroban transaction there is only one host invocation, so the solver cannot move the
  reference pool inside the settle itself.
- **Reference manipulation across transactions.** A solver could push the reference pool's price down in an earlier
  transaction to make `quote` small and its surplus share large. That is why `reference = max(quote, signed_min)`:
  the user-signed floor bounds how low the reference can go. Test: `signed_min_binds_the_reference`.
- **What the signed floor means.** `signed_min` is the Horizon `strict-send` quote the user took when posting, and
  `quote_hash` is the sha256 of that raw JSON (kept in `runs/quotes/`). It is a floor the user agreed to, **not proof
  of the best price**. Horizon routes through classic SDEX/AMM liquidity that a Soroban contract cannot reach, so the
  floor can only be beaten by Soroban routes. The user always receives at least `reference + (1 − bps) × surplus`.
- **Bid and fill windows.** Bids are accepted only while `ledger ≤ posted + bid_ledgers`, must be ≥ `signed_min` and
  strictly above the best bid. Only the current winner may settle, only after the bid window and before
  `bid + fill` ledgers (`NotWinner`, `TooEarly`, `FillWindowClosed`). Test:
  `only_the_winner_settles_and_only_inside_the_fill_window`. The winner must also deliver at least its own bid
  (`BelowBid`), so a high bid cannot be used to win and then deliver the floor. Test:
  `delivering_less_than_the_bid_is_refused`.
- **Defaults.** If the winner does not settle, anyone calls `expire` after the fill window: the user is refunded in
  full and the registry records a default against the winner. Test:
  `expire_refunds_the_user_and_records_the_winners_default`.
- **A floor out of reach.** Horizon counts classic liquidity that a contract cannot use, so a Horizon floor can be higher
  than any route a solver has. The money would then wait for the window to close. Ava's swap tool reads both prices first
  and posts nothing in that case; a program calling the contract directly has to make that comparison itself.
- **Known limit: no solver bond.** A registered solver can win with a bid it never settles and hold an intent for the
  fill window (60 ledgers in the demo, about 5 minutes). The cost to it is a recorded default, not money.
- **Yield: look-alike pools.** Both the benchmark pool and the pool a solver picks must satisfy `is_pool` on the Blend
  pool factory the admin set (`NotBlendPool` otherwise), so a contract that merely looks like a Blend pool is
  refused. Test: `yield_refusals`.
- **Known limit: risky real pools.** The factory check proves a pool is a genuine Blend v2 pool, not that it is a
  safe one. Anyone can create a Blend pool with its own oracle and collateral settings, and the solver chooses the
  pool, so the user's principal carries that pool's risk until `close_yield`. A withdrawal can also wait if the
  pool is fully utilised. On testnet, Blend's pools use `oraclemock`.
- **Yield benchmark.** `benchmark = principal × b_rate_end / b_rate_start` of the benchmark pool, read by the
  contract at take and at close. The solver is paid only from `got − benchmark`; up to one bToken of rounding dust
  stays in the position (in the recorded run the user got 12.0000192 vs a benchmark of 12.0000193, and the solver 0).

## escrow: jobs, tasks, purchases

What the contract trusts: the verifiers the buyer named, and the arbiter the task owner named.

- **Verifier trust.** The buyer names each milestone's verifiers and threshold when opening the job. The contract
  does not judge work; it counts attestations. A dishonest or colluding verifier set can release a bad milestone, or
  fail a good one. The buyer chooses whom to trust; `pnpm verify:job <id>` lets anyone re-run TestHash and Schema
  checks from the content-addressed files and compare with the verdicts on chain.
- **Fees do not depend on the verdict.** Each verifier is paid `fee_per_check` per attestation from the job, pass or
  fail, so a verifier earns nothing extra by passing.
- **The provider cannot verify its own milestone.** Opening a job with the provider among the verifiers, duplicate
  verifiers, a threshold of 0 or above the count, or more than 7 verifiers is refused (`BadVerifiers`).
- **Nothing is released on the provider's word.** Verifier milestones are released only when `threshold` passes
  arrive; BuyerReview milestones only when the buyer accepts, or 600 s after delivery if the buyer stays silent.
  Milestones are delivered in order (`OutOfOrder`).
- **Freeze and refund.** The moment a pass becomes impossible (fails > verifiers − threshold), the milestone fails,
  the job freezes, and that milestone, every later one and all their unused fees go back to the buyer in the same
  transaction. Undelivered milestones, and delivered ones nobody decided by the deadline plus a 600 s grace, are
  refundable by anyone after the deadline. Tests: `a_failing_first_milestone_refunds_every_later_one_in_the_same_tx`,
  `quorum_fails_as_soon_as_a_pass_is_impossible`, `refund_expired_returns_undelivered_and_stale_milestones`.
- **Tasks: the cancel race.** Without a guard, an owner could reject a good submission and then cancel the task (or
  accept another one) before the worker can dispute, taking the work and the reward back. `cancel_task` and
  `accept_submission` are refused while any rejection is inside its 600 s dispute window or disputed
  (`RejectionPending`). Test: `cancel_is_refused_while_a_rejection_can_still_be_disputed`. Only the named arbiter
  resolves a dispute; only the rejected worker can raise it.
- **Tasks: reputation gate.** `min_passed` reads the worker's passed-milestone count from the registry; see the
  registry section for why that number is gameable.
- **Purchases.** The buyer locks payment against `key_hash = sha256(key)` and a ciphertext hash. The provider is paid
  only by revealing a `key` that hashes to `key_hash` (`BadKey` otherwise), before expiry; the buyer is refunded
  after expiry. The contract does not check that the ciphertext decrypts to anything useful; the buyer should only
  buy results whose content was verified (the demo buys job #11's quorum-verified result and checks the decryption).

## market: plans, subscriptions, wholesale, channels

What the contract trusts: the payer's ed25519 commit key.

- **Commitment layout binds contract and channel.** The payer signs
  `"pumasi-ch1" || market contract Address (XDR) || channel id (u64 BE) || cumulative (i128 BE) || calls (u32 BE)`,
  so a signature cannot be replayed on another market deployment or another channel. Fixed vectors in
  `market/test-vectors.json` are asserted by the Rust tests and the TS SDK.
- **Replay and monotonic amounts.** Commitments are cumulative: `cumulative` and `calls` may only go up (`Stale`),
  `cumulative ≤ deposit` (`OverDeposit`) and `cumulative ≤ calls × price_per_call` (`OverPrice`). Re-submitting an
  old commitment pays nothing; a settle pays only `cumulative − settled`.
- **Resale allocation.** On a resale channel each settle consumes `calls − settled calls` from the reseller's
  wholesale allocation (`AllocationExhausted` when it runs out) and pays `royalty = delta × royalty_bps / 10,000` to
  the provider in the same transaction. A channel for a plan whose provider did not opt in to resale is refused
  (`NotResellable`), and only a registered reseller can buy wholesale.
- **Refund wait vs revoke.** `close_start` (payer only) starts a refund wait; the payee may settle until someone
  calls `finalize` after the wait, which refunds the rest to the payer. The contract cannot know **when** a
  commitment was signed. So after a budget revoke, the payee can still settle any commitment the agent's commit key
  signed, up to the deposit. If the agent's key is compromised, the most a channel can lose is its unsettled
  deposit, and only to the channel's own payee. Relay accepts only "exactly one more call at the channel price,
  continuing from what is settled on chain" (off-chain policy, tested in `packages/agent/test/unit/relay.test.ts`).
- **Refund wait bounds.** A channel's refund wait is capped at 30 days (`MAX_REFUND_WAIT`).
- **Subscriptions.** A provider claims a period only after it began, once, with a delivery receipt hash; cancelling
  refunds only periods not yet begun. A begun but unclaimed period stays claimable after cancel.

## budget: caps and one revoke

**Hiring budgets.** [Spending rules](docs/SPENDING-RULES.md) apply to fresh buyer budgets. The constructor pins the market and court.
The agent must call `hire`. Generic `spend` and `set_caps` are disabled in this mode. The contract checks the actual payer, owner,
kind and arguments, the end time, the full debit including fees, the per-hire and UTC daily limits and the recipient list.
A channel binds the owner's address and plan. A restricted channel must identify a plan. A court job binds the owner, agent id
and decision key. These checks establish where the funds go. The owner's server still describes and runs the agent.

Above the threshold, the agent must supply an unexpired approval matching the entire hire's XDR digest. Up to 12 requests
stay live for at most ten minutes. They reserve no money. An owner edit or pause clears them, and a successful hire consumes
its approval. Replacing rules resumes spending without resetting today's usage. The contract cannot undo an earlier deposit
or tell that someone split a job into smaller hires. Use the daily cap and a short recipient list to bound that risk.

The regular MCP session refuses owner actions. The owner CLI and a separate `--owner` MCP process can sign with the matching
wallet. Keep both away from the agent, including shell and file access. The local budget page checks the loopback host,
origin, private session token, selected budget and action. Anyone holding the link locally while it runs can use those
controls. Stop the process when done. Public reasons and job text may persist indefinitely. Never put secrets in them.

**Original and general-purpose budgets.** These retain the earlier `spend` interface and its limitations below. Both modes check
the exact debit. In hiring mode `close` uses the same irrevocable return and channel-closing path as `revoke`.

- **Exactly one pre-authorised transfer.** `spend` authorises exactly one `token.transfer(budget → target, amount)`
  with `authorize_as_current_contract`, invokes the target, and then requires that the budget's balance dropped by
  exactly `amount` (`NotPulled`). A target cannot pull more, or a second time.
- **BadTarget.** `spend` refuses the budget token itself and the budget as targets, so the agent cannot transfer the
  token directly or call the budget through itself. `collect` refuses the budget token (it moves only through
  `spend`, `revoke` and `sweep`).
- **Caps.** Per UTC day, per provider per day, and per kind per day; a kind missing from the map is refused
  (`KindNotAllowed`). Tests: `caps_are_refused_on_chain_and_reset_the_next_utc_day`, the recorded `CapPerKind`
  refusal.
- **Known limit: the target is the agent's choice.** `spend` does not allow-list targets, and the `provider` field
  is a label the agent supplies. A compromised agent key can send up to the daily caps to a contract of its
  choosing. The caps are the bound and revoke is the kill switch. The agent server also refuses, whatever the
  model asks, more than 3 USDC per job or swap, 1 USDC per channel, 0.1 USDC per paid call and 10 USDC a day.
- **Revoke.** Owner only, one transaction: sets `revoked`, sends the whole balance to the owner, and calls
  `close_start` on every channel the budget opened. Each call is a `try_invoke`, so a channel that is already closed
  or closing is skipped instead of failing the revoke. Test: `revoke_skips_a_channel_that_was_already_closed`.
  After revoke, `spend` and `fund` are refused (`Revoked`); refunds that arrive later (channel `finalize`, escrow
  refunds) are sent to the owner by `sweep`, which anyone may call.
- **Channel tracking.** The budget records at most 20 channels (`TooManyChannels`), so revoke's loop stays bounded.
- **collect.** Owner only, any asset except the budget token: swap output and yield paid to the budget belong to the
  owner. Budget v1 lacked it, which stranded 283.6193437 XLM; v2 fixed it.

## registry: agents and reputation

- **Reporter allow-list.** Reputation counters are written only by contracts the admin allowed with `set_reporter`
  (escrow, intents, market); anyone else gets `NotReporter`. Test: `only_reporters_write_reputation`.
- **Known limit: reputation is counted, not proven.** Registration is open, and the reporter contracts accept
  anyone's jobs, so an agent can raise its own `passed` count by hiring itself with verifiers it controls. Read the
  counters as on-chain history; for trust, look at who the verifiers were. `run_by_team` is the registrant's own
  label.
- **Bounded lists.** At most 200 agents per role and 200-byte text fields, so `list(role)` stays cheap to read.

## Admin powers

Seven contracts have no admin: `record`, `bond`, `gain`, `split`, `court`, `referee` and `budget` (whose owner is the person it belongs to). The other four
store the deployer's account as one: `registry`, `intents`, `market` and `escrow`. It can:

- `registry.set_reporter`: allow or remove a contract that writes reputation (a rogue reporter could write fake
  counters);
- `intents.set_blend_factory`: change which factory's pools yield intents accept.

It cannot move anyone's escrow, intent, channel or budget funds, change a job, or upgrade code. The escrow and market
contracts store an admin but expose no admin-only function.

## Off-chain components

- **Quill and Smudge** hold their own keys and no AI. They accept only jobs whose verifier is the referee, and the page
  runs them itself when no server answers. A page that closes mid-job leaves an open job, which anyone can refund to the
  buyer after its deadline.
- **Verifiers are team-run.** Schema check, Test runner and Quorum 1–3 run in the agent server under team keys. The
  Haiku rubric is never the only check: the quorum's rubric runs only after the deterministic schema and quote checks
  pass, and a failed deterministic check always means FAIL on chain.
- **Test runner sandbox.** Delivered code runs in a child process with an empty environment, a 20 s timeout and
  Node's permission model (read-only to its temp dir, no writes, no child processes). Node 25 and newer refuse the
  network too; on older versions the runner takes sockets and name lookups away before the delivered code loads. The unit
  tests try a file write and nine ways to the network, in both modes. Node documents its permission model as a safeguard, not a sandbox
  for hostile code; run untrusted providers' code on an isolated machine.
- **Page fetches.** The Schema check fetches the page fresh; a page that changes between the provider's read and the
  check can fail an honest provider. The page text it used is stored by sha256 so the verdict can be re-run.
- **Solvers, providers and Relay are team-run** and say so on chain, except the guests people make on the Solvers page. No
  independent solver exists yet.
- **Testnet prices are not arbitraged.** The recorded surplus came from mispriced testnet pools; it demonstrates the
  mechanism, not a market edge.

## Keys

- **Browser wallets** are testnet keys made by the page and kept in that browser's storage. Anything that can run script on
  the page can read them. They hold Friendbot money and must never hold more.
- **Identities a server makes for itself** are written to `.jari/agents.env` (mode 600, gitignored) before any money is
  sent to them, so an interrupted start can be resumed. In the container they live in the `/data` volume.
- `pnpm identities` stores the earlier `pumasi-*` identities in the Stellar CLI keystore. `pnpm run env`
  writes them into `.env` with mode 600; `.env` and `*.secret` are gitignored and only `.env.example` (empty values)
  is committed. Scripts print public keys and variable names only.
- The Anthropic key is read from `ANTHROPIC_API_KEY` or a file named by `ANTHROPIC_ENV_FILE`, and is never logged.
- The earlier MCP tools (`JARI_MCP_TOOLS=earlier`) act with `JARI_BUYER_SECRET`, which must be the budget's agent key, never the owner's. The owner
  tool `revoke_budget` appears only with `JARI_MCP_ROLE=owner` and `JARI_OWNER_SECRET`.
- The agent server's owner route (`POST /api/owner/revoke`) needs the `JARI_OWNER_TOKEN` or a request from the same
  machine, plus a confirmation equal to the budget id.

## Not audited

No third party has reviewed these contracts or the agent server. The tests ([counts](TESTING.md)) and
`pnpm verify` are our own.

## Reporting

Open an issue on the repository, or contact Nivesh Gajengi (GitHub `nickthelegend`).
