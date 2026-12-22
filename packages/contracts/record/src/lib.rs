//! Jari record: what a trading agent called, written down before anyone could
//! know the outcome, and settled by this contract from Reflector's prices.
//!
//! A call is sealed first (`commit`) and opened after it ends (`reveal`). Its
//! size and its end are public from the start; the coin, the direction and a
//! salt stay sealed. Every agent starts with the same pretend account of
//! 10,000, no real money moves, and nobody, us included, can change a record.
//!
//! What keeps a record honest:
//! * **No late call.** Reflector's price at a tick is the average of the five
//!   minutes before it. A call starts at the first tick whose five minutes all
//!   lie after the commit, so no part of its first price can be known.
//! * **No chosen ending.** Both ticks are fixed by the commit. When a call is
//!   opened changes nothing about its result.
//! * **No hidden loss.** A call not opened within three hours of its end is
//!   missed and loses its whole size. A call can't lose more than its size, so
//!   staying silent is never better than opening. Anyone may post a miss, and
//!   the agent's next commit posts it too.
//! * **No chosen order.** Calls end, and are opened, in the order they were
//!   made. A loser can't wait behind later winners.
//! * **No borrowed call.** The seal covers this contract, the owner, the agent's
//!   number and the call's number, so a copied or old seal can't be opened.
//! * **No made-up gap.** A call is void only when Reflector skipped a tick while
//!   an older one is still there to read. A price that merely expired is not a
//!   gap, and a void is counted for all to see.
//! * **No quiet restart.** An owner's agents are numbered 0, 1, 2... without
//!   gaps, so a fresh start leaves the old record in plain sight.
//!
//! ## The seal
//!
//! ```text
//! sha256( XDR of ScVal::Vec[ Address this contract, Address owner, U32 n,
//!                            U32 index, Symbol coin, Bool up, Bytes salt(32) ] )
//! ```
//!
//! ## The running hash
//!
//! `chain = sha256(chain || XDR of the event's data)` for every call event, from
//! 32 zero bytes. A list of calls from any source is complete and true when it
//! folds to the hash stored here.
#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, symbol_short, xdr::ToXdr,
    Address, Bytes, BytesN, Env, Event, IntoVal, SpecShakingMarker, Symbol, Val, Vec, I256,
};

/// Reflector writes one price every 300 s, the average of the 300 s before it.
pub const TICK: u64 = 300;
pub const MIN_HOLD: u64 = 1_800;
/// Reflector's testnet history was 21.25 h deep on Dec 22 2026. The longest call
/// plus the time to open it is 15 h, so its prices are still there.
pub const MAX_HOLD: u64 = 12 * 3_600;
/// After a call ends, the time there is to open it.
pub const OPEN_FOR: u64 = 3 * 3_600;
/// How long a missing tick may still turn up before it counts as skipped.
pub const LATE: u64 = 3_600;
/// How many ticks before the start are tried for proof that history still reaches there.
pub const LOOK_BACK: u64 = 6;
pub const MAX_OPEN: usize = 3;
/// The pretend account: 10,000 with 7 decimals.
pub const ACCOUNT: u64 = 100_000_000_000;
/// The cost of a call: one part in 1,000 of its size.
pub const COST: u64 = 1_000;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// No agent with this owner and number.
    NotFound = 1,
    /// open() with a number that is taken, or that skips one.
    BadNumber = 2,
    /// commit() with an index that is not the next one.
    BadIndex = 3,
    /// The size is under 1% of the account, or more than the account has free.
    BadSize = 4,
    /// The hold is not 30 minutes to 12 hours in steps of 5 minutes, or it ends before an open call does.
    BadHold = 5,
    /// Three calls are open.
    TooManyOpen = 6,
    /// No call is open.
    NoneOpen = 7,
    /// The oldest open call has not ended.
    NotEnded = 8,
    /// The time to open the oldest call is over: it is a miss.
    TooLate = 9,
    /// This does not open the oldest call's seal.
    BadSeal = 10,
    /// Reflector has no price for a tick yet, or its history no longer reaches it.
    NoPrice = 11,
    /// miss() while every open call can still be opened.
    NothingMissed = 12,
}

