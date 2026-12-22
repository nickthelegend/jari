//! Each way to cheat a record is tried here, by name. The price feed is a
//! stand-in with Reflector's own habits (checked on testnet, Dec 22 2026): one
//! price per 300 s tick, any other time is rounded down to its tick, a price
//! not written yet or already expired is None.
extern crate std;
use super::*;
use soroban_sdk::{
    testutils::{Address as _, Events as _, Ledger, MockAuth, MockAuthInvoke},
    xdr, Map, TryFromVal,
};
use std::vec::Vec as StdVec;

const T0: u64 = 1_800_000_000; // a tick
const U: u64 = 10_000_000;
const H: u64 = 3_600;
const P: i128 = 100_000_000_000_000; // one dollar

#[contract]
struct Feed;
#[contractimpl]
impl Feed {
    pub fn put(env: Env, coin: Symbol, tick: u64, price: i128) {
        let mut m: Map<(Symbol, u64), i128> = env.storage().instance().get(&0).unwrap_or(Map::new(&env));
        m.set((coin, tick), price);
        env.storage().instance().set(&0, &m);
    }
    pub fn cut(env: Env, coin: Symbol, tick: u64) {
        let mut m: Map<(Symbol, u64), i128> = env.storage().instance().get(&0).unwrap();
        m.remove((coin, tick));
        env.storage().instance().set(&0, &m);
    }
    pub fn price(env: Env, asset: (Symbol, Symbol), timestamp: u64) -> Option<PriceData> {
        assert_eq!(asset.0, symbol_short!("Other"));
        let m: Map<(Symbol, u64), i128> = env.storage().instance().get(&0)?;
        let tick = timestamp / 300 * 300;
        m.get((asset.1, tick)).map(|price| PriceData { price, timestamp: tick })
    }
}

#[derive(Clone)]
struct Call {
    owner: Address,
    n: u32,
    index: u32,
    coin: Symbol,
    up: bool,
    salt: BytesN<32>,
}

struct W {
    env: Env,
    feed: FeedClient<'static>,
    c: RecordBookClient<'static>,
    owner: Address,
    signer: Address,
    /// The data of every call event of (owner, 0), in order.
    log: StdVec<Val>,
}

/// The contract under test: this crate's code, or the built file that RECORD_WASM names, the one that is deployed.
fn book(env: &Env, feed: &Address) -> RecordBookClient<'static> {
    let id = match std::env::var("RECORD_WASM") {
        Ok(file) => env.register(std::fs::read(file).unwrap().as_slice(), (feed.clone(),)),
        Err(_) => env.register(RecordBook, (feed.clone(),)),
    };
    RecordBookClient::new(env, &id)
}

fn world() -> W {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(T0);
    let feed = FeedClient::new(&env, &env.register(Feed, ()));
    let c = book(&env, &feed.address);
    let owner = Address::generate(&env);
    let signer = Address::generate(&env);
    c.open(&owner, &0, &signer, &symbol_short!("trend"));
    W { env, feed, c, owner, signer, log: StdVec::new() }
}

