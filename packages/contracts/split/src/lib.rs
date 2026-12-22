//! Jari split: two to four people pay for one subscription together, and each
//! gets their own access. Nobody shares a password or a key.
//!
//! * One person starts a split on a plan and pays the first part. When the last
//!   seat is paid for, this contract subscribes on the market in that same
//!   transaction, and is the subscriber.
//! * Until then anyone may leave with their whole part, at any time and alone.
//!   After the deadline nobody can join any more, so leaving is all there is.
//! * Once it runs, more than half of the members (both, when there are two) can
//!   cancel it. The market pays back the periods that haven't begun, and each
//!   member takes an equal share of that alone, so nobody can hold it up.
//! * A member may put their seat up for sale. The buyer pays the member directly.
//! * The plan's own provider decides whether it may be split, and by how many.
//!
//! Every part is the total divided by the seats, rounded up, and every share of
//! a refund is rounded down. At most a few ten-millionths of a token per split
//! stay behind, never a debt.
#![no_std]

use soroban_sdk::{
    auth::{ContractContext, InvokerContractAuthEntry, SubContractInvocation},
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype,
    symbol_short, token::TokenClient, vec, Address, Env, IntoVal, String, Symbol, Vec,
};

pub const MAX_SEATS: u32 = 4;
/// The longest a split may wait for people: 30 days.
pub const MAX_WAIT: u64 = 30 * 86_400;
/// The market sells no more periods than this at once.
pub const MAX_PERIODS: u32 = 52;
const MARKET: Symbol = symbol_short!("market");
const NEXT: Symbol = symbol_short!("next");

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// No split with this number.
    NotFound = 1,
    /// The provider allows no split of this plan, or not by this many; a split has 2 to 4 seats.
    BadSeats = 2,
    /// No periods or too many, or a deadline that is not within the next 30 days.
    BadTime = 3,
    /// Every seat is taken.
    Full = 4,
    /// The deadline has passed.
    TooLate = 5,
    /// Already a member.
    AlreadyIn = 6,
    /// Not a member.
    NotIn = 7,
    /// The subscription is running: vote to cancel it, or sell the seat.
    Running = 8,
    /// The subscription has not started, or was cancelled.
    NotRunning = 9,
    /// This member already took their share.
    AlreadyTaken = 10,
    /// This seat is not for sale at this price.
    NotForSale = 11,
}

/// The market's plan. Its other fields are not read here.
#[contracttype]
#[derive(Clone)]
pub struct Plan {
    pub id: u64,
    pub provider: Address,
    pub token: Address,
    pub name: String,
    pub calls_per_period: u32,
    pub price_per_period: i128,
    pub period_secs: u64,
    pub resale: bool,
    pub wholesale_per_call: i128,
    pub royalty_bps: u32,
    pub created_at: u64,
    pub subscribers: u32,
    pub wholesale_calls_sold: u32,
    pub royalties_paid: i128,
}

#[contractclient(name = "MarketClient")]
pub trait Market {
    fn plan(env: Env, id: u64) -> Plan;
    fn subscribe(env: Env, subscriber: Address, plan: u64, periods: u32) -> u64;
    fn cancel_sub(env: Env, subscriber: Address, sub: u64) -> i128;
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Split {
    pub plan: u64,
    pub periods: u32,
    pub seats: u32,
    /// Nobody can join after this time.
    pub until: u64,
    /// What each member pays.
    pub part: i128,
    pub members: Vec<Address>,
    /// What each member asks for their seat, 0 when it is not for sale.
    pub asks: Vec<i128>,
    /// One bit per member: who wants to cancel and, once it is cancelled, who took their share.
    pub marks: u32,
    /// The market's subscription, once every seat is paid for.
    pub sub: Option<u64>,
    /// Each member's share of the refund, once it is cancelled.
    pub back: Option<i128>,
}

/// Something happened to a split; `what` is start, join, leave, run, vote, cancel, take, ask or buy.
#[contractevent(topics = ["split", "change"], data_format = "vec")]
pub struct Changed {
    #[topic]
    pub id: u64,
    #[topic]
    pub what: Symbol,
    pub who: Address,
    pub amount: i128,
}

fn market(env: &Env) -> MarketClient<'_> {
    MarketClient::new(env, &env.storage().instance().get(&MARKET).unwrap())
}