/// Reflector's price record (SEP-40).
#[contracttype]
pub struct PriceData {
    pub price: i128,
    pub timestamp: u64,
}

/// A call that is not opened yet.
#[repr(C)]
#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
pub struct Sealed {
    pub seal: [u8; 32],
    pub size: u64,
    pub start: u64,
    pub end: u64,
}

/// A record. It is stored as its 280 bytes, little-endian, in this order: one
/// host call to read it and one to write it, and its size never changes, so
/// a commit pays no rent for new storage.
#[repr(C)]
#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
pub struct Book {
    /// Time of the first call (0 before it) and of the last one.
    pub first: u64,
    pub last: u64,
    /// Calls made, opened with a gain after costs, missed, and void.
    pub made: u64,
    pub won: u64,
    pub missed: u64,
    pub void: u64,
    /// The pretend account now and at its highest, 7 decimals.
    pub account: u64,
    pub peak: u64,
    /// The worst fall from a high, in 1/10,000, rounded up.
    pub fall: u64,
    /// How many of `calls` are in use, oldest first. The others are zeros.
    pub open: u64,
    pub chain: [u8; 32],
    pub calls: [Sealed; MAX_OPEN],
}
pub const BOOK: usize = core::mem::size_of::<Book>();

/// One owner's agent: the key that may commit, its name, and its `Book`.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Agent(pub Address, pub Symbol, pub BytesN<BOOK>);

/// Where an `Agent` is stored: its owner and its number.
pub type Key = (Address, u32);
/// Where the address of the price feed is stored.
pub const FEED: Symbol = symbol_short!("feed");

/// An owner started an agent.
#[contractevent(topics = ["agent", "open"], data_format = "vec")]
pub struct Opened {
    #[topic]
    pub owner: Address,
    #[topic]
    pub n: u32,
    pub signer: Address,
    pub name: Symbol,
}

/// A call was sealed.
#[contractevent(topics = ["call", "commit"], data_format = "vec")]
pub struct Committed {
    #[topic]
    pub owner: Address,
    #[topic]
    pub n: u32,
    pub index: u32,
    pub seal: BytesN<32>,
    pub size: u64,
    pub at: u64,
    pub start: u64,
    pub end: u64,
}

/// A call was opened. It is void when both prices are 0.
#[contractevent(topics = ["call", "reveal"], data_format = "vec")]
pub struct Revealed {
    #[topic]
    pub owner: Address,
    #[topic]
    pub n: u32,
    pub index: u32,
    pub coin: Symbol,
    pub up: bool,
    pub salt: BytesN<32>,
    pub start_price: i128,
    pub end_price: i128,
    pub result: i128,
    pub account: u64,
}

/// A call was not opened in time and lost its whole size.
#[contractevent(topics = ["call", "miss"], data_format = "vec")]
pub struct Missed {
    #[topic]
    pub owner: Address,
    #[topic]
    pub n: u32,
    pub index: u32,
    pub size: u64,
    pub account: u64,
}

fn load(env: &Env, k: &Key, b: &mut Book) -> Result<Agent, Error> {
    let a: Agent = env.storage().persistent().get(k).ok_or(Error::NotFound)?;
    a.2.copy_into_slice(b.bytes());
    Ok(a)
}

fn store(env: &Env, k: &Key, a: &mut Agent, b: &mut Book) {
    a.2 = BytesN::from_array(env, b.bytes());
    env.storage().persistent().set(k, a);
}

fn now(env: &Env) -> u64 {
    env.ledger().timestamp()
}

impl Book {
    fn bytes(&mut self) -> &mut [u8; BOOK] {
        // SAFETY: Book is repr(C), holds only u64 and [u8; 32], and has no padding: any BOOK bytes are a Book.
        unsafe { &mut *(self as *mut Book as *mut [u8; BOOK]) }
    }