impl W {
    fn at(&self, t: u64) {
        self.env.ledger().set_timestamp(t);
    }
    fn agent(&self, owner: &Address, n: u32) -> (Agent, Book) {
        self.env.as_contract(&self.c.address, || {
            let mut b = Book::default();
            let a = load(&self.env, &(owner.clone(), n), &mut b).unwrap();
            (a, b)
        })
    }
    fn book(&self) -> Book {
        self.agent(&self.owner, 0).1
    }
    fn call(&self, coin: &str, up: bool, salt: u8) -> Call {
        Call {
            owner: self.owner.clone(),
            n: 0,
            index: self.book().made as u32,
            coin: Symbol::new(&self.env, coin),
            up,
            salt: BytesN::from_array(&self.env, &[salt; 32]),
        }
    }
    /// The seal, built from the written format and not with the contract's code.
    fn seal(&self, c: &Call) -> BytesN<32> {
        let v = |x: Val| xdr::ScVal::try_from_val(&self.env, &x).unwrap();
        let items = std::vec![
            xdr::ScVal::Address(xdr::ScAddress::from(&self.c.address)),
            xdr::ScVal::Address(xdr::ScAddress::from(&c.owner)),
            xdr::ScVal::U32(c.n),
            xdr::ScVal::U32(c.index),
            v(c.coin.to_val()),
            xdr::ScVal::Bool(c.up),
            v(c.salt.to_val()),
        ];
        use xdr::WriteXdr;
        let raw = xdr::ScVal::Vec(Some(xdr::ScVec(items.try_into().unwrap()))).to_xdr(xdr::Limits::none()).unwrap();
        self.env.crypto().sha256(&Bytes::from_slice(&self.env, &raw)).into()
    }
    /// Keep the event data of the last invocation.
    fn keep(&mut self) {
        let mine = self.env.events().all().filter_by_contract(&self.c.address);
        for e in mine.events() {
            let xdr::ContractEventBody::V0(b) = &e.body;
            self.log.push(Val::try_from_val(&self.env, &b.data).unwrap());
        }
    }
    fn commit(&mut self, c: &Call, size: u64, hold: u64) -> (u64, u64) {
        self.c.commit(&c.owner, &c.n, &c.index, &self.seal(c), &size, &hold);
        self.keep();
        let b = self.agent(&c.owner, c.n).1;
        let s = b.calls[b.open as usize - 1];
        (s.start, s.end)
    }
    fn put(&self, coin: &str, tick: u64, price: i128) {
        self.feed.put(&Symbol::new(&self.env, coin), &tick, &price);
    }
    fn reveal(&mut self, c: &Call) -> i128 {
        let r = self.c.reveal(&c.owner, &c.n, &c.coin, &c.up, &c.salt);
        self.keep();
        r
    }
    fn refuse(&self, c: &Call) -> Error {
        self.c.try_reveal(&c.owner, &c.n, &c.coin, &c.up, &c.salt).unwrap_err().unwrap()
    }
    fn refuse_commit(&self, c: &Call, size: u64, hold: u64) -> Error {
        self.c.try_commit(&c.owner, &c.n, &c.index, &self.seal(c), &size, &hold).unwrap_err().unwrap()
    }
    /// Commit 1,000 now, write both prices, and stand at the end of the call.
    fn done(&mut self, c: &Call, hold: u64, a: i128, b: i128) -> u64 {
        let (start, end) = self.commit(c, 1_000 * U, hold);
        let coin = std::string::ToString::to_string(&c.coin);
        self.put(&coin, start, a);
        self.put(&coin, end, b);
        self.at(end);
        end
    }
}

#[test]
fn a_call_that_was_right_and_one_that_was_wrong() {
    let mut w = world();
    let c = w.call("BTC", true, 1);
    w.done(&c, H, 100 * P, 110 * P);
    // 1,000 up 10% is 100, less 0.1% of 1,000
    assert_eq!(w.reveal(&c), 99 * U as i128);
    let c = w.call("ETH", false, 2);
    w.done(&c, H, 100 * P, 110 * P);
    assert_eq!(w.reveal(&c), -101 * U as i128);
    let b = w.book();
    assert_eq!((b.made, b.won, b.missed, b.void, b.open), (2, 1, 0, 0, 0));
    assert_eq!(b.account, 9_998 * U);
    assert_eq!(b.peak, 10_099 * U);
    assert_eq!(b.fall, 101, "101 / 10,099 is 1.00009%, rounded up");
    assert_eq!(b.first, T0);
}

#[test]
fn cheat_a_late_commit_no_part_of_the_first_price_is_known() {
    // For every second between two ticks, and on both of them: the five minutes the start price
    // averages begin after the commit, and the wait is never more than ten minutes.
    for s in 0..=300 {
        let mut w = world();
        w.at(T0 + s);
        let c = w.call("BTC", true, 1);
        let (start, end) = w.commit(&c, 1_000 * U, H);
        assert_eq!(start % TICK, 0);
        assert!(start - TICK > T0 + s, "second {s}");
        assert!(start - (T0 + s) <= 2 * TICK);
        assert_eq!(end, start + H);
    }
    // right on a tick: neither the price of that tick nor the next one
    let mut w = world();
    let c = w.call("BTC", true, 1);
    assert_eq!(w.commit(&c, 1_000 * U, H).0, T0 + 600);
}