fn load(env: &Env, id: u64) -> Result<Split, Error> {
    env.storage().persistent().get(&id).ok_or(Error::NotFound)
}

fn seat(s: &Split, who: &Address) -> Result<u32, Error> {
    s.members.first_index_of(who).ok_or(Error::NotIn)
}

fn tell(env: &Env, id: u64, what: Symbol, who: &Address, amount: i128) {
    Changed { id, what, who: who.clone(), amount }.publish(env);
}

/// Take a seat, and subscribe when it was the last one.
fn sit(env: &Env, id: u64, s: &mut Split, plan: &Plan, who: Address) {
    let me = env.current_contract_address();
    let token = TokenClient::new(env, &plan.token);
    token.transfer(&who, &me, &s.part);
    s.members.push_back(who.clone());
    s.asks.push_back(0);
    if s.members.len() == s.seats {
        let market = market(env);
        // the market pulls exactly the price, and nothing else is allowed in this call
        env.authorize_as_current_contract(vec![
            env,
            InvokerContractAuthEntry::Contract(SubContractInvocation {
                context: ContractContext {
                    contract: plan.token.clone(),
                    fn_name: symbol_short!("transfer"),
                    args: (&me, &market.address, plan.price_per_period * s.periods as i128).into_val(env),
                },
                sub_invocations: Vec::new(env),
            }),
        ]);
        let sub = market.subscribe(&me, &s.plan, &s.periods);
        s.sub = Some(sub);
        tell(env, id, symbol_short!("run"), &who, sub as i128);
    }
    env.storage().persistent().set(&id, s);
}

#[contract]
pub struct SplitBook;

#[contractimpl]
impl SplitBook {
    pub fn __constructor(env: Env, market: Address) {
        env.storage().instance().set(&MARKET, &market);
    }

    /// The plan's provider lets it be split by up to `seats` people. 0 stops new splits; the ones there are go on.
    pub fn allow(env: Env, plan: u64, seats: u32) -> Result<(), Error> {
        if seats > MAX_SEATS {
            return Err(Error::BadSeats);
        }
        market(&env).plan(&plan).provider.require_auth();
        env.storage().persistent().set(&(symbol_short!("allow"), plan), &seats);
        Ok(())
    }

    /// Start a split and pay the first part.
    pub fn start(env: Env, who: Address, plan: u64, periods: u32, seats: u32, until: u64) -> Result<u64, Error> {
        who.require_auth();
        let now = env.ledger().timestamp();
        if periods == 0 || periods > MAX_PERIODS || until <= now || until > now + MAX_WAIT {
            return Err(Error::BadTime);
        }
        let most: u32 = env.storage().persistent().get(&(symbol_short!("allow"), plan)).unwrap_or(0);
        if seats < 2 || seats > most {
            return Err(Error::BadSeats);
        }
        let p = market(&env).plan(&plan);
        let n = seats as i128;
        let part = (p.price_per_period * periods as i128 + n - 1) / n;
        let id: u64 = env.storage().instance().get(&NEXT).unwrap_or(0);
        env.storage().instance().set(&NEXT, &(id + 1));
        let none = Vec::new(&env);
        let mut s = Split { plan, periods, seats, until, part, members: Vec::new(&env), asks: none, marks: 0, sub: None, back: None };
        tell(&env, id, symbol_short!("start"), &who, part);
        sit(&env, id, &mut s, &p, who);
        Ok(id)
    }

