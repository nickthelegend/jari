//! Jari bond: real money behind a trading agent's record. When the agent misses
//! a call, each covered renter gets the price of one period back.
//!
//! `record` can't be asked whether a call was missed, and whoever may seal for an
//! agent is fixed when it is opened. So a bonded agent is opened through this
//! contract, which is its only signer: every call it ever seals passes here
//! first, and this contract keeps its seal, when it was sealed and when it ends.
//!
//! * **A call is missed** when it was not shown here within three hours of its
//!   end, the time `record` gives too. `reveal` shows it to both in one
//!   transaction. A call that somebody opened in `record` directly still has to
//!   be shown here, with the salt that is public by then.
//! * **Nothing counts as shown that `record` could still count as missed.**
//!   A call is accepted when `record` opens it now, or when it has moved past
//!   it already. When Reflector has no price it is neither, here and there.
//! * **The money is there before the renter pays.** `rent` subscribes on the
//!   market and sets one period's price aside in the same transaction, or fails.
//!   The owner can take out only what is not set aside.
//! * **Covered** is a call sealed while the rental runs, once per rental. A call
//!   from before it is not, so nobody can rent an agent that is already late.
//! * **`settle` has two ends** and anybody may ask for either: after a miss the
//!   renter is paid, and only a rental without one gives its money free again.
//!   An owner who is in a hurry can only pay out sooner.
//!
//! `commit`, `reveal` and `miss` take what `record`'s take and publish nothing of
//! their own, so a record can be rebuilt from an agent's transactions as before.
//!
//! Not covered: a call that was never sealed, a bad call, a rental made on the
//! market directly, and one shared through `split`.
#![no_std]

use soroban_sdk::{
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype,
    symbol_short, token::TokenClient, xdr::ToXdr, Address, BytesN, Env, IntoVal, Map, Symbol, Val, Vec,
};

/// The same numbers as in `record`, which works out a call's times from them. A test compares the two.
pub const TICK: u64 = 300;
pub const OPEN_FOR: u64 = 3 * 3_600;
pub const MAX_OPEN: u32 = 3;
/// After so many missed calls the agent can't seal another one here, so its entry stays small.
pub const MAX_MISSED: u32 = 50;
pub const MAX_PLANS: u32 = 4;
/// No period is longer than this: a rental has to end some day for its money to be free again.
pub const MAX_PERIOD: u64 = 366 * 86_400;
const MARKET: Symbol = symbol_short!("market");
const RECORD: Symbol = symbol_short!("record");

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// No bonded agent with this owner and number, or no rental of one with this number.
    NotFound = 1,
    /// Not above zero.
    BadAmount = 2,
    /// More than the owner has here that isn't set aside.
    NotFree = 3,
    /// Not one of this agent's plans, not this owner's, in another token, or its period is too long.
    BadPlan = 4,
    /// Too little is free to cover this rental. Nothing was paid.
    NoCover = 5,
    /// Three calls wait to be shown here.
    TooManyOpen = 6,
    /// It missed too many calls to seal another one, so it can't be rented any more either.
    WornOut = 7,
    /// No call waits.
    NoneOpen = 8,
    /// The oldest call hasn't ended.
    NotEnded = 9,
    /// This isn't what the oldest call was sealed with.
    BadSeal = 10,
    /// `record` can't open this call now: Reflector has no price for it yet.
    NotOpened = 11,
    /// No call's time is over.
    NothingMissed = 12,
    /// The rental still runs, or a call from it still waits, and none was missed.
    Running = 13,
    /// `record` didn't take the miss. It can't while one of its own calls is running, for instance.
    NotHeard = 14,
}

#[contractclient(name = "RecordClient")]
pub trait Record {
    fn open(env: Env, owner: Address, n: u32, signer: Address, name: Symbol);
    fn commit(env: Env, owner: Address, n: u32, index: u32, seal: BytesN<32>, size: u64, hold: u64);
    fn reveal(env: Env, owner: Address, n: u32, coin: Symbol, up: bool, salt: BytesN<32>) -> i128;
    fn miss(env: Env, owner: Address, n: u32);
}
/// `record`'s answers that mean it has moved past the call: nothing is open, or what is open is a later call.
const NONE_OPEN: u32 = 7;
const NOT_ENDED: u32 = 8;
const OTHER_SEAL: u32 = 10;
/// And that no call is late there.
const NOTHING_LATE: u32 = 12;