#[test]
fn cheat_open_before_the_end() {
    let mut w = world();
    let c = w.call("BTC", true, 1);
    let end = w.done(&c, H, 100 * P, 110 * P);
    w.at(end - 1);
    assert_eq!(w.refuse(&c), Error::NotEnded);
    w.at(end);
    w.reveal(&c);
}

#[test]
fn cheat_a_changed_reveal() {
    let mut w = world();
    let c = w.call("BTC", true, 1);
    w.done(&c, H, 100 * P, 90 * P);
    w.put("ETH", w.book().calls[0].start, P);
    w.put("ETH", w.book().calls[0].end, 2 * P);
    let flip = Call { up: false, ..c.clone() };
    let coin = Call { coin: symbol_short!("ETH"), ..c.clone() };
    let salt = Call { salt: BytesN::from_array(&w.env, &[2; 32]), ..c.clone() };
    for bad in [flip, coin, salt] {
        assert_eq!(w.refuse(&bad), Error::BadSeal);
    }
    assert_eq!(w.book().open, 1);
    assert!(w.reveal(&c) < 0);
}

#[test]
fn cheat_someone_elses_commit() {
    let mut w = world();
    let thief = Address::generate(&w.env);
    w.c.open(&thief, &0, &thief, &symbol_short!("copy"));
    w.c.open(&w.owner, &1, &w.signer, &symbol_short!("two"));
    let c = w.call("BTC", true, 1);
    let seal = w.seal(&c);
    let end = w.done(&c, H, 100 * P, 110 * P);
    w.at(T0);
    // the same seal in a stranger's record, and in the same owner's other one
    w.c.commit(&thief, &0, &0, &seal, &(1_000 * U), &H);
    w.c.commit(&w.owner, &1, &0, &seal, &(1_000 * U), &H);
    w.at(end);
    w.reveal(&c); // now everyone knows the coin, the direction and the salt
    let theirs = Call { owner: thief.clone(), ..c.clone() };
    assert_eq!(w.refuse(&theirs), Error::BadSeal);
    let other = Call { n: 1, ..c.clone() };
    assert_eq!(w.refuse(&other), Error::BadSeal);
    // the copy costs its owner the whole size
    w.at(end + OPEN_FOR + 1);
    w.c.miss(&thief, &0);
    assert_eq!(w.agent(&thief, 0).1.account, 9_000 * U);
}

#[test]
fn cheat_an_old_seal_again() {
    let mut w = world();
    let c = w.call("BTC", true, 1);
    w.done(&c, H, 100 * P, 110 * P);
    w.reveal(&c);
    // call 1 with the seal of call 0
    let old = w.seal(&c);
    w.c.commit(&w.owner, &0, &1, &old, &(1_000 * U), &H);
    let s = w.book().calls[0];
    w.put("BTC", s.start, 100 * P);
    w.put("BTC", s.end, 110 * P);
    w.at(s.end);
    assert_eq!(w.refuse(&c), Error::BadSeal);
    // and the same salt on a new call gives another seal
    let again = Call { index: 1, ..c.clone() };
    assert_ne!(w.seal(&again), old);
}

#[test]
fn cheat_the_seal_of_another_contract() {
    let mut w = world();
    let c = w.call("BTC", true, 1);
    let first = w.seal(&c);
    let there = book(&w.env, &w.feed.address);
    there.open(&w.owner, &0, &w.signer, &symbol_short!("trend"));
    there.commit(&w.owner, &0, &0, &first, &(1_000 * U), &H);
    w.done(&c, H, 100 * P, 110 * P);
    let r = there.try_reveal(&w.owner, &0, &c.coin, &c.up, &c.salt);
    assert_eq!(r.unwrap_err().unwrap(), Error::BadSeal);
}

#[test]
fn cheat_two_reveals() {
    let mut w = world();
    let a = w.call("BTC", true, 1);
    w.commit(&a, 1_000 * U, H);
    let b = w.call("BTC", true, 1); // same coin, direction and salt
    let end = w.done(&b, H, 100 * P, 110 * P);
    w.reveal(&a);
    // the same coin, direction and salt again: they name call 1 now, which was sealed for itself and is a call of its own
    let first = w.book().account;
    w.at(end);
    w.reveal(&b);
    assert_eq!(w.refuse(&b), Error::NoneOpen);
    assert_eq!(w.book().account - first, 99 * U);
    assert_eq!(w.book().won, 2);
}