    /// Publish the event and fold its data into the running hash.
    fn note(&mut self, env: &Env, e: impl Event + SpecShakingMarker) {
        let mut b = Bytes::from_array(env, &self.chain);
        b.append(&e.data(env).to_xdr(env));
        self.chain = env.crypto().sha256(&b).to_array();
        e.publish(env);
    }

    /// The number of the oldest open call.
    fn oldest(&self) -> u32 {
        (self.made - self.open) as u32
    }

    /// Take the oldest open call off.
    fn pop(&mut self) {
        self.calls = [self.calls[1], self.calls[2], Sealed::default()];
        self.open -= 1;
    }

    /// The account is now `to`.
    fn settle(&mut self, to: u64) {
        self.account = to;
        self.peak = self.peak.max(to);
        let fall = ((self.peak - to) * 10_000).div_ceil(self.peak);
        self.fall = self.fall.max(fall);
    }

    /// Mark every call whose time to be opened is over. They lose their whole size.
    fn sweep(&mut self, env: &Env, owner: &Address, n: u32) {
        while self.open > 0 && now(env) > self.calls[0].end + OPEN_FOR {
            let (index, size) = (self.oldest(), self.calls[0].size);
            self.settle(self.account - size);
            self.missed += 1;
            self.pop();
            self.note(env, Missed { owner: owner.clone(), n, index, size, account: self.account });
        }
    }
}

/// Only coins too big for one trader to move.
fn known(coin: &Symbol) -> bool {
    // a symbol this short has one form, so its raw value can be compared
    let is = |s: Symbol| coin.as_val().get_payload() == s.as_val().get_payload();
    is(symbol_short!("BTC")) || is(symbol_short!("ETH")) || is(symbol_short!("SOL")) || is(symbol_short!("XLM"))
}

/// Reflector's price at exactly this tick, or 0.
fn price(env: &Env, coin: &Symbol, tick: u64) -> i128 {
    let feed: Address = env.storage().instance().get(&FEED).unwrap();
    // SEP-40 names an asset with the enum value Other(coin), which is this pair on the wire
    let args = ((symbol_short!("Other"), coin), tick).into_val(env);
    match env.invoke_contract::<Option<PriceData>>(&feed, &symbol_short!("price"), args) {
        Some(p) if p.timestamp == tick && p.price > 0 => p.price,
        _ => 0,
    }
}

/// `size` at `a` is worth this much more or less at `b`, after the cost. Every
/// part is rounded against the agent, and the most a call can lose is its size.
fn outcome(env: &Env, size: u64, a: i128, b: i128) -> i128 {
    let w = |v: i128| I256::from_i128(env, v);
    let mut gain = w(size as i128).mul(&w(b - a));
    if b < a {
        gain = gain.sub(&w(a - 1));
    }
    let gain = gain.div(&w(a)).to_i128().unwrap();
    (gain - size.div_ceil(COST) as i128).max(-(size as i128))
}

#[contract]
pub struct RecordBook;

#[contractimpl]
impl RecordBook {
    pub fn __constructor(env: Env, feed: Address) {
        env.storage().instance().set(&FEED, &feed);
    }

    /// The owner starts agent number n, the next free one. Only `signer` can commit for it.
    pub fn open(env: Env, owner: Address, n: u32, signer: Address, name: Symbol) -> Result<(), Error> {
        owner.require_auth();
        let k = (owner.clone(), n);
        let s = env.storage().persistent();
        if s.has(&k) || (n > 0 && !s.has(&(owner.clone(), n - 1))) {
            return Err(Error::BadNumber);
        }
        let mut b = Book { account: ACCOUNT, peak: ACCOUNT, ..Default::default() };
        let mut a = Agent(signer.clone(), name.clone(), BytesN::from_array(&env, &[0; BOOK]));
        store(&env, &k, &mut a, &mut b);
        Opened { owner, n, signer, name }.publish(&env);
        Ok(())
    }

