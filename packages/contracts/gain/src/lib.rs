//! Jari gain: "If the agent makes no money while you rent it, your rent comes back."
//!
//! The rent waits here, not with the owner. Every call that starts inside the rental counts. Their results are added up as
//! `record` works them out, from Reflector's two prices and after the costs, but by this contract itself. Above zero the
//! rent is the owner's. Otherwise all of it goes back.
//!
//! An agent keeps its record and its key. It seals through this contract, which hands the call on to `record`, or to `bond`
//! for an agent that has money behind it.
//!
//! * **No call past us.** `record` numbers an agent's calls and takes only the next number. So a call that comes through
//!   here with the number after our last one proves that there was none in between. A gap spoils every rental it could touch.
//! * **The proof is the owner's to bring.** They are paid once a call that starts after the rental has come through without
//!   a gap, at most a day after its end. A rental that made nothing needs no proof: its rent goes back once the calls that
//!   started before its end have their results.
//! * **Silence is a loss.** A call that nobody shows here within three hours of its end lost its whole size, the most a
//!   call can lose. Anyone with its salt may show it, and that it was opened in `record` before changes nothing.
//! * **No price, no gain.** When Reflector still lacks one of the two prices an hour after a call's end, the call is a loss.
//! * **Enough at stake.** The sizes of the counted calls have to reach the floor of the offer. It is public, and fixed for
//!   a rental when it is paid, as is everything else about it.
//! * **Facts decide, not who is quicker.** Whoever settles, and whenever, the same side gets the money.
//!   One exception: if Reflector adds a price later than an hour after a call's end, the call is lost if somebody showed it
//!   before that, and counts by its price if nobody did.
//!
//! No admin, no fee, one token, and no way to change this code.
//!
//! Not covered: more than the rent, a rental made on the market, and one shared through `split`. A gain is one on the
//! record's pretend account, and may be smaller than the rent. An agent may stop while it is ahead, once the floor is reached.
#![no_std]

use soroban_sdk::{
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype,
    symbol_short, token::TokenClient, xdr::ToXdr, Address, BytesN, Env, IntoVal, Symbol, Val, Vec, I256,
};

/// The same numbers as in `record`. A test compares them.
pub const TICK: u64 = 300;
pub const OPEN_FOR: u64 = 3 * 3_600;
/// After a call's end, how long a price may still turn up.
pub const LATE: u64 = 3_600;
pub const MAX_OPEN: u32 = 3;
pub const COST: u64 = 1_000;
/// After a rental's end, the time there is for a call to start that proves there was none past us. The last call that counts
/// is shown or lost 15 hours after the end at the latest.
pub const PROOF: u64 = 24 * 3_600;
pub const MAX_OFFERS: u32 = 4;
pub const MAX_SECS: u64 = 31 * 86_400;
/// No floor is lower: 500 of the 10,000 that every agent starts with, 7 decimals.
pub const MIN_FLOOR: u64 = 5_000_000_000;

const RECORD: Symbol = symbol_short!("record");
const BOND: Symbol = symbol_short!("bond");
const FEED: Symbol = symbol_short!("feed");
const TOKEN: Symbol = symbol_short!("token");

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// No agent with this owner and number here, or no rental with this number.
    NotFound = 1,
    /// More than four offers, or one with no price, no time, more than 31 days or a floor under 500.
    BadOffer = 2,
    /// The agent isn't offered like this, or not any more. Nothing was paid.
    NotOffered = 3,
    /// No call has come through here yet, or one that didn't may still be about to start. Ten minutes later it can't. Nothing was paid.
    NotReady = 4,
    /// Three calls wait to be shown here.
    TooManyOpen = 5,
    /// No call waits.
    NoneOpen = 6,
    /// The oldest call hasn't ended.
    NotEnded = 7,
    /// This isn't what the oldest call was sealed with.
    BadSeal = 8,
    /// Reflector doesn't have both prices yet.
    NoPrice = 9,
    /// The rental hasn't ended, or a call from it still waits.
    Running = 10,
    /// The rental made money, and no call after it proves yet that there was none past us.
    Unproven = 11,
    /// settle() with a call that isn't the first one to start after the rental.
    BadNext = 12,
    /// The rent has been paid out.
    Settled = 13,
}

/// Reflector's price record (SEP-40).
#[contracttype]
pub struct PriceData {
    pub price: i128,
    pub timestamp: u64,
}