#[test]
fn cheat_hiding_a_loser() {
    let mut w = world();
    let c = w.call("BTC", true, 1);
    let end = w.done(&c, H, 100 * P, 99 * P);
    // while it can still be opened it is not a miss
    w.at(end + OPEN_FOR);
    assert_eq!(w.c.try_miss(&w.owner, &0).unwrap_err().unwrap(), Error::NothingMissed);
    // one second later it can't be opened, and anyone may post the miss: no signature is asked for
    w.at(end + OPEN_FOR + 1);
    assert_eq!(w.refuse(&c), Error::TooLate);
    w.env.set_auths(&[]);
    w.c.miss(&w.owner, &0);
    w.keep();
    let b = w.book();
    assert_eq!((b.made, b.won, b.missed, b.open), (1, 0, 1, 0));
    assert_eq!(b.account, 9_000 * U, "the whole 1,000, where opening it would have cost 11");
    assert_eq!(b.fall, 1_000);
    assert_eq!(w.c.try_miss(&w.owner, &0).unwrap_err().unwrap(), Error::NothingMissed, "never twice");
}

#[test]
fn cheat_hiding_a_loser_behind_the_next_commit() {
    let mut w = world();
    let c = w.call("BTC", true, 1);
    let end = w.done(&c, H, 100 * P, 99 * P);
    w.at(end + OPEN_FOR + 1);
    let next = w.call("BTC", true, 2);
    w.commit(&next, 1_000 * U, H);
    let b = w.book();
    assert_eq!((b.made, b.missed, b.open, b.account), (2, 1, 1, 9_000 * U));
}

#[test]
fn cheat_winners_first() {
    let mut w = world();
    let loser = w.call("BTC", true, 1);
    w.commit(&loser, 1_000 * U, H);
    let winner = w.call("ETH", true, 2);
    let end = w.done(&winner, H, 100 * P, 120 * P);
    w.put("BTC", w.book().calls[0].start, 100 * P);
    w.put("BTC", w.book().calls[0].end, 50 * P);
    w.at(end);
    assert_eq!(w.refuse(&winner), Error::BadSeal, "the older call comes first");
    assert!(w.reveal(&loser) < 0);
    assert!(w.reveal(&winner) > 0);
    // nor can a later call be made to end before an older one
    let long = w.call("BTC", true, 3);
    w.commit(&long, 1_000 * U, 4 * H);
    let short = w.call("BTC", true, 4);
    assert_eq!(w.refuse_commit(&short, 1_000 * U, H), Error::BadHold);
}

#[test]
fn cheat_choosing_the_reveal_time() {
    let mut out = StdVec::new();
    for wait in [0, 1, 299, 300, H, OPEN_FOR] {
        let mut w = world();
        let c = w.call("SOL", true, 1);
        let end = w.done(&c, H, 100 * P, 103 * P);
        for i in 1..=36 {
            w.put("SOL", end + i * TICK, (103 + i as i128) * P); // it keeps rising after the end
        }
        w.at(end + wait);
        out.push((w.reveal(&c), w.book().account, w.book().chain));
    }
    assert!(out.windows(2).all(|x| x[0] == x[1]));
}

#[test]
fn cheat_calls_larger_than_the_account() {
    let mut w = world();
    let c = w.call("BTC", true, 1);
    assert_eq!(w.refuse_commit(&c, 10_000 * U + 1, H), Error::BadSize);
    assert_eq!(w.refuse_commit(&c, 0, H), Error::BadSize);
    // crumbs that only pad the count of wins
    assert_eq!(w.refuse_commit(&c, 100 * U - 1, H), Error::BadSize);
    w.commit(&c, 6_000 * U, H);
    let d = w.call("BTC", false, 2);
    assert_eq!(w.refuse_commit(&d, 4_000 * U + 1, H), Error::BadSize);
    w.commit(&d, 3_900 * U, H);
    let e = w.call("BTC", false, 3);
    assert_eq!(w.refuse_commit(&e, 100 * U + 1, H), Error::BadSize);
    w.commit(&e, 100 * U, H);
    let f = w.call("BTC", false, 4);
    assert_eq!(w.refuse_commit(&f, 100 * U, H), Error::TooManyOpen);
    // all three missed: the account is empty, never below zero, and can't call again
    w.at(T0 + 2 * H + OPEN_FOR);
    w.c.miss(&w.owner, &0);
    assert_eq!((w.book().account, w.book().missed, w.book().fall), (0, 3, 10_000));
    let g = w.call("BTC", true, 5);
    assert_eq!(w.refuse_commit(&g, 1, H), Error::BadSize);
}