#[contracttype]
#[derive(Clone, Copy)]
#[repr(u32)]
pub enum SubStatus {
    Active = 0,
    Cancelled = 1,
}
/// The market's subscription.
#[contracttype]
#[derive(Clone)]
pub struct Sub {
    pub id: u64,
    pub plan: u64,
    pub subscriber: Address,
    pub provider: Address,
    pub token: Address,
    /// After a cancel: those that had begun.
    pub periods: u32,
    pub start: u64,
    pub price_per_period: i128,
    pub period_secs: u64,
    pub status: SubStatus,
    pub claimed: Map<u32, BytesN<32>>,
    pub paid: i128,
    pub refunded: i128,
    pub created_at: u64,
}
#[contractclient(name = "MarketClient")]
pub trait Market {
    fn subscribe(env: Env, subscriber: Address, plan: u64, periods: u32) -> u64;
    fn sub(env: Env, id: u64) -> Sub;
}

/// A call that hasn't been shown here yet.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Sealed {
    pub seal: BytesN<32>,
    pub at: u64,
    pub end: u64,
}
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Agent {
    /// The key that may seal calls.
    pub operator: Address,
    /// What the stake is in, and what its plans have to be priced in.
    pub token: Address,
    /// The plans that rent this agent.
    pub plans: Vec<u64>,
    /// The owner's money here, and how much of it is set aside for rentals.
    pub stake: i128,
    pub held: i128,
    /// Calls sealed so far. The number of the oldest one that waits is `made - waiting.len()`.
    pub made: u32,
    /// Oldest first.
    pub waiting: Vec<Sealed>,
    /// When each missed call was sealed, oldest first.
    pub missed: Vec<u64>,
}
/// Where an `Agent` is stored: its owner and its number, the same as in `record`.
pub type Key = (Address, u32);

/// What is set aside for one rental, stored under the subscription's number. Its times are in the market.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Rental {
    pub owner: Address,
    pub n: u32,
    pub amount: i128,
}

/// The stake moved; `what` is stake, take, rent, free or pay. `sub` is the rental, if it is about one.
#[contractevent(topics = ["bond", "money"], data_format = "vec")]
pub struct Moved {
    #[topic]
    pub owner: Address,
    #[topic]
    pub n: u32,
    pub what: Symbol,
    pub amount: i128,
    pub sub: Option<u64>,
    pub stake: i128,
    pub held: i128,
}
fn now(env: &Env) -> u64 {
    env.ledger().timestamp()
}
fn at(env: &Env, k: &Symbol) -> Address {
    env.storage().instance().get(k).unwrap()
}
fn load(env: &Env, k: &Key) -> Result<Agent, Error> {
    env.storage().persistent().get(k).ok_or(Error::NotFound)
}
fn store(env: &Env, k: &Key, a: &Agent) {
    env.storage().persistent().set(k, a);
}
fn tell(env: &Env, k: &Key, a: &Agent, what: Symbol, amount: i128, sub: Option<u64>) {
    Moved { owner: k.0.clone(), n: k.1, what, amount, sub, stake: a.stake, held: a.held }.publish(env);
}

impl Agent {
    /// Write down every call whose time is over, and have `record` do the same. Both or neither: a miss that only this
    /// contract knew would stay in front of the next call there, which could then not be opened in time.
    fn sweep(&mut self, env: &Env, k: &Key) -> Result<bool, Error> {
        let before = self.missed.len();
        while let Some(c) = self.waiting.first() {
            if now(env) <= c.end + OPEN_FOR {
                break;
            }
            self.waiting.pop_front();
            self.missed.push_back(c.at);
        }
        let any = self.missed.len() > before;
        if any {
            match RecordClient::new(env, &at(env, &RECORD)).try_miss(&k.0, &k.1) {
                Ok(_) => {}
                // it is written down there already, or was opened there and only not shown here
                Err(Ok(e)) if e == soroban_sdk::Error::from_contract_error(NOTHING_LATE) => {}
                Err(_) => return Err(Error::NotHeard),
            }
        }
        Ok(any)
    }
}