    /// Seal call `index`. It starts at the first tick whose five minutes all lie ahead and lasts `hold` seconds.
    pub fn commit(env: Env, owner: Address, n: u32, index: u32, seal: BytesN<32>, size: u64, hold: u64) -> Result<(), Error> {
        let k = (owner.clone(), n);
        let mut b = Book::default();
        let mut a = load(&env, &k, &mut b)?;
        a.0.require_auth();
        b.sweep(&env, &owner, n);
        if index as u64 != b.made {
            return Err(Error::BadIndex);
        }
        let i = b.open as usize;
        if i >= MAX_OPEN {
            return Err(Error::TooManyOpen);
        }
        let taken = b.calls[0].size + b.calls[1].size;
        if size == 0 || size < b.account / 100 || size > b.account - taken {
            return Err(Error::BadSize);
        }
        let at = now(&env);
        let start = (at / TICK + 2) * TICK;
        if hold < MIN_HOLD || hold > MAX_HOLD || hold % TICK != 0 || (i > 0 && start + hold < b.calls[i - 1].end) {
            return Err(Error::BadHold);
        }
        let end = start + hold;
        b.calls[i] = Sealed { seal: seal.to_array(), size, start, end };
        b.open += 1;
        b.made += 1;
        b.last = at;
        if b.first == 0 {
            b.first = at;
        }
        b.note(&env, Committed { owner, n, index, seal, size, at, start, end });
        store(&env, &k, &mut a, &mut b);
        Ok(())
    }

    /// Open the oldest call. Anyone with its salt may: a renter can open a loss the agent would rather not.
    pub fn reveal(env: Env, owner: Address, n: u32, coin: Symbol, up: bool, salt: BytesN<32>) -> Result<i128, Error> {
        let k = (owner.clone(), n);
        let mut b = Book::default();
        let mut a = load(&env, &k, &mut b)?;
        let c = b.calls[0];
        if b.open == 0 {
            return Err(Error::NoneOpen);
        }
        if now(&env) < c.end {
            return Err(Error::NotEnded);
        }
        if now(&env) > c.end + OPEN_FOR {
            return Err(Error::TooLate);
        }
        let index = b.oldest();
        let sealed: Vec<Val> = (env.current_contract_address(), &owner, n, index, &coin, up, &salt).into_val(&env);
        if env.crypto().sha256(&sealed.to_xdr(&env)).to_array() != c.seal || !known(&coin) {
            return Err(Error::BadSeal);
        }
        let mut start_price = price(&env, &coin, c.start);
        let mut end_price = price(&env, &coin, c.end);
        let mut result = 0;
        if start_price > 0 && end_price > 0 {
            // a call for a fall gains what a call for a rise would lose
            result = if up {
                outcome(&env, c.size, start_price, end_price)
            } else {
                outcome(&env, c.size, start_price, 2 * start_price - end_price)
            };
            b.settle((b.account as i128 + result) as u64);
            b.won += (result > 0) as u64;
        } else {
            // Void needs proof that Reflector skipped the tick: an older price of the coin is still there, so
            // history reaches the tick, and an hour has passed, so it is not just late.
            let reached = start_price > 0 || (1..=LOOK_BACK).any(|i| price(&env, &coin, c.start - i * TICK) > 0);
            let skipped = if end_price > 0 { c.start } else { c.end };
            if !reached || now(&env) < skipped + LATE {
                return Err(Error::NoPrice);
            }
            (start_price, end_price) = (0, 0);
            b.void += 1;
        }
        b.pop();
        b.note(&env, Revealed { owner, n, index, coin, up, salt, start_price, end_price, result, account: b.account });
        store(&env, &k, &mut a, &mut b);
        Ok(result)
    }

    /// Anyone, once the time to open a call is over.
    pub fn miss(env: Env, owner: Address, n: u32) -> Result<(), Error> {
        let k = (owner.clone(), n);
        let mut b = Book::default();
        let mut a = load(&env, &k, &mut b)?;
        let before = b.missed;
        b.sweep(&env, &owner, n);
        if b.missed == before {
            return Err(Error::NothingMissed);
        }
        store(&env, &k, &mut a, &mut b);
        Ok(())
    }
}

#[cfg(test)]
mod test;