#[test]
fn a_short_can_lose_its_size_and_no_more() {
    let mut w = world();
    let c = w.call("SOL", false, 1);
    w.done(&c, H, 100 * P, 350 * P);
    assert_eq!(w.reveal(&c), -1_000 * U as i128, "the same as a miss, never worse");
}

#[test]
fn a_hold_outside_the_limits() {
    let w = world();
    let c = w.call("BTC", true, 1);
    for hold in [0, MIN_HOLD - TICK, MIN_HOLD + 1, MAX_HOLD + TICK, u64::MAX / 300 * 300] {
        assert_eq!(w.refuse_commit(&c, 1_000 * U, hold), Error::BadHold);
    }
}

#[test]
fn a_commit_that_arrives_out_of_turn() {
    let mut w = world();
    let c = w.call("BTC", true, 1);
    let early = Call { index: 1, ..c.clone() };
    assert_eq!(w.refuse_commit(&early, 1_000 * U, H), Error::BadIndex);
    w.commit(&c, 1_000 * U, H);
    assert_eq!(w.refuse_commit(&c, 1_000 * U, H), Error::BadIndex, "the same one twice");
}

#[test]
fn only_the_signer_commits() {
    let w = world();
    let c = w.call("BTC", true, 1);
    let seal = w.seal(&c);
    let args = (&w.owner, 0u32, 0u32, &seal, 1_000 * U, H).into_val(&w.env);
    for (who, ok) in [(&w.owner, false), (&Address::generate(&w.env), false), (&w.signer, true)] {
        let invoke = MockAuthInvoke { contract: &w.c.address, fn_name: "commit", args: Clone::clone(&args), sub_invokes: &[] };
        w.env.mock_auths(&[MockAuth { address: who, invoke: &invoke }]);
        assert_eq!(w.c.try_commit(&w.owner, &0, &0, &seal, &(1_000 * U), &H).is_ok(), ok);
    }
}

#[test]
fn only_the_owner_opens_an_agent_and_numbers_leave_no_gap() {
    let w = world();
    let name = symbol_short!("x");
    let bad = |n: u32| w.c.try_open(&w.owner, &n, &w.signer, &name).unwrap_err().unwrap();
    assert_eq!(bad(0), Error::BadNumber, "a bad record can't be started over");
    assert_eq!(bad(2), Error::BadNumber, "2 would hide that there is no 1");
    w.c.open(&w.owner, &1, &w.signer, &name);
    w.env.set_auths(&[]);
    assert!(w.c.try_open(&w.owner, &2, &w.signer, &name).is_err());
}

#[test]
fn anyone_with_the_salt_can_open_a_loss() {
    let mut w = world();
    let c = w.call("BTC", true, 1);
    w.done(&c, H, 100 * P, 80 * P);
    w.env.set_auths(&[]);
    assert_eq!(w.reveal(&c), -201 * U as i128);
}

#[test]
fn a_price_that_is_not_there_yet() {
    let mut w = world();
    let c = w.call("BTC", true, 1);
    let (start, end) = w.commit(&c, 1_000 * U, H);
    w.put("BTC", start, 100 * P);
    w.at(end + LATE - 1);
    assert_eq!(w.refuse(&c), Error::NoPrice);
    w.put("BTC", end, 101 * P);
    assert_eq!(w.reveal(&c), 9 * U as i128);
}

#[test]
fn a_tick_reflector_skipped_is_void() {
    for skip_start in [true, false] {
        let mut w = world();
        let c = w.call("BTC", true, 1);
        let (start, end) = w.commit(&c, 1_000 * U, H);
        w.put("BTC", start - TICK, 100 * P);
        w.put("BTC", if skip_start { end } else { start }, 200 * P);
        w.at(end + LATE);
        assert_eq!(w.reveal(&c), 0);
        let b = w.book();
        assert_eq!((b.made, b.won, b.missed, b.void, b.open, b.account, b.fall), (1, 0, 0, 1, 0, ACCOUNT, 0));
    }
}