#[contract]
pub struct Bond;

#[contractimpl]
impl Bond {
    pub fn __constructor(env: Env, record: Address, market: Address) {
        env.storage().instance().set(&RECORD, &record);
        env.storage().instance().set(&MARKET, &market);
    }

    /// Start agent number n in `record`, with this contract as its only signer. Its stake is empty.
    pub fn open(env: Env, owner: Address, n: u32, operator: Address, name: Symbol, token: Address, plans: Vec<u64>) -> Result<(), Error> {
        owner.require_auth();
        if plans.len() > MAX_PLANS {
            return Err(Error::BadPlan);
        }
        RecordClient::new(&env, &at(&env, &RECORD)).open(&owner, &n, &env.current_contract_address(), &name);
        let a = Agent { operator, token, plans, stake: 0, held: 0, made: 0, waiting: Vec::new(&env), missed: Vec::new(&env) };
        store(&env, &(owner, n), &a);
        Ok(())
    }

    /// The owner names another key, or other plans. Rentals that run stay as they were made.
    pub fn change(env: Env, owner: Address, n: u32, operator: Address, plans: Vec<u64>) -> Result<(), Error> {
        owner.require_auth();
        if plans.len() > MAX_PLANS {
            return Err(Error::BadPlan);
        }
        let k = (owner, n);
        let mut a = load(&env, &k)?;
        a.operator = operator;
        a.plans = plans;
        store(&env, &k, &a);
        Ok(())
    }

    /// The owner puts money behind the agent.
    pub fn stake(env: Env, owner: Address, n: u32, amount: i128) -> Result<(), Error> {
        owner.require_auth();
        if amount <= 0 {
            return Err(Error::BadAmount);
        }
        let k = (owner, n);
        let mut a = load(&env, &k)?;
        TokenClient::new(&env, &a.token).transfer(&k.0, &env.current_contract_address(), &amount);
        a.stake += amount;
        tell(&env, &k, &a, symbol_short!("stake"), amount, None);
        store(&env, &k, &a);
        Ok(())
    }

    /// The owner takes money back, as much as isn't set aside for a rental.
    pub fn take(env: Env, owner: Address, n: u32, amount: i128) -> Result<(), Error> {
        owner.require_auth();
        if amount <= 0 {
            return Err(Error::BadAmount);
        }
        let k = (owner, n);
        let mut a = load(&env, &k)?;
        if amount > a.stake - a.held {
            return Err(Error::NotFree);
        }
        a.stake -= amount;
        tell(&env, &k, &a, symbol_short!("take"), amount, None);
        store(&env, &k, &a);
        TokenClient::new(&env, &a.token).transfer(&env.current_contract_address(), &k.0, &amount);
        Ok(())
    }

    /// Seal the next call. It is `record`'s commit, and `record` decides whether it may be made.
    pub fn commit(env: Env, owner: Address, n: u32, index: u32, seal: BytesN<32>, size: u64, hold: u64) -> Result<(), Error> {
        let k = (owner, n);
        let mut a = load(&env, &k)?;
        a.operator.require_auth();
        a.sweep(&env, &k)?;
        if a.missed.len() >= MAX_MISSED {
            return Err(Error::WornOut);
        }
        if a.waiting.len() >= MAX_OPEN {
            return Err(Error::TooManyOpen);
        }
        RecordClient::new(&env, &at(&env, &RECORD)).commit(&k.0, &n, &index, &seal, &size, &hold);
        let at = now(&env);
        a.waiting.push_back(Sealed { seal, at, end: (at / TICK + 2) * TICK + hold });
        a.made += 1;
        store(&env, &k, &a);
        Ok(())
    }