/// `record` and `bond` both seal a call like this.
#[contractclient(name = "SealClient")]
pub trait Seal {
    fn commit(env: Env, owner: Address, n: u32, index: u32, seal: BytesN<32>, size: u64, hold: u64);
}

/// What an agent can be rented for.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Offer {
    pub secs: u64,
    pub price: i128,
    /// What the sizes of the counted calls have to add up to, or the rent goes back.
    pub floor: u64,
}

/// Results and sizes of calls, added up.
#[contracttype]
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub struct Sum {
    pub gain: i128,
    pub size: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Agent {
    /// Its calls go through `bond`, not to `record` directly.
    pub bonded: bool,
    pub offers: Vec<Offer>,
    /// The number `record` gives its next call, if none goes past us.
    pub next: u32,
    /// Calls that came through here, and how many of them have a result. They are counted 0, 1, 2... here, whatever their numbers in `record`.
    pub made: u32,
    pub done: u32,
    /// All results so far.
    pub sum: Sum,
    /// A call that didn't come through here may have started at any time up to this one.
    pub blind: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Call {
    /// Its number in `record`.
    pub index: u32,
    pub seal: BytesN<32>,
    pub size: u64,
    pub start: u64,
    pub end: u64,
    /// The agent's `blind` when this call was sealed.
    pub blind: u64,
    /// The agent's `sum` with this call in it. Zeros until the call has a result, that is while its place isn't under the agent's `done`.
    pub sum: Sum,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Rental {
    pub who: Address,
    pub owner: Address,
    pub n: u32,
    pub offer: Offer,
    pub start: u64,
    pub end: u64,
    /// The first call that can count: the agent's `made`, less those that hadn't started when it was paid.
    pub from: u32,
    /// Once it is settled: did the owner get the rent?
    pub earned: Option<bool>,
}

#[contracttype]
pub enum Key {
    Agent(Address, u32),
    /// Owner, agent, and the call's place here.
    Call(Address, u32, u32),
    /// Who pays, and which of their own rentals it is. Two renters never write the same entry: a transaction names those it
    /// writes in advance, so with one count for everybody only one of them could get into a ledger.
    Rental(Address, u32),
    /// How many rentals somebody has paid for here.
    Rentals(Address),
}

/// Somebody rents an agent, and the rent waits here.
#[contractevent(topics = ["gain", "rent"], data_format = "vec")]
pub struct Rented {
    #[topic]
    pub owner: Address,
    #[topic]
    pub n: u32,
    pub who: Address,
    pub k: u32,
    pub price: i128,
    pub floor: u64,
    pub start: u64,
    pub end: u64,
}

/// The rent went to the owner (`earned`) or back. `gain` and `size` are those of the calls that counted.
#[contractevent(topics = ["gain", "settle"], data_format = "vec")]
pub struct Ended {
    #[topic]
    pub owner: Address,
    #[topic]
    pub n: u32,
    pub who: Address,
    pub k: u32,
    pub earned: bool,
    pub price: i128,
    pub gain: i128,
    pub size: u64,
}

fn now(env: &Env) -> u64 {
    env.ledger().timestamp()
}
fn at(env: &Env, k: &Symbol) -> Address {
    env.storage().instance().get(k).unwrap()
}
fn load(env: &Env, owner: &Address, n: u32) -> Result<Agent, Error> {
    env.storage().persistent().get(&Key::Agent(owner.clone(), n)).ok_or(Error::NotFound)
}
fn store(env: &Env, owner: &Address, n: u32, a: &Agent) {
    env.storage().persistent().set(&Key::Agent(owner.clone(), n), a);
}
fn call(env: &Env, owner: &Address, n: u32, i: u32) -> Call {
    env.storage().persistent().get(&Key::Call(owner.clone(), n, i)).unwrap()
}

/// Reflector's price at exactly this tick, or 0. As in `record`.
fn price(env: &Env, coin: &Symbol, tick: u64) -> i128 {
    let args = ((symbol_short!("Other"), coin), tick).into_val(env);
    match env.invoke_contract::<Option<PriceData>>(&at(env, &FEED), &symbol_short!("price"), args) {
        Some(p) if p.timestamp == tick && p.price > 0 => p.price,
        _ => 0,
    }
}

/// `size` at `a` is worth this much more or less at `b`, after the cost. As in `record`, to the last digit: every part is
/// rounded against the agent, and the most a call can lose is its size.
fn outcome(env: &Env, size: u64, a: i128, b: i128) -> i128 {
    let w = |v: i128| I256::from_i128(env, v);
    let mut gain = w(size as i128).mul(&w(b - a));
    if b < a {
        gain = gain.sub(&w(a - 1));
    }
    let gain = gain.div(&w(a)).to_i128().unwrap();
    (gain - size.div_ceil(COST) as i128).max(-(size as i128))
}

impl Agent {
    /// The oldest call that waits has this result.
    fn decide(&mut self, env: &Env, owner: &Address, n: u32, mut c: Call, result: i128) {
        self.sum.gain += result;
        self.sum.size += c.size;
        c.sum = self.sum.clone();
        env.storage().persistent().set(&Key::Call(owner.clone(), n, self.done), &c);
        self.done += 1;
    }

    /// Every call whose time to be shown is over lost its whole size.
    fn sweep(&mut self, env: &Env, owner: &Address, n: u32) {
        while self.done < self.made {
            let c = call(env, owner, n, self.done);
            if now(env) <= c.end + OPEN_FOR {
                break;
            }
            let all = -(c.size as i128);
            self.decide(env, owner, n, c, all);
        }
    }
}

#[contract]
pub struct Gain;

#[contractimpl]
impl Gain {
    pub fn __constructor(env: Env, record: Address, bond: Address, feed: Address, token: Address) {
        let s = env.storage().instance();
        s.set(&RECORD, &record);
        s.set(&BOND, &bond);
        s.set(&FEED, &feed);
        s.set(&TOKEN, &token);
    }

    /// The owner offers agent n for rent, or changes what it is offered for. Rentals that run stay as they were paid.
    pub fn offer(env: Env, owner: Address, n: u32, bonded: bool, offers: Vec<Offer>) -> Result<(), Error> {
        owner.require_auth();
        let good = |o: Offer| o.price > 0 && o.secs > 0 && o.secs <= MAX_SECS && o.floor >= MIN_FLOOR;
        if offers.len() > MAX_OFFERS || !offers.iter().all(good) {
            return Err(Error::BadOffer);
        }
        let new = Agent { bonded, offers: offers.clone(), next: 0, made: 0, done: 0, sum: Sum::default(), blind: 0 };
        let mut a = load(&env, &owner, n).unwrap_or(new);
        a.bonded = bonded;
        a.offers = offers;
        store(&env, &owner, n, &a);
        Ok(())
    }

    /// Seal the agent's next call. `record` or `bond` decides whether it may be made, and whether `signer` may make it. The
    /// first six are what they take themselves, so a record can be rebuilt from an agent's transactions as before.
    pub fn commit(env: Env, owner: Address, n: u32, index: u32, seal: BytesN<32>, size: u64, hold: u64, signer: Address) -> Result<(), Error> {
        // only so that the signature covers this call too: the demand that counts comes one contract further
        signer.require_auth();
        let mut a = load(&env, &owner, n)?;
        a.sweep(&env, &owner, n);
        if a.made - a.done >= MAX_OPEN {
            return Err(Error::TooManyOpen);
        }
        let to = at(&env, &if a.bonded { BOND } else { RECORD });
        SealClient::new(&env, &to).commit(&owner, &n, &index, &seal, &size, &hold);
        let start = (now(&env) / TICK + 2) * TICK;
        // calls start in the order of their numbers, so whatever was left out started no later than this one
        if index != a.next {
            a.blind = start;
        }
        let c = Call { index, seal, size, start, end: start + hold, blind: a.blind, sum: Sum::default() };
        env.storage().persistent().set(&Key::Call(owner.clone(), n, a.made), &c);
        a.made += 1;
        a.next = index + 1;
        store(&env, &owner, n, &a);
        Ok(())
    }

    /// Show the oldest call that waits, with what it was sealed with. Anyone may. Says its result.
    pub fn show(env: Env, owner: Address, n: u32, coin: Symbol, up: bool, salt: BytesN<32>) -> Result<i128, Error> {
        let mut a = load(&env, &owner, n)?;
        a.sweep(&env, &owner, n);
        if a.done == a.made {
            return Err(Error::NoneOpen);
        }
        let c = call(&env, &owner, n, a.done);
        if now(&env) < c.end {
            return Err(Error::NotEnded);
        }
        // the coins of `record`, in the short form that it knows: a call on anything else is lost there, so it is here
        let coins = [symbol_short!("BTC"), symbol_short!("ETH"), symbol_short!("SOL"), symbol_short!("XLM")];
        let coin = coins.into_iter().find(|x| *x == coin).ok_or(Error::BadSeal)?;
        let sealed: Vec<Val> = (at(&env, &RECORD), &owner, n, c.index, &coin, up, &salt).into_val(&env);
        if env.crypto().sha256(&sealed.to_xdr(&env)).to_bytes() != c.seal {
            return Err(Error::BadSeal);
        }
        let (first, last) = (price(&env, &coin, c.start), price(&env, &coin, c.end));
        let result = if first > 0 && last > 0 {
            // a call for a fall gains what a call for a rise would lose
            outcome(&env, c.size, first, if up { last } else { 2 * first - last })
        } else if now(&env) >= c.end + LATE {
            // lost, as in two hours. Now, because the calls after this one can't be shown before it
            -(c.size as i128)
        } else {
            return Err(Error::NoPrice);
        };
        a.decide(&env, &owner, n, c, result);
        store(&env, &owner, n, &a);
        Ok(result)
    }

    /// Rent the agent from now on, for exactly this offer. The rent waits here. Says which of the renter's rentals it is.
    pub fn rent(env: Env, who: Address, owner: Address, n: u32, offer: Offer) -> Result<u32, Error> {
        who.require_auth();
        let a = load(&env, &owner, n)?;
        if !a.offers.contains(&offer) {
            return Err(Error::NotOffered);
        }
        let start = now(&env);
        if a.made == 0 || start <= a.blind {
            return Err(Error::NotReady);
        }
        // a call that is sealed and hasn't started is this renter's too
        let mut from = a.made;
        while from > a.done && call(&env, &owner, n, from - 1).start >= start {
            from -= 1;
        }
        TokenClient::new(&env, &at(&env, &TOKEN)).transfer(&who, &env.current_contract_address(), &offer.price);
        let s = env.storage().persistent();
        let count = Key::Rentals(who.clone());
        let k: u32 = s.get(&count).unwrap_or(0);
        s.set(&count, &(k + 1));
        let end = start + offer.secs;
        Rented { owner: owner.clone(), n, who: who.clone(), k, price: offer.price, floor: offer.floor, start, end }.publish(&env);
        s.set(&Key::Rental(who.clone(), k), &Rental { who, owner, n, offer, start, end, from, earned: None });
        Ok(k)
    }

    /// Anyone, once rental `k` of `who` is over and its calls have their results: the rent goes to whom it belongs. `next` is the
    /// first of the agent's calls here that starts at or after the rental's end, or their number if there is none yet.
    /// Says whether the owner got it.
    pub fn settle(env: Env, who: Address, k: u32, next: u32) -> Result<bool, Error> {
        let key = Key::Rental(who, k);
        let mut r: Rental = env.storage().persistent().get(&key).ok_or(Error::NotFound)?;
        if r.earned.is_some() {
            return Err(Error::Settled);
        }
        if now(&env) < r.end {
            return Err(Error::Running);
        }
        let mut a = load(&env, &r.owner, r.n)?;
        a.sweep(&env, &r.owner, r.n);
        let get = |i: u32| call(&env, &r.owner, r.n, i);
        if next > a.made || (next > r.from && get(next - 1).start >= r.end) {
            return Err(Error::BadNext);
        }
        let after = (next < a.made).then(|| get(next));
        if after.as_ref().is_some_and(|c| c.start < r.end) {
            return Err(Error::BadNext);
        }
        if a.done < next {
            return Err(Error::Running);
        }
        // the sums up to the last call that counts, less those before the first
        let upto = |i: u32| if i == 0 { Sum::default() } else { get(i - 1).sum };
        let (b, e) = if next > r.from { (upto(r.from), upto(next)) } else { Default::default() };
        let (gain, size) = (e.gain - b.gain, e.size - b.size);

        let mut earned = gain > 0 && size >= r.offer.floor;
        if earned {
            earned = match after {
                // no gap since the rental began, up to a call that started in time
                Some(c) => c.blind < r.start && c.start <= r.end + PROOF,
                None if a.blind >= r.start => false,
                None if now(&env) < r.end + PROOF => return Err(Error::Unproven),
                None => false,
            };
        }
        r.earned = Some(earned);
        env.storage().persistent().set(&key, &r);
        store(&env, &r.owner, r.n, &a);
        let price = r.offer.price;
        Ended { owner: r.owner.clone(), n: r.n, who: r.who.clone(), k, earned, price, gain, size }.publish(&env);
        TokenClient::new(&env, &at(&env, &TOKEN)).transfer(&env.current_contract_address(), if earned { &r.owner } else { &r.who }, &price);
        Ok(earned)
    }
}

#[cfg(test)]
mod test;