#[test]
fn cheat_waiting_until_the_first_price_expires() {
    let mut w = world();
    for i in 0..12 {
        w.put("BTC", T0 - i * TICK, 100 * P);
    }
    let c = w.call("BTC", true, 1);
    let end = w.done(&c, H, 100 * P, 50 * P);
    // history now begins after the start tick: every older price is gone with it
    let btc = symbol_short!("BTC");
    for i in 0..12 {
        w.feed.cut(&btc, &(T0 - i * TICK));
    }
    w.feed.cut(&btc, &w.book().calls[0].start);
    w.at(end + OPEN_FOR);
    assert_eq!(w.refuse(&c), Error::NoPrice, "expired is not skipped");
    w.at(end + OPEN_FOR + 1);
    w.c.miss(&w.owner, &0);
    assert_eq!((w.book().void, w.book().missed, w.book().account), (0, 1, 9_000 * U));
}

#[test]
fn cheat_a_coin_that_has_no_price() {
    let mut w = world();
    // sealed on a coin that isn't on the list, even one with prices of its own
    let c = w.call("DOGE", true, 1);
    let end = w.done(&c, H, 100 * P, 500 * P);
    w.at(end + LATE);
    assert_eq!(w.refuse(&c), Error::BadSeal);
    w.at(end + OPEN_FOR + 1);
    w.c.miss(&w.owner, &0);
    assert_eq!((w.book().void, w.book().missed), (0, 1));
}

#[test]
fn a_price_of_zero_or_less_is_no_price() {
    let mut w = world();
    let c = w.call("BTC", true, 1);
    let end = w.done(&c, H, 100 * P, 0);
    assert_eq!(w.refuse(&c), Error::NoPrice);
    w.put("BTC", end, -5);
    assert_eq!(w.refuse(&c), Error::NoPrice);
}

#[test]
fn an_agent_that_stops() {
    let mut w = world();
    let c = w.call("BTC", true, 1);
    w.commit(&c, 2_000 * U, H);
    let d = w.call("BTC", true, 2);
    w.at(T0 + 900);
    w.commit(&d, 3_000 * U, H);
    // months later one call by anyone settles everything it left behind
    w.at(T0 + 90 * 86_400);
    w.env.set_auths(&[]);
    w.c.miss(&w.owner, &0);
    let b = w.book();
    assert_eq!((b.missed, b.open, b.account), (2, 0, 5_000 * U));
    assert_eq!(b.last, T0 + 900, "and the record says when it last called");
}

/// A small fixed generator, so a failure can be run again.
struct Rand(u64);
impl Rand {
    fn next(&mut self, below: u64) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0 % below
    }
}

#[test]
fn rounding_never_favours_the_agent() {
    let env = Env::default();
    let mut r = Rand(7);
    for _ in 0..20_000 {
        let size = r.next(1 << 40) + 1;
        let a = r.next(1 << 40) as i128 + 1;
        let b = r.next(1 << 40) as i128 + 1;
        let got = outcome(&env, size, a, b);
        // exact result times 1000·a, in whole numbers
        let exact = size as i128 * (b - a) * 1_000 - size as i128 * a;
        assert!(got * 1_000 * a <= exact.max(-(size as i128) * 1_000 * a), "{size} {a} {b}");
        assert!((got + 2) * 1_000 * a > exact, "and it is less than two units off");
        assert!(got >= -(size as i128));
    }
}