    /// Open the oldest call here and in `record`. Anyone with its salt may.
    pub fn reveal(env: Env, owner: Address, n: u32, coin: Symbol, up: bool, salt: BytesN<32>) -> Result<(), Error> {
        let k = (owner, n);
        let mut a = load(&env, &k)?;
        a.sweep(&env, &k)?;
        let c = a.waiting.first().ok_or(Error::NoneOpen)?;
        if now(&env) < c.end {
            return Err(Error::NotEnded);
        }
        // a call on any other coin can never be opened in `record`, so showing it here would hide a miss. And `record` compares a
        // symbol's raw value, while a caller can send the same name in a longer form that it doesn't know: so it gets ours
        let coins = [symbol_short!("BTC"), symbol_short!("ETH"), symbol_short!("SOL"), symbol_short!("XLM")];
        let coin = coins.into_iter().find(|x| *x == coin).ok_or(Error::BadSeal)?;
        let record = at(&env, &RECORD);
        let index = a.made - a.waiting.len();
        let sealed: Vec<Val> = (&record, &k.0, n, index, &coin, up, &salt).into_val(&env);
        if env.crypto().sha256(&sealed.to_xdr(&env)).to_bytes() != c.seal {
            return Err(Error::BadSeal);
        }
        match RecordClient::new(&env, &record).try_reveal(&k.0, &n, &coin, &up, &salt) {
            Ok(_) => {}
            // the seal is right and the call has ended, so these say that somebody opened it there before
            Err(Ok(e)) if [NONE_OPEN, NOT_ENDED, OTHER_SEAL].iter().any(|x| e == soroban_sdk::Error::from_contract_error(*x)) => {}
            Err(_) => return Err(Error::NotOpened),
        }
        a.waiting.pop_front();
        store(&env, &k, &a);
        Ok(())
    }

    /// Anyone, once the time to show a call here is over.
    pub fn miss(env: Env, owner: Address, n: u32) -> Result<(), Error> {
        let k = (owner, n);
        let mut a = load(&env, &k)?;
        if !a.sweep(&env, &k)? {
            return Err(Error::NothingMissed);
        }
        store(&env, &k, &a);
        Ok(())
    }

    /// Rent the agent on the market, with one period's price set aside in case it misses a call.
    pub fn rent(env: Env, who: Address, owner: Address, n: u32, plan: u64, periods: u32) -> Result<u64, Error> {
        who.require_auth();
        let k = (owner, n);
        let mut a = load(&env, &k)?;
        if !a.plans.contains(plan) {
            return Err(Error::BadPlan);
        }
        if a.missed.len() >= MAX_MISSED {
            return Err(Error::WornOut);
        }
        let market = MarketClient::new(&env, &at(&env, &MARKET));
        let id = market.subscribe(&who, &plan, &periods);
        let s = market.sub(&id);
        if s.provider != k.0 || s.token != a.token || s.period_secs > MAX_PERIOD {
            return Err(Error::BadPlan);
        }
        let amount = s.price_per_period;
        if amount > a.stake - a.held {
            return Err(Error::NoCover);
        }
        a.held += amount;
        tell(&env, &k, &a, symbol_short!("rent"), amount, Some(id));
        store(&env, &k, &a);
        env.storage().persistent().set(&id, &Rental { owner: k.0, n, amount });
        Ok(id)
    }

    /// Anyone: pay the renter if a call from the rental was missed, or free its money once none can be. Says what was paid.
    pub fn settle(env: Env, sub: u64) -> Result<i128, Error> {
        let r: Rental = env.storage().persistent().get(&sub).ok_or(Error::NotFound)?;
        let k = (r.owner, r.n);
        let mut a = load(&env, &k)?;
        a.sweep(&env, &k)?;
        let s = MarketClient::new(&env, &at(&env, &MARKET)).sub(&sub);
        let until = s.start + s.periods as u64 * s.period_secs;
        let missed = a.missed.iter().any(|t| t >= s.start && t < until);
        if !missed && (now(&env) < until || a.waiting.iter().any(|c| c.at < until)) {
            return Err(Error::Running);
        }
        a.held -= r.amount;
        let paid = if missed { r.amount } else { 0 };
        a.stake -= paid;
        tell(&env, &k, &a, if missed { symbol_short!("pay") } else { symbol_short!("free") }, r.amount, Some(sub));
        env.storage().persistent().remove(&sub);
        store(&env, &k, &a);
        if missed {
            TokenClient::new(&env, &a.token).transfer(&env.current_contract_address(), &s.subscriber, &paid);
        }
        Ok(paid)
    }
}

#[cfg(test)]
mod test;