    /// Take a seat and pay a part. The last one starts the subscription.
    pub fn join(env: Env, who: Address, id: u64) -> Result<(), Error> {
        who.require_auth();
        let mut s = load(&env, id)?;
        if s.sub.is_some() {
            return Err(Error::Full);
        }
        if env.ledger().timestamp() > s.until {
            return Err(Error::TooLate);
        }
        if s.members.contains(&who) {
            return Err(Error::AlreadyIn);
        }
        tell(&env, id, symbol_short!("join"), &who, s.part);
        let p = market(&env).plan(&s.plan);
        sit(&env, id, &mut s, &p, who);
        Ok(())
    }

    /// Before it is full: leave with the whole part. After it is cancelled: take an equal share of what came back.
    pub fn take(env: Env, who: Address, id: u64) -> Result<i128, Error> {
        who.require_auth();
        let mut s = load(&env, id)?;
        let i = seat(&s, &who)?;
        let (what, amount) = match s.back {
            Some(back) => {
                if s.marks >> i & 1 == 1 {
                    return Err(Error::AlreadyTaken);
                }
                s.marks |= 1 << i;
                (symbol_short!("take"), back)
            }
            None if s.sub.is_some() => return Err(Error::Running),
            None => {
                s.members.remove(i);
                s.asks.remove(i);
                (symbol_short!("leave"), s.part)
            }
        };
        let store = env.storage().persistent();
        if s.members.is_empty() {
            store.remove(&id);
        } else {
            store.set(&id, &s);
        }
        let token = market(&env).plan(&s.plan).token;
        TokenClient::new(&env, &token).transfer(&env.current_contract_address(), &who, &amount);
        tell(&env, id, what, &who, amount);
        Ok(amount)
    }

    /// Vote to cancel, or take the vote back. The vote that makes it more than half cancels. Returns whether it did.
    pub fn vote(env: Env, who: Address, id: u64, cancel: bool) -> Result<bool, Error> {
        who.require_auth();
        let mut s = load(&env, id)?;
        let bit = 1 << seat(&s, &who)?;
        let (Some(sub), None) = (s.sub, s.back) else {
            return Err(Error::NotRunning);
        };
        s.marks = if cancel { s.marks | bit } else { s.marks & !bit };
        tell(&env, id, symbol_short!("vote"), &who, cancel as i128);
        let done = s.marks.count_ones() * 2 > s.seats;
        if done {
            let refund = market(&env).cancel_sub(&env.current_contract_address(), &sub);
            s.back = Some(refund / s.seats as i128);
            s.marks = 0;
            tell(&env, id, symbol_short!("cancel"), &who, refund);
        }
        env.storage().persistent().set(&id, &s);
        Ok(done)
    }

    /// Put a seat up for sale, or take it off with 0.
    pub fn ask(env: Env, who: Address, id: u64, price: i128) -> Result<(), Error> {
        who.require_auth();
        let mut s = load(&env, id)?;
        let i = seat(&s, &who)?;
        if s.sub.is_none() || s.back.is_some() {
            return Err(Error::NotRunning);
        }
        if price < 0 {
            return Err(Error::NotForSale);
        }
        s.asks.set(i, price);
        env.storage().persistent().set(&id, &s);
        tell(&env, id, symbol_short!("ask"), &who, price);
        Ok(())
    }

    /// Buy a member's seat. The money goes to them, and their vote is not passed on.
    pub fn buy(env: Env, who: Address, id: u64, from: Address, price: i128) -> Result<(), Error> {
        who.require_auth();
        let mut s = load(&env, id)?;
        let i = seat(&s, &from)?;
        if s.back.is_some() {
            return Err(Error::NotRunning);
        }
        if price == 0 || s.asks.get_unchecked(i) != price {
            return Err(Error::NotForSale);
        }
        if s.members.contains(&who) {
            return Err(Error::AlreadyIn);
        }
        s.members.set(i, who.clone());
        s.asks.set(i, 0);
        s.marks &= !(1 << i);
        env.storage().persistent().set(&id, &s);
        let token = market(&env).plan(&s.plan).token;
        TokenClient::new(&env, &token).transfer(&who, &from, &price);
        tell(&env, id, symbol_short!("buy"), &who, price);
        Ok(())
    }
}

#[cfg(test)]
mod test;