#[test]
fn a_long_random_life_keeps_its_sums_its_size_and_its_hash() {
    let mut w = world();
    let mut r = Rand(99);
    let mut t = T0;
    let mut open: StdVec<Call> = StdVec::new();
    let mut sum = 0i128;
    let len = |w: &W| w.agent(&w.owner, 0).0.to_xdr(&w.env).len();
    let first = len(&w);
    for _ in 0..200 {
        t += r.next(2 * H) + 1;
        w.at(t);
        let b = w.book();
        if b.open > 0 && t >= b.calls[0].end && r.next(4) > 0 {
            if t <= b.calls[0].end + OPEN_FOR {
                let c = open.remove(0);
                let coin = std::string::ToString::to_string(&c.coin);
                w.put(&coin, b.calls[0].start, (90 + r.next(20) as i128) * P);
                w.put(&coin, b.calls[0].end, (90 + r.next(20) as i128) * P);
                sum += w.reveal(&c);
            } else {
                w.c.miss(&w.owner, &0);
                w.keep();
            }
        } else {
            let coin = ["BTC", "ETH", "SOL", "XLM"][r.next(4) as usize];
            let c = w.call(coin, r.next(2) == 0, r.next(250) as u8);
            let size = b.account / (3 + r.next(90));
            let ok = w.c.try_commit(&c.owner, &c.n, &c.index, &w.seal(&c), &size, &(MIN_HOLD * (1 + r.next(4)))).is_ok();
            if ok {
                w.keep();
                open.push(c);
            }
        }
        // calls the sweep took off
        let after = w.book();
        while open.len() as u64 > after.open {
            open.remove(0);
        }
        assert_eq!(len(&w), first, "a commit never pays for new storage");
    }
    let b = w.book();
    let missed: i128 = w
        .log
        .iter()
        .filter_map(|v| <(u32, u64, u64)>::try_from_val(&w.env, v).ok().filter(|_| Vec::<Val>::try_from_val(&w.env, v).unwrap().len() == 3))
        .map(|m| m.1 as i128)
        .sum();
    assert_eq!(b.account as i128, ACCOUNT as i128 + sum - missed);
    assert!(b.made > 60 && b.missed > 3 && b.won > 5);
    // anyone can fold the events again and must land on the stored hash
    let fold = |log: &[Val]| {
        log.iter().fold([0u8; 32], |h, v| {
            let mut x = Bytes::from_array(&w.env, &h);
            x.append(&v.to_xdr(&w.env));
            w.env.crypto().sha256(&x).to_array()
        })
    };
    assert_eq!(fold(&w.log), b.chain);
    // leave one loss out, or swap two calls, and it doesn't
    let mut less = w.log.clone();
    less.remove(40);
    assert_ne!(fold(&less), b.chain);
    let mut swapped = w.log.clone();
    swapped.swap(10, 11);
    assert_ne!(fold(&swapped), b.chain);
}

#[test]
fn the_stored_bytes_are_where_the_sdk_reads_them() {
    let mut w = world();
    let c = w.call("BTC", true, 1);
    let (start, end) = w.commit(&c, 2_500 * U, H);
    let raw = w.agent(&w.owner, 0).0 .2.to_array();
    assert_eq!(raw.len(), 280);
    let at = |o: usize| u64::from_le_bytes(raw[o..o + 8].try_into().unwrap());
    let b = w.book();
    assert_eq!([at(0), at(8), at(16), at(24), at(32), at(40)], [T0, T0, 1, 0, 0, 0]);
    assert_eq!([at(48), at(56), at(64), at(72)], [ACCOUNT, ACCOUNT, 0, 1]);
    assert_eq!(raw[80..112], b.chain);
    assert_eq!(raw[112..144], w.seal(&c).to_array());
    assert_eq!([at(144), at(152), at(160)], [2_500 * U, start, end]);
    assert_eq!(raw[168..], [0; 112]);
}

/// The tests above use a stand-in feed. These use Reflector's own contract and real prices, copied from testnet's public
/// ledger by scripts/reflector-fixture.ts.
mod reflector {
    use super::*;
    use soroban_ledger_snapshot::LedgerSnapshot;
    use std::{boxed::Box, collections::BTreeMap, println};
    use xdr::{Limits, ReadXdr};

    struct Real {
        env: Env,
        c: RecordBookClient<'static>,
        owner: Address,
        last: u64,
        prices: BTreeMap<u64, i128>,
    }

    /// Testnet's Reflector, with the ticks in `gone` taken out.
    fn real(gone: impl Fn(u64, u64) -> bool) -> Real {
        let f: serde_json::Value = serde_json::from_str(include_str!("../testdata/reflector.json")).unwrap();
        let last = f["last"].as_u64().unwrap();
        let prices = f["prices"].as_object().unwrap().iter();
        let prices: BTreeMap<u64, i128> = prices.map(|(t, p)| (t.parse().unwrap(), p.as_str().unwrap().parse().unwrap())).collect();
        let mut s = LedgerSnapshot::default();
        for e in f["entries"].as_array().unwrap() {
            let key = xdr::LedgerKey::from_xdr_base64(e["key"].as_str().unwrap(), Limits::none()).unwrap();
            let entry = xdr::LedgerEntry::from_xdr_base64(e["entry"].as_str().unwrap(), Limits::none()).unwrap();
            // a tick is a temporary entry under its time in milliseconds
            if let xdr::LedgerKey::ContractData(xdr::LedgerKeyContractData { key: xdr::ScVal::U64(ms), .. }) = &key {
                if gone(ms / 1000, last) {
                    continue;
                }
            }
            s.ledger_entries.push((Box::new(key), (Box::new(entry), e["liveUntil"].as_u64().map(|l| l as u32))));
        }
        let mut info = Env::default().ledger().get();
        info.sequence_number = f["ledger"].as_u64().unwrap() as u32;
        info.timestamp = last;
        s.set_ledger_info(info);
        let env = Env::from_ledger_snapshot(s);
        env.mock_all_auths();
        let c = book(&env, &Address::from_str(&env, f["feed"].as_str().unwrap()));
        let owner = Address::generate(&env);
        c.open(&owner, &0, &owner, &symbol_short!("trend"));
        Real { env, c, owner, last, prices }
    }

    /// Commit at `at`, stand at `then`, and open it.
    fn play(r: &Real, at: u64, then: u64) -> Result<i128, Error> {
        r.env.ledger().set_timestamp(at);
        let salt = BytesN::from_array(&r.env, &[9; 32]);
        let v: Vec<Val> = (&r.c.address, &r.owner, 0u32, 0u32, symbol_short!("BTC"), true, &salt).into_val(&r.env);
        let seal = r.env.crypto().sha256(&v.to_xdr(&r.env)).into();
        r.c.commit(&r.owner, &0, &0, &seal, &(1_000 * U), &MIN_HOLD);
        r.env.ledger().set_timestamp(then);
        match r.c.try_reveal(&r.owner, &0, &symbol_short!("BTC"), &true, &salt) {
            Ok(x) => Ok(x.unwrap()),
            Err(e) => Err(e.unwrap()),
        }
    }

    #[test]
    fn a_call_on_real_prices() {
        let r = real(|_, _| false);
        let at = r.last - 9_000;
        let (a, b) = (r.prices[&(at + 600)], r.prices[&(at + 600 + MIN_HOLD)]);
        assert_ne!(a, b);
        // worked out here in plain whole numbers, without the contract's code
        let size = 1_000 * U as i128;
        let want = (size * (b - a)).div_euclid(a) - U as i128;
        assert_eq!(play(&r, at, r.last), Ok(want));
    }

    #[test]
    fn real_reflector_says_none_for_a_tick_ahead_of_time() {
        let r = real(|_, _| false);
        // the end lies one tick after the last price there is
        let at = r.last + TICK - MIN_HOLD - 600;
        assert_eq!(play(&r, at, r.last + TICK), Err(Error::NoPrice));
    }

    #[test]
    fn the_dearest_reveal_fits_the_networks_limits() {
        // both ticks were skipped, and only the last of the six older ones is there: eight prices are read
        let r = real(|t, last| t > last - 9_000 + 600 - 6 * TICK && t < last);
        let at = r.last - 9_000;
        assert_eq!(play(&r, at, r.last), Ok(0));
        let u = r.env.cost_estimate().resources();
        println!("dearest reveal, void after eight price reads: {u:?}");
        // testnet's limits for one transaction, Dec 22 2026
        assert!(u.instructions < 400_000_000 / 4);
        assert!(u.mem_bytes < 41_943_040 / 2);
        assert!(u.disk_read_entries + u.memory_read_entries < 200);
        assert_eq!(r.env.as_contract(&r.c.address, || {
            let mut b = Book::default();
            load(&r.env, &(r.owner.clone(), 0), &mut b).unwrap();
            (b.void, b.missed, b.account)
        }), (1, 0, ACCOUNT));
    }
}
