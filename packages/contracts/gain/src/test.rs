//! Against the real record, bond, market and registry contracts and a Stellar Asset Contract token. Only Reflector is a stand-in: every
//! coin costs the same at every tick, unless a test sets a price or takes one away. Each way to cheat a rental is tried here, by name.
extern crate std;
use super::*;
use jari_bond::{Bond, BondClient};
use jari_record::{RecordBook, RecordBookClient, ACCOUNT, BOOK};
use pumasi_market::{Market, MarketClient};
use pumasi_registry::Registry;
use soroban_sdk::{
    testutils::{storage::Persistent as _, Address as _, IssuerFlags, Ledger, MockAuth, MockAuthInvoke},
    token::StellarAssetClient,
    vec, Map, String,
};
use std::vec::Vec as StdVec;

const U: i128 = 10_000_000;
const T0: u64 = 1_800_000_000; // a tick
const HOUR: u64 = 3_600;
const HALF: u64 = 1_800;
const DAY: u64 = 86_400;
const WEEK: u64 = 7 * DAY;
/// A tenth of the account, 1,000.
const SIZE: u64 = ACCOUNT / 10;
/// One dollar, as Reflector writes it.
const P: i128 = 100_000_000_000_000;
/// One percent of a price, in the 1/100,000 that `end` takes.
const PCT: i128 = 1_000;

#[contract]
struct Feed;
#[contractimpl]
impl Feed {
    /// The price of a coin at a tick. 0 takes it away.
    pub fn put(env: Env, coin: Symbol, tick: u64, price: i128) {
        let mut m: Map<(Symbol, u64), i128> = env.storage().instance().get(&0).unwrap_or(Map::new(&env));
        m.set((coin, tick), price);
        env.storage().instance().set(&0, &m);
    }
    /// Like Reflector: any time is rounded down to its tick, and nothing is known of the future.
    pub fn price(env: Env, asset: (Symbol, Symbol), timestamp: u64) -> Option<PriceData> {
        assert_eq!(asset.0, symbol_short!("Other"));
        let tick = timestamp / 300 * 300;
        let m: Map<(Symbol, u64), i128> = env.storage().instance().get(&0).unwrap_or(Map::new(&env));
        let price = m.get((asset.1, tick)).unwrap_or(P);
        (price > 0 && tick <= env.ledger().timestamp()).then_some(PriceData { price, timestamp: tick })
    }
}

/// What a call was sealed with, and its times.
#[derive(Clone, Debug)]
struct C {
    index: u32,
    coin: Symbol,
    up: bool,
    salt: BytesN<32>,
    size: u64,
    start: u64,
    end: u64,
}

/// A rental: which of the four people pays, and which of theirs it is.
type Id = (usize, u32);

struct W {
    env: Env,
    g: GainClient<'static>,
    record: RecordBookClient<'static>,
    bond: BondClient<'static>,
    feed: FeedClient<'static>,
    usdc: Address,
    owner: Address,
    signer: Address,
    bonded: bool,
    hour: Offer,
    week: Offer,
    /// Four people with 100 USDC each.
    p: StdVec<Address>,
}

/// An agent offered by the hour and by the week. It has no call yet.
fn empty(bonded: bool) -> W {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(T0);
    let admin = Address::generate(&env);
    let feed = FeedClient::new(&env, &env.register(Feed, ()));
    let record = RecordBookClient::new(&env, &env.register(RecordBook, (feed.address.clone(),)));
    let registry = env.register(Registry, (admin.clone(),));
    let market = env.register(Market, (admin.clone(), registry));
    let bond = BondClient::new(&env, &env.register(Bond, (record.address.clone(), market.clone())));
    let sac = env.register_stellar_asset_contract_v2(admin);
    sac.issuer().set_flag(IssuerFlags::RevocableFlag);
    let usdc = sac.address();
    let args = (record.address.clone(), bond.address.clone(), feed.address.clone(), usdc.clone());
    // this crate's code, or the built file that GAIN_WASM names, the one that is deployed
    let id = match std::env::var("GAIN_WASM") {
        Ok(file) => env.register(std::fs::read(file).unwrap().as_slice(), args),
        Err(_) => env.register(Gain, args),
    };
    let g = GainClient::new(&env, &id);
    let (owner, signer) = (Address::generate(&env), Address::generate(&env));
    let p = (0..4).map(|_| Address::generate(&env)).collect::<StdVec<_>>();
    for a in &p {
        StellarAssetClient::new(&env, &usdc).mint(a, &(100 * U));
    }
    let name = symbol_short!("agent");
    if bonded {
        let m = MarketClient::new(&env, &market);
        let plan = m.list_plan(&owner, &usdc, &String::from_str(&env, "By the hour"), &1, &(U / 10), &HOUR, &false, &0, &0);
        bond.open(&owner, &0, &signer, &name, &usdc, &vec![&env, plan]);
    } else {
        record.open(&owner, &0, &signer, &name);
    }
    let hour = Offer { secs: HOUR, price: U / 10, floor: MIN_FLOOR };
    let week = Offer { secs: WEEK, price: 2 * U, floor: 10 * SIZE };
    g.offer(&owner, &0, &bonded, &vec![&env, hour.clone(), week.clone()]);
    W { env, g, record, bond, feed, usdc, owner, signer, bonded, hour, week, p }
}

/// The same agent, which has sealed one call through here before. That call is over and shown, so the agent can be rented.
fn world() -> W {
    let w = empty(false);
    w.warm();
    w
}

impl W {
    fn warm(&self) {
        let c = self.call("BTC", true);
        self.at(c.end);
        self.show(&c);
    }
    fn now(&self) -> u64 {
        self.env.ledger().timestamp()
    }
    fn at(&self, t: u64) {
        assert!(t >= self.now(), "time only goes forward");
        self.env.ledger().set_timestamp(t);
    }
    /// To the end of a rental, or stay if that is behind us.
    fn over(&self, id: Id) {
        self.at(self.now().max(self.rental(id).end));
    }
    fn agent(&self) -> Agent {
        self.env.as_contract(&self.g.address, || load(&self.env, &self.owner, 0)).unwrap()
    }
    fn kept(&self, i: u32) -> Call {
        self.env.as_contract(&self.g.address, || call(&self.env, &self.owner, 0, i))
    }
    fn rental(&self, id: Id) -> Rental {
        self.env.as_contract(&self.g.address, || self.env.storage().persistent().get(&self.key(id))).unwrap()
    }
    /// One of the numbers in `record`: 2 calls made, 4 missed, 6 the account, 9 open.
    fn book(&self, i: usize) -> u64 {
        let a: jari_record::Agent = self.env.as_contract(&self.record.address, || self.env.storage().persistent().get(&(self.owner.clone(), 0u32))).unwrap();
        let raw: [u8; BOOK] = a.2.to_array();
        u64::from_le_bytes(raw[i * 8..i * 8 + 8].try_into().unwrap())
    }
    fn key(&self, (i, k): Id) -> Key {
        Key::Rental(self.p[i].clone(), k)
    }
    fn bal(&self, a: &Address) -> i128 {
        TokenClient::new(&self.env, &self.usdc).balance(a)
    }
    fn spent(&self, i: usize) -> i128 {
        100 * U - self.bal(&self.p[i])
    }

    /// The next call, sealed over what it says but not made yet.
    fn next(&self, coin: &str, up: bool, size: u64, hold: u64) -> (C, BytesN<32>) {
        let index = self.book(2) as u32;
        let salt = BytesN::from_array(&self.env, &[index as u8 + 1; 32]);
        let coin = Symbol::new(&self.env, coin);
        let start = (self.now() / 300 + 2) * 300;
        let v: Vec<Val> = (&self.record.address, &self.owner, 0u32, index, &coin, up, &salt).into_val(&self.env);
        let seal = self.env.crypto().sha256(&v.to_xdr(&self.env)).to_bytes();
        (C { index, coin, up, salt, size, start, end: start + hold }, seal)
    }
    fn seal(&self, coin: &str, up: bool, size: u64, hold: u64) -> C {
        let (c, seal) = self.next(coin, up, size, hold);
        self.g.commit(&self.owner, &0, &c.index, &seal, &size, &hold, &self.signer);
        c
    }
    /// A call of half an hour for a tenth of the account.
    fn call(&self, coin: &str, up: bool) -> C {
        self.seal(coin, up, SIZE, HALF)
    }
    /// The agent seals past us, in the contract that has its key.
    fn past(&self, coin: &str, up: bool) -> C {
        let (c, seal) = self.next(coin, up, SIZE, HALF);
        match self.bonded {
            true => self.bond.commit(&self.owner, &0, &c.index, &seal, &SIZE, &HALF),
            false => self.record.commit(&self.owner, &0, &c.index, &seal, &SIZE, &HALF),
        }
        c
    }
    fn refuse_call(&self) -> bool {
        let (c, seal) = self.next("BTC", true, SIZE, HALF);
        self.g.try_commit(&self.owner, &0, &c.index, &seal, &SIZE, &HALF, &self.signer).is_err()
    }
    /// The coin's price at the end of a call: so many 1/100,000 better (or worse) for it than at its start.
    fn ends(&self, c: &C, by: i128) {
        let by = if c.up { by } else { -by };
        self.feed.put(&c.coin, &c.end, &(P + P * by / 100_000));
    }
    /// Open a call where the agent's key is, as far as that still goes.
    fn open(&self, c: &C) -> bool {
        match self.bonded {
            true => self.bond.try_reveal(&self.owner, &0, &c.coin, &c.up, &c.salt).is_ok(),
            false => self.record.try_reveal(&self.owner, &0, &c.coin, &c.up, &c.salt).is_ok(),
        }
    }
    /// What an agent does when a call has ended: open it there, show it here.
    fn show(&self, c: &C) -> i128 {
        self.open(c);
        self.g.show(&self.owner, &0, &c.coin, &c.up, &c.salt)
    }
    fn refuse(&self, c: &C) -> Error {
        self.g.try_show(&self.owner, &0, &c.coin, &c.up, &c.salt).unwrap_err().unwrap()
    }
    /// Somebody with the salt opens it in `record`.
    fn direct(&self, c: &C) -> i128 {
        self.record.reveal(&self.owner, &0, &c.coin, &c.up, &c.salt)
    }
    /// A call that ends like this, sealed now, and shown the moment it has ended.
    fn done(&self, coin: &str, by: i128) -> C {
        let c = self.call(coin, true);
        self.ends(&c, by);
        self.at(c.end);
        self.show(&c);
        c
    }
    fn rent(&self, i: usize, o: &Offer) -> Id {
        (i, self.g.rent(&self.p[i], &self.owner, &0, o))
    }
    fn refuse_rent(&self, o: &Offer) -> Error {
        self.g.try_rent(&self.p[3], &self.owner, &0, o).unwrap_err().unwrap()
    }
    /// The first call here that starts at or after a rental's end, or how many there are.
    fn after(&self, id: Id) -> u32 {
        let (made, end) = (self.agent().made, self.rental(id).end);
        (0..made).find(|i| self.kept(*i).start >= end).unwrap_or(made)
    }
    fn settle(&self, id: Id) -> bool {
        self.g.settle(&self.p[id.0], &id.1, &self.after(id))
    }
    fn try_settle(&self, id: Id, next: u32) -> Result<bool, Error> {
        self.g.try_settle(&self.p[id.0], &id.1, &next).map(|x| x.unwrap()).map_err(|e| e.unwrap())
    }
    fn refuse_settle(&self, id: Id) -> Error {
        self.try_settle(id, self.after(id)).unwrap_err()
    }
}

// ---------------------------------------------------------------- the promise

#[test]
fn a_gain_pays_the_owner() {
    let w = world();
    let id = w.rent(0, &w.hour);
    assert_eq!((w.spent(0), w.bal(&w.g.address), w.bal(&w.owner)), (U / 10, U / 10, 0), "the rent waits here");
    w.done("SOL", PCT);
    w.over(id);
    // nobody can know yet that no call went past us
    assert_eq!(w.refuse_settle(id), Error::Unproven);
    w.call("ETH", true);
    assert!(w.settle(id));
    assert_eq!((w.spent(0), w.bal(&w.g.address), w.bal(&w.owner)), (U / 10, 0, U / 10));
    assert_eq!(w.rental(id).earned, Some(true));
}

#[test]
fn a_loss_pays_the_renter_at_once() {
    let w = world();
    let id = w.rent(0, &w.hour);
    w.done("SOL", -PCT);
    w.at(w.rental(id).end - 1);
    assert_eq!(w.refuse_settle(id), Error::Running);
    w.over(id);
    assert!(!w.settle(id));
    assert_eq!((w.spent(0), w.bal(&w.g.address), w.bal(&w.owner)), (0, 0, 0));
    assert_eq!(w.rental(id).earned, Some(false));
}

#[test]
fn no_call_pays_the_renter_at_once() {
    let w = world();
    let id = w.rent(0, &w.hour);
    w.at(w.rental(id).end - 1);
    assert_eq!(w.refuse_settle(id), Error::Running);
    w.over(id);
    assert!(!w.settle(id));
    assert_eq!(w.spent(0), 0);
}

#[test]
fn zero_is_not_a_gain_and_the_smallest_part_above_it_is() {
    // a tenth of a percent is what a call costs
    for (more, earned) in [(-1, false), (0, false), (1, true)] {
        let w = world();
        let id = w.rent(0, &w.hour);
        let c = w.call("SOL", true);
        w.feed.put(&c.coin, &c.end, &(P + P / 1_000 + more * P / SIZE as i128));
        w.at(c.end);
        assert_eq!(w.show(&c), more);
        w.over(id);
        w.call("ETH", true);
        assert_eq!(w.settle(id), earned, "a result of {more}");
    }
}

#[test]
fn all_calls_of_the_time_are_added_up() {
    // three calls: +2%, -1.5%, and one that decides
    for (last, earned) in [(-PCT, false), (PCT, true)] {
        let w = world();
        let id = w.rent(0, &w.week);
        w.done("SOL", 2 * PCT);
        w.done("ETH", -PCT * 3 / 2);
        w.done("XLM", last);
        for _ in 0..8 {
            // nothing gained and nothing lost but the cost, 1 of 1,000 each
            w.done("BTC", 10);
        }
        w.over(id);
        w.call("ETH", true);
        assert_eq!(w.settle(id), earned);
        assert_eq!(w.agent().sum.gain - w.kept(0).sum.gain, w.book(6) as i128 - ACCOUNT as i128 - w.kept(0).sum.gain);
    }
}

#[test]
fn two_renters_whose_times_overlap_each_get_their_own_answer() {
    let w = world();
    // the first has a gain and a loss that is larger, the second only the loss, the third only what comes after it
    let a = w.rent(0, &w.hour);
    w.done("SOL", PCT);
    let b = w.rent(1, &w.hour);
    let loss = w.call("ETH", true);
    assert!(loss.start < w.rental(a).end);
    w.ends(&loss, -2 * PCT);
    w.at(loss.start + 1);
    let c = w.rent(2, &w.hour);
    w.at(loss.end);
    w.show(&loss);
    w.at(w.rental(b).end - 600);
    let gain = w.call("XLM", true);
    assert!(gain.start >= w.rental(b).end && gain.start < w.rental(c).end);
    w.ends(&gain, PCT);
    w.at(gain.end);
    w.show(&gain);
    w.over(c);
    w.call("BTC", true);
    assert_eq!((w.settle(c), w.settle(a), w.settle(b)), (true, false, false));
    assert_eq!((w.spent(0), w.spent(1), w.spent(2), w.bal(&w.owner), w.bal(&w.g.address)), (0, 0, U / 10, U / 10, 0));
}

// ---------------------------------------------------------------- which calls count: one second before, one after

#[test]
fn a_call_counts_from_the_second_it_starts() {
    for (late, counts) in [(0, true), (1, false)] {
        let w = world();
        let c = w.call("SOL", true);
        w.ends(&c, PCT);
        // the renter comes in the second the call starts, or one later
        w.at(c.start + late);
        let id = w.rent(0, &w.hour);
        w.at(c.end);
        w.show(&c);
        w.over(id);
        w.call("ETH", true);
        assert_eq!(w.settle(id), counts);
    }
}

#[test]
fn a_call_that_was_sealed_before_and_starts_later_is_the_renters_too() {
    let w = world();
    let (a, b) = (w.call("SOL", true), w.call("ETH", true));
    w.ends(&a, -PCT);
    w.ends(&b, PCT / 2);
    let id = w.rent(0, &w.hour);
    assert_eq!(w.rental(id).from, 1, "both, and not the one from before");
    w.at(a.end);
    w.show(&a);
    w.show(&b);
    w.over(id);
    assert!(!w.settle(id));
}

#[test]
fn a_call_counts_up_to_the_second_before_the_end() {
    for (early, counts) in [(0, false), (1, true)] {
        let w = world();
        // the rental ends in the second the call starts, or one later
        w.at(w.now() + 300 + early);
        let id = w.rent(0, &w.hour);
        let end = w.rental(id).end;
        w.at(end - early - 600);
        let c = w.call("SOL", true);
        assert_eq!(c.start, end - early);
        w.ends(&c, PCT);
        w.at(c.end);
        w.show(&c);
        w.call("ETH", true);
        assert_eq!(w.settle(id), counts);
    }
}

#[test]
fn a_call_that_starts_in_the_second_the_rental_ends_cant_be_slipped_in() {
    let w = world();
    let id = w.rent(0, &w.hour);
    w.over(id);
    w.env.ledger().set_timestamp(w.rental(id).end - 600);
    let c = w.call("SOL", true); // number 1 here
    assert_eq!(c.start, w.rental(id).end);
    w.ends(&c, PCT);
    w.at(c.end);
    w.show(&c);
    w.call("ETH", true); // number 2
    assert_eq!(w.try_settle(id, 2), Err(Error::BadNext));
    assert_eq!(w.try_settle(id, 1), Ok(false));
}

#[test]
fn a_call_from_the_last_second_is_waited_for() {
    let w = world();
    w.at(w.now() + 300);
    let id = w.rent(0, &w.hour);
    w.at(w.rental(id).end - 600);
    assert_eq!(w.next("SOL", true, SIZE, HALF).0.start, w.rental(id).end, "a second too late to count");
    w.env.ledger().set_timestamp(w.rental(id).end - 601);
    let c = w.seal("SOL", true, SIZE, 12 * HOUR);
    assert_eq!(c.start, w.rental(id).end - 300);
    w.at(c.end + OPEN_FOR);
    assert_eq!(w.refuse_settle(id), Error::Running, "it can still be shown");
    w.at(c.end + OPEN_FOR + 1);
    assert!(w.now() < w.rental(id).end + PROOF, "the longest wait for a result ends before the time for a proof does");
    assert!(!w.settle(id));
}

// ---------------------------------------------------------------- the proof: one second before, one after

#[test]
fn without_a_proof_the_rent_goes_back_after_a_day() {
    let w = world();
    let id = w.rent(0, &w.hour);
    w.done("SOL", PCT);
    let end = w.rental(id).end;
    w.at(end + PROOF - 1);
    assert_eq!(w.refuse_settle(id), Error::Unproven);
    w.at(end + PROOF);
    assert!(!w.settle(id));
    assert_eq!((w.spent(0), w.bal(&w.owner)), (0, 0));
}

#[test]
fn a_proof_counts_up_to_its_last_second_whoever_is_quicker() {
    for (late, earned) in [(0, true), (1, false)] {
        let w = world();
        w.at(w.now() + 300 - late);
        let id = w.rent(0, &w.hour);
        w.done("SOL", PCT);
        let end = w.rental(id).end;
        w.at(end + PROOF - 300 - 300 + late);
        let c = w.call("ETH", true);
        assert_eq!(c.start, end + PROOF + late);
        // nobody settles for days. It changes nothing
        w.at(end + 3 * DAY);
        assert_eq!(w.settle(id), earned);
    }
}

// ---------------------------------------------------------------- showing a call: one second before, one after

#[test]
fn a_call_can_be_shown_from_its_end_and_for_three_hours() {
    let w = world();
    let c = w.call("SOL", true);
    w.ends(&c, PCT);
    w.at(c.end - 1);
    assert_eq!(w.refuse(&c), Error::NotEnded);
    w.at(c.end);
    assert!(w.show(&c) > 0);
    assert_eq!(w.refuse(&c), Error::NoneOpen);

    let c = w.call("SOL", true);
    w.ends(&c, PCT);
    w.at(c.end + OPEN_FOR);
    assert!(w.show(&c) > 0);

    let id = w.rent(0, &w.hour);
    let c = w.call("SOL", true);
    w.ends(&c, PCT);
    w.at(c.end + OPEN_FOR + 1);
    assert_eq!(w.refuse(&c), Error::NoneOpen);
    assert!(!w.settle(id), "late is a loss, even if it was a gain");
    assert_eq!(w.agent().sum.gain, w.kept(2).sum.gain - SIZE as i128, "of the whole size");
}

#[test]
fn only_what_was_sealed_can_be_shown() {
    let w = world();
    let c = w.call("SOL", true);
    w.at(c.end);
    let other = |f: fn(&mut C)| {
        let mut x = c.clone();
        f(&mut x);
        w.refuse(&x)
    };
    assert_eq!(other(|x| x.up = false), Error::BadSeal);
    assert_eq!(other(|x| x.coin = symbol_short!("ETH")), Error::BadSeal);
    assert_eq!(other(|x| x.salt = BytesN::from_array(x.salt.env(), &[9; 32])), Error::BadSeal);
    w.show(&c);
}

#[test]
fn a_coin_the_record_never_opens_is_a_loss() {
    let w = world();
    let id = w.rent(0, &w.hour);
    let c = w.call("DOGE", true);
    w.ends(&c, 50 * PCT);
    w.at(c.end);
    assert_eq!(w.refuse(&c), Error::BadSeal);
    w.at(c.end + OPEN_FOR + 1);
    assert!(!w.settle(id));
}

#[test]
fn without_a_price_a_call_is_a_loss_after_an_hour() {
    // missing at the start, at the end, at both
    for (first, last) in [(true, false), (false, true), (true, true)] {
        let w = world();
        let id = w.rent(0, &w.hour);
        let c = w.call("SOL", true);
        if !last {
            w.ends(&c, PCT);
        }
        for (gone, tick) in [(first, c.start), (last, c.end)] {
            if gone {
                w.feed.put(&c.coin, &tick, &0);
            }
        }
        w.at(c.end + LATE - 1);
        assert_eq!((w.refuse(&c), w.refuse_settle(id)), (Error::NoPrice, Error::Running));
        w.at(c.end + LATE);
        let account = w.book(6);
        assert_eq!(w.show(&c), -(SIZE as i128));
        assert_eq!((w.book(6), w.book(4), w.book(9)), (account, 0, 0), "in `record` it is opened, and counts nothing");
        assert!(!w.settle(id));
        assert_eq!(w.spent(0), 0);
    }
}

#[test]
fn a_missing_price_costs_only_the_calls_it_belongs_to() {
    // an agent that calls every hour for an hour: one tick is the end of a call and the start of the next
    let w = world();
    w.at((w.now() / HOUR + 1) * HOUR);
    let id = w.rent(0, &w.week);
    let mut open: StdVec<C> = StdVec::new();
    let mut results = StdVec::new();
    for hour in 0..8 {
        let c = w.seal("SOL", true, SIZE, HOUR);
        if hour == 2 {
            w.feed.put(&c.coin, &c.end, &0);
        }
        open.push(c);
        // it looks every ten minutes, and never has to go past us
        for _ in 0..6 {
            w.at(w.now() + 600);
            while let Some(c) = open.first().filter(|c| c.end <= w.now()).cloned() {
                w.open(&c);
                match w.g.try_show(&w.owner, &0, &c.coin, &c.up, &c.salt) {
                    Ok(r) => results.push((c.index, r.unwrap())),
                    Err(e) => {
                        assert_eq!(e.unwrap(), Error::NoPrice);
                        break;
                    }
                }
                open.remove(0);
            }
        }
    }
    let lost: StdVec<u32> = results.iter().filter(|r| r.1 == -(SIZE as i128)).map(|r| r.0).collect();
    assert_eq!((results.len() >= 6, lost), (true, StdVec::from([3, 4])), "{results:?}");
    assert!(w.agent().blind < w.rental(id).start, "no gap");
}

#[test]
fn a_price_that_is_only_late_is_waited_for() {
    let w = world();
    let c = w.call("SOL", true);
    w.feed.put(&c.coin, &c.end, &0);
    w.at(c.end + 60);
    assert_eq!(w.refuse(&c), Error::NoPrice);
    w.ends(&c, PCT);
    assert!(w.show(&c) > 0);
}

// ---------------------------------------------------------------- the owner cheats

#[test]
fn cheat_open_it_in_the_record_only() {
    let w = world();
    let id = w.rent(0, &w.hour);
    let c = w.call("SOL", true);
    w.ends(&c, -PCT);
    w.at(c.end);
    // the owner hopes that a call opened somewhere else isn't a loss here
    w.direct(&c);
    assert_eq!(w.refuse_settle(id), Error::Running);
    w.at(c.end + OPEN_FOR + 1);
    assert!(!w.settle(id));
}

#[test]
fn cheat_seal_a_loss_past_us() {
    for bonded in [false, true] {
        let w = empty(bonded);
        w.warm();
        let id = w.rent(0, &w.hour);
        let bad = w.past("ETH", true);
        w.ends(&bad, -5 * PCT);
        w.done("SOL", PCT);
        w.over(id);
        // the only call we know made money, but a number is missing
        assert!(!w.settle(id));
    }
}

#[test]
fn cheat_seal_a_loss_past_us_and_say_nothing() {
    let w = world();
    let id = w.rent(0, &w.hour);
    w.done("SOL", PCT);
    w.past("ETH", true);
    w.over(id);
    // we can't know it yet, so nobody is paid. Any later call shows it
    assert_eq!(w.refuse_settle(id), Error::Unproven);
    w.call("BTC", true);
    assert!(!w.settle(id));
}

#[test]
fn cheat_take_the_key_back_from_the_bond_for_one_call() {
    let w = empty(true);
    w.warm();
    let id = w.rent(0, &w.hour);
    let other = Address::generate(&w.env);
    w.bond.change(&w.owner, &0, &other, &vec![&w.env]);
    w.past("ETH", true);
    w.bond.change(&w.owner, &0, &w.signer, &vec![&w.env]);
    w.done("SOL", PCT);
    w.over(id);
    assert!(!w.settle(id));
}

#[test]
fn cheat_two_opposite_calls() {
    let w = world();
    let id = w.rent(0, &w.hour);
    let (a, b) = (w.call("SOL", true), w.call("SOL", false));
    w.ends(&a, 3 * PCT);
    w.at(a.end);
    assert_eq!(w.show(&a) + w.show(&b), -2 * (SIZE / 1_000) as i128, "one gains what the other loses, and both cost");
    w.over(id);
    assert!(!w.settle(id));
}

#[test]
fn cheat_tiny_calls() {
    // 1% of the account is the least that `record` takes. 499 and 500 of 10,000: one below the floor, one on it
    for (last, earned) in [(ACCOUNT / 100 * 4 - 1, false), (ACCOUNT / 100 * 4, true)] {
        let w = world();
        let id = w.rent(0, &w.hour);
        let (a, b) = (w.seal("SOL", true, ACCOUNT / 100, HALF), w.seal("ETH", true, last, HALF));
        w.ends(&a, PCT);
        w.ends(&b, PCT);
        w.at(a.end);
        w.show(&a);
        w.show(&b);
        w.over(id);
        w.call("BTC", true);
        assert_eq!(w.settle(id), earned);
    }
}

#[test]
fn cheat_stop_while_ahead() {
    let w = world();
    let id = w.rent(0, &w.week);
    // the first call wins, and the agent rests for the week. Its floor is ten such calls
    w.done("SOL", 5 * PCT);
    w.over(id);
    w.call("BTC", true);
    assert!(!w.settle(id));
}

#[test]
fn cheat_other_terms_for_a_rental_that_runs() {
    let w = world();
    let id = w.rent(0, &w.hour);
    // nothing on offer any more, then the same hour at another price and with another floor
    w.g.offer(&w.owner, &0, &false, &vec![&w.env]);
    assert_eq!(w.refuse_rent(&w.hour), Error::NotOffered);
    let dear = Offer { price: 50 * U, floor: MIN_FLOOR, secs: HOUR };
    w.g.offer(&w.owner, &0, &false, &vec![&w.env, dear.clone()]);
    // a renter who read the old terms doesn't pay the new ones
    assert_eq!(w.refuse_rent(&w.hour), Error::NotOffered);
    assert_eq!(w.refuse_rent(&Offer { floor: MIN_FLOOR + 1, ..dear }), Error::NotOffered);
    assert_eq!(w.rental(id).offer, w.hour);
    w.over(id);
    assert!(!w.settle(id));
    assert_eq!((w.spent(0), w.spent(3)), (0, 0));
}

#[test]
fn cheat_name_another_contract_for_the_calls() {
    let w = world();
    let id = w.rent(0, &w.hour);
    // an agent whose key is in `record` can't be sealed through the bond, and the other way round
    w.g.offer(&w.owner, &0, &true, &vec![&w.env, w.hour.clone()]);
    assert!(w.refuse_call());
    w.g.offer(&w.owner, &0, &false, &vec![&w.env, w.hour.clone()]);
    w.done("SOL", PCT);
    w.over(id);
    w.call("ETH", true);
    assert!(w.settle(id));
}

// ---------------------------------------------------------------- the renter cheats

#[test]
fn cheat_open_the_agents_call_for_it() {
    let w = world();
    let id = w.rent(0, &w.hour);
    let c = w.call("SOL", true);
    w.ends(&c, PCT);
    w.at(c.end);
    // a renter knows the salt. They open it in `record` and hope that it can't be shown here any more
    let there = w.direct(&c);
    assert_eq!(w.show(&c), there);
    w.over(id);
    w.call("ETH", true);
    assert!(w.settle(id));
}

#[test]
fn cheat_settle_with_another_call() {
    let w = world();
    let id = w.rent(0, &w.hour);
    w.done("SOL", PCT); // number 1 here
    let c = w.call("ETH", true); // number 2 starts inside the hour too, and loses
    w.ends(&c, -2 * PCT);
    w.at(c.end);
    w.show(&c);
    w.over(id);
    w.call("BTC", true); // number 3 is the first after it
    w.call("XLM", true);
    for wrong in [0, 1, 2, 4, 5, 6, u32::MAX] {
        assert_eq!(w.try_settle(id, wrong), Err(Error::BadNext), "{wrong}");
    }
    assert_eq!(w.try_settle(id, 3), Ok(false));
    assert_eq!(w.try_settle(id, 3), Err(Error::Settled));
    // their second one, and somebody's who never rented
    assert_eq!((w.try_settle((0, 1), 3), w.try_settle((1, 0), 3)), (Err(Error::NotFound), Err(Error::NotFound)));
    assert_eq!((w.spent(0), w.bal(&w.g.address)), (0, 0));
}

// ---------------------------------------------------------------- gaps

#[test]
fn an_agent_with_a_past_keeps_its_record() {
    for bonded in [false, true] {
        let w = empty(bonded);
        let old = [w.past("SOL", true), w.past("ETH", true)];
        assert_eq!(w.agent().made, 0);
        assert_eq!(w.refuse_rent(&w.hour), Error::NotReady);
        // the same key, the next number
        let c = w.call("BTC", true);
        assert_eq!((c.index, w.agent().made, w.agent().next), (2, 1, 3));
        w.at(c.end);
        assert!(old.iter().all(|x| w.open(x)));
        w.show(&c);
        assert_eq!((w.book(2), w.book(4), w.book(9)), (3, 0, 0), "three made, none missed, none open");
    }
}

#[test]
fn an_agent_whose_very_first_call_comes_through_here_has_no_gap() {
    let w = empty(false);
    assert_eq!(w.refuse_rent(&w.hour), Error::NotReady);
    let c = w.call("SOL", true);
    assert_eq!((c.index, w.agent().blind), (0, 0));
    let id = w.rent(0, &w.hour);
    w.ends(&c, PCT);
    w.at(c.end);
    w.show(&c);
    w.over(id);
    w.call("ETH", true);
    assert!(w.settle(id));
}

#[test]
fn a_gap_before_a_rental_delays_it_and_no_more() {
    let w = world();
    let unseen = w.past("ETH", true);
    let c = w.call("SOL", true);
    // the call we didn't see starts no later than the one after it
    assert_eq!((w.agent().blind, c.index), (c.start, 2));
    assert_eq!(w.refuse_rent(&w.hour), Error::NotReady);
    w.at(c.start);
    assert_eq!(w.refuse_rent(&w.hour), Error::NotReady);
    assert_eq!(w.spent(3), 0);
    w.at(c.start + 1);
    let id = w.rent(0, &w.hour);
    w.at(c.end);
    assert!(w.open(&unseen));
    w.show(&c);
    w.done("ETH", PCT);
    w.over(id);
    w.call("SOL", true);
    assert!(w.settle(id));
}

#[test]
fn a_gap_after_a_rental_touches_it_only_until_it_is_proven() {
    for proven in [false, true] {
        let w = world();
        let id = w.rent(0, &w.hour);
        w.done("SOL", PCT);
        w.over(id);
        if proven {
            w.call("BTC", true);
        }
        w.past("ETH", true);
        w.call("XLM", true);
        // before a proof, the call we didn't see may have been from the last minutes of the rental
        assert_eq!(w.settle(id), proven);
    }
}

#[test]
fn a_gap_in_one_of_two_rentals_that_overlap() {
    let w = world();
    let day = Offer { secs: 4 * HOUR, ..w.hour.clone() };
    w.g.offer(&w.owner, &0, &false, &vec![&w.env, w.hour.clone(), day.clone()]);
    let short = w.rent(0, &w.hour);
    w.done("SOL", PCT);
    let long = w.rent(1, &day);
    w.over(short);
    w.done("ETH", PCT); // through here, and it starts after the short one
    let unseen = w.past("BTC", true); // in the long one only
    let c = w.call("XLM", true);
    // whoever comes when that is over isn't touched
    w.at(c.start + 1);
    let new = w.rent(2, &w.hour);
    w.at(c.end);
    assert!(w.open(&unseen));
    w.show(&c);
    w.done("ETH", PCT);
    w.over(long);
    w.call("SOL", true);
    assert_eq!((w.settle(short), w.settle(long), w.settle(new)), (true, false, true));
    assert_eq!((w.spent(0), w.spent(1), w.spent(2), w.bal(&w.g.address)), (U / 10, 0, U / 10, 0));
}

#[test]
fn when_this_contract_fails_the_record_misses_nothing() {
    for bonded in [false, true] {
        let w = empty(bonded);
        w.warm();
        let id = w.rent(0, &w.hour);
        // three calls wait to be shown here and one more is due: we refuse it, and the agent goes past us
        let open: StdVec<C> = (0..3).map(|_| w.call("SOL", true)).collect();
        w.at(open[2].end);
        assert!(open.iter().all(|c| w.open(c)));
        let (c, seal) = w.next("ETH", true, SIZE, HALF);
        assert_eq!(w.g.try_commit(&w.owner, &0, &c.index, &seal, &SIZE, &HALF, &w.signer).unwrap_err().unwrap(), Error::TooManyOpen);
        let alone = w.past("ETH", true);
        open.iter().for_each(|c| assert!(w.show(c) < 0));
        w.at(alone.end);
        // it can be opened where it was sealed, and isn't known here
        assert_eq!(w.refuse(&alone), Error::NoneOpen);
        assert!(w.open(&alone));
        // the next one comes through here again, and the count goes on from it
        let c = w.call("XLM", true);
        assert_eq!((w.book(2), w.book(4)), (6, 0), "six made, none missed");
        assert!(!w.settle(id));
        w.at(c.start + 1);
        w.rent(1, &w.hour);
    }
}

// ---------------------------------------------------------------- who may do what

#[test]
fn only_the_owner_offers_only_the_signer_seals_only_the_renter_pays() {
    let w = world();
    let (stranger, n) = (Address::generate(&w.env), 0u32);
    let one = vec![&w.env, w.hour.clone()];
    let as_one = |who: &Address, f: &'static str, args: Vec<Val>, then: &dyn Fn() -> bool| {
        w.env.mock_auths(&[MockAuth { address: who, invoke: &MockAuthInvoke { contract: &w.g.address, fn_name: f, args, sub_invokes: &[] } }]);
        then()
    };
    let args: Vec<Val> = (&w.owner, n, false, &one).into_val(&w.env);
    assert!(!as_one(&stranger, "offer", args.clone(), &|| w.g.try_offer(&w.owner, &0, &false, &one).is_ok()));
    assert!(as_one(&w.owner, "offer", args, &|| w.g.try_offer(&w.owner, &0, &false, &one).is_ok()));

    // a stranger signs for themselves: `record` asks for the agent's key and doesn't get it
    let (c, seal) = w.next("SOL", true, SIZE, HALF);
    let inner: Vec<Val> = (&w.owner, n, c.index, &seal, SIZE, HALF).into_val(&w.env);
    for (who, ok) in [(&stranger, false), (&w.signer, true)] {
        let args: Vec<Val> = (&w.owner, n, c.index, &seal, SIZE, HALF, who).into_val(&w.env);
        w.env.mock_auths(&[MockAuth {
            address: who,
            invoke: &MockAuthInvoke {
                contract: &w.g.address,
                fn_name: "commit",
                args,
                sub_invokes: &[MockAuthInvoke { contract: &w.record.address, fn_name: "commit", args: inner.clone(), sub_invokes: &[] }],
            },
        }]);
        assert_eq!(w.g.try_commit(&w.owner, &0, &c.index, &seal, &SIZE, &HALF, who).is_ok(), ok);
    }

    // nobody rents with somebody else's money, and what they sign is exactly this price to this contract
    let args: Vec<Val> = (&w.p[0], &w.owner, n, &w.hour).into_val(&w.env);
    assert!(!as_one(&stranger, "rent", args.clone(), &|| w.g.try_rent(&w.p[0], &w.owner, &0, &w.hour).is_ok()));
    let pay: Vec<Val> = (&w.p[0], &w.g.address, w.hour.price).into_val(&w.env);
    w.env.mock_auths(&[MockAuth {
        address: &w.p[0],
        invoke: &MockAuthInvoke {
            contract: &w.g.address,
            fn_name: "rent",
            args,
            sub_invokes: &[MockAuthInvoke { contract: &w.usdc, fn_name: "transfer", args: pay, sub_invokes: &[] }],
        },
    }]);
    let id = w.rent(0, &w.hour);

    // showing and settling need nobody's signature
    w.env.mock_auths(&[]);
    w.at(c.end);
    w.show(&c);
    w.over(id);
    assert!(!w.settle(id));
    assert_eq!((w.spent(0), w.bal(&stranger)), (0, 0));
}

#[test]
fn an_offer_has_to_make_sense() {
    let w = world();
    let bad = |f: fn(&mut Offer)| {
        let mut o = w.hour.clone();
        f(&mut o);
        w.g.try_offer(&w.owner, &0, &false, &vec![&w.env, w.week.clone(), o]).is_err()
    };
    assert!(bad(|o| o.price = 0) && bad(|o| o.price = -1) && !bad(|o| o.price = 1));
    assert!(bad(|o| o.secs = 0) && !bad(|o| o.secs = 1) && !bad(|o| o.secs = MAX_SECS) && bad(|o| o.secs = MAX_SECS + 1));
    assert!(bad(|o| o.floor = MIN_FLOOR - 1) && !bad(|o| o.floor = MIN_FLOOR));
    let many = |n: u32| Vec::from_iter(&w.env, (0..n).map(|_| w.hour.clone()));
    assert!(w.g.try_offer(&w.owner, &0, &false, &many(MAX_OFFERS)).is_ok());
    assert_eq!(w.g.try_offer(&w.owner, &0, &false, &many(MAX_OFFERS + 1)).unwrap_err().unwrap(), Error::BadOffer);
    // an agent nobody offered, and a renter without the money
    assert_eq!(w.g.try_rent(&w.p[0], &w.owner, &1, &w.hour).unwrap_err().unwrap(), Error::NotFound);
    assert!(w.g.try_rent(&Address::generate(&w.env), &w.owner, &0, &w.hour).is_err());
    assert_eq!(w.bal(&w.g.address), 0);
}

#[test]
fn the_money_outlives_its_storage() {
    let w = world();
    let id = w.rent(0, &w.week);
    let k = w.key(id);
    let left = w.env.as_contract(&w.g.address, || w.env.storage().persistent().get_ttl(&k));
    // past the time its storage was paid for. The network wakes it up for whoever asks
    w.env.ledger().with_mut(|l| {
        l.sequence_number += left + 1;
        l.timestamp += WEEK;
    });
    assert!(!w.settle(id));
    assert_eq!(w.spent(0), 0);
}

/// The entries that a rental makes or changes, as the ledger names them. Not the signature's own number, which is made by chance.
fn written(w: &W, i: usize) -> StdVec<std::string::String> {
    let all = || {
        let e = w.env.to_ledger_snapshot().ledger_entries.into_iter();
        e.map(|(k, (e, _))| (std::format!("{k:?}"), std::format!("{e:?}"))).filter(|x| !x.0.contains("Nonce")).collect::<StdVec<_>>()
    };
    let before = all();
    w.rent(i, &w.hour);
    let mut keys: StdVec<_> = all().into_iter().filter(|x| !before.contains(x)).map(|x| x.0).collect();
    keys.sort();
    keys
}

#[test]
fn renters_dont_stand_in_each_others_way() {
    // what a renter writes is named when they sign. Here two sign at the same moment, and one of them comes second
    let (one, two) = (written(&world(), 0), written(&world(), 1));
    let w = world();
    assert_eq!(written(&w, 0), one);
    assert_eq!(written(&w, 1), two, "the first one changed what the second one writes");
    // the token's note of what this contract holds is all that they share, and its name never changes
    let both: StdVec<_> = one.iter().filter(|k| two.contains(k)).collect();
    assert_eq!((one.len(), two.len(), both.len()), (4, 4, 1), "{both:?}");
    assert!(both[0].contains("Balance"), "{both:?}");
    // and what they get is theirs: the same number, and not the same rental
    let (a, b) = (w.rental((0, 0)), w.rental((1, 0)));
    assert_eq!((&a.who, &b.who), (&w.p[0], &w.p[1]));
    assert_eq!(w.rent(0, &w.week), (0, 1));
}

#[test]
fn whoever_closes_their_wallet_to_the_token_waits_alone() {
    let w = world();
    let token = StellarAssetClient::new(&w.env, &w.usdc);
    let (a, b) = (w.rent(0, &w.hour), w.rent(1, &w.hour));
    w.done("SOL", -PCT);
    w.over(a);
    token.set_authorized(&w.p[0], &false);
    assert!(w.g.try_settle(&w.p[0], &0, &w.after(a)).is_err());
    assert_eq!((w.rental(a).earned, w.bal(&w.g.address)), (None, U / 5), "it waits, and nothing has changed");
    assert!(!w.settle(b));
    // days later they open it again
    w.at(w.now() + 9 * DAY);
    token.set_authorized(&w.p[0], &true);
    assert!(!w.settle(a));
    assert_eq!((w.spent(0), w.spent(1), w.bal(&w.g.address)), (0, 0, 0));
}

// ---------------------------------------------------------------- the same numbers as the record

#[test]
fn the_records_own_numbers() {
    assert_eq!((TICK, OPEN_FOR, LATE, MAX_OPEN, COST), (jari_record::TICK, jari_record::OPEN_FOR, jari_record::LATE, jari_record::MAX_OPEN as u32, jari_record::COST));
    assert_eq!(MIN_FLOOR, ACCOUNT / 20);
    // the last call that counts starts before the end, lasts so long at most, and is decided so long after that
    assert!(jari_record::MAX_HOLD + OPEN_FOR < PROOF);
    for s in [0, 1, 299, 300, 301, 599] {
        let w = empty(false);
        w.at(T0 + s);
        w.call("SOL", true);
        let a: jari_record::Agent = w.env.as_contract(&w.record.address, || w.env.storage().persistent().get(&(w.owner.clone(), 0u32))).unwrap();
        let raw = a.2.to_array();
        // the first open call in the book: seal, size, start, end
        let at = BOOK - 3 * 56;
        let word = |i: usize| u64::from_le_bytes(raw[at + 32 + i * 8..at + 40 + i * 8].try_into().unwrap());
        let c = w.kept(0);
        assert_eq!((&raw[at..at + 32], word(0), word(1), word(2)), (&c.seal.to_array()[..], c.size, c.start, c.end));
    }
}

/// A small random number generator, so that every run is the same.
struct Dice(u64);
impl Dice {
    fn roll(&mut self, n: u64) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0 % n
    }
    fn chance(&mut self, pct: u64) -> bool {
        self.roll(100) < pct
    }
}
const COINS: [&str; 4] = ["BTC", "ETH", "SOL", "XLM"];

#[test]
fn every_result_is_the_records_own() {
    let mut d = Dice(7);
    let w = world();
    for i in 0..60 {
        let account = w.book(6);
        let c = w.seal(COINS[d.roll(4) as usize], d.chance(50), account / 100 + 1 + d.roll(account / 5), HALF);
        let digits = d.roll(17) as u32 + 1;
        let first = 1 + d.roll(10u64.pow(digits)) as i128;
        // from nothing to four times as much
        let last = 1 + (first * d.roll(4_000) as i128) / 1_000;
        w.feed.put(&c.coin, &c.start, &first);
        w.feed.put(&c.coin, &c.end, &last);
        w.at(c.end);
        assert_eq!(w.direct(&c), w.show(&c), "round {i}: {first} to {last}");
        // whoever has lost nearly everything can't go on for long, so half of it is won back
        if w.book(6) < ACCOUNT / 2 {
            let c = w.seal("BTC", true, w.book(6), HALF);
            w.feed.put(&c.coin, &c.end, &(4 * P));
            w.at(c.end);
            assert_eq!(w.direct(&c), w.show(&c));
        }
    }
}

// ---------------------------------------------------------------- anything in any order

/// One call as it really was, whether or not it came through here.
struct Fact {
    here: bool,
    /// Reflector has no price for its start or its end.
    unknown: bool,
    c: C,
    /// By `record`'s rules, and the whole size when it wasn't shown in time or has no price.
    result: i128,
}

/// The promise in its plainest form, from the facts alone and with no word of the contract's: who should get this rent?
fn verdict(calls: &[Fact], start: u64, end: u64, floor: u64) -> bool {
    let inside: StdVec<_> = calls.iter().filter(|f| f.c.start >= start && f.c.start < end).collect();
    let made = inside.iter().map(|f| f.result).sum::<i128>() > 0 && inside.iter().map(|f| f.c.size).sum::<u64>() >= floor;
    // the first call through here after the end, and whether every number up to it came through here since the rental began
    let Some(proof) = calls.iter().position(|f| f.here && f.c.start >= end) else { return false };
    let seen = calls[..proof].iter().enumerate().all(|(i, f)| f.here || calls[i + 1..=proof].iter().find(|x| x.here).unwrap().c.start < start);
    made && seen && calls[proof].c.start <= end + PROOF
}

#[test]
fn anything_in_any_order_and_no_coin_is_lost() {
    let (mut paid, mut back) = (0, 0);
    for seed in 1..=60u64 {
        let mut d = Dice(seed.wrapping_mul(0x9E37_79B9_7F4A_7C15));
        let w = empty(seed % 4 == 0);
        let quarter = Offer { secs: 2 * HOUR + 7, price: U / 3 + 1, floor: 2 * SIZE };
        w.g.offer(&w.owner, &0, &w.bonded, &vec![&w.env, w.hour.clone(), quarter.clone()]);
        let mut facts: StdVec<Fact> = StdVec::new();
        // those that wait to be opened in `record` and those that wait here, oldest first, by their place in `facts`
        let (mut there, mut here): (StdVec<usize>, StdVec<usize>) = Default::default();
        let mut rentals: StdVec<(Id, Offer, u64)> = StdVec::new();
        let mut settled: StdVec<(Id, bool)> = StdVec::new();
        let gaps = d.chance(40);
        let lazy = d.roll(30);
        for step in 0..140 {
            w.at(w.now() + 1 + d.roll(1_500));
            let now = w.now();
            // what `record` has: open what can be opened, so that there is room, as our agents do
            while let Some(&i) = there.first() {
                let (c, unknown) = (&facts[i].c, facts[i].unknown);
                if now < c.end {
                    break;
                }
                if !w.open(c) {
                    assert!(unknown && now < c.end + LATE);
                    break;
                }
                there.remove(0);
            }
            // show here, or forget to
            while let Some(&i) = here.first() {
                let c = facts[i].c.clone();
                if now < c.end || (now <= c.end + OPEN_FOR && d.chance(lazy)) {
                    break;
                }
                let got = w.g.try_show(&w.owner, &0, &c.coin, &c.up, &c.salt);
                if facts[i].unknown && now < c.end + LATE {
                    assert_eq!(got.unwrap_err().unwrap(), Error::NoPrice);
                    break;
                }
                if now > c.end + OPEN_FOR {
                    assert!(got.is_err() || here.len() > 1);
                    facts[i].result = -(c.size as i128);
                } else {
                    let r = got.unwrap().unwrap();
                    assert_eq!(r, facts[i].result);
                }
                here.remove(0);
            }
            if there.len() < 3 && here.len() < 3 && d.chance(60) && step < 120 {
                let (coin, up) = (COINS[d.roll(4) as usize], d.chance(50));
                let through = !(gaps && d.chance(15));
                let c = if through { w.seal(coin, up, SIZE, HALF) } else { w.past(coin, up) };
                // a price for its first and its last moment, once for each coin and tick
                for t in [c.start, c.end] {
                    if w.env.as_contract(&w.feed.address, || {
                        let m: Map<(Symbol, u64), i128> = w.env.storage().instance().get(&0).unwrap_or(Map::new(&w.env));
                        !m.contains_key((c.coin.clone(), t))
                    }) {
                        // now and then Reflector has none
                        w.feed.put(&c.coin, &t, &(if d.chance(3) { 0 } else { P - P / 100 + d.roll(P as u64 / 50) as i128 }));
                    }
                }
                let at = |t: u64| -> i128 {
                    w.env.as_contract(&w.feed.address, || {
                        let m: Map<(Symbol, u64), i128> = w.env.storage().instance().get(&0).unwrap();
                        m.get((c.coin.clone(), t)).unwrap()
                    })
                };
                let (a, b) = (at(c.start), at(c.end));
                let unknown = a == 0 || b == 0;
                // worked out with plain numbers: the move, rounded down, less the cost
                let moved = (SIZE as i128 * if up { b - a } else { a - b }).div_euclid(a.max(1));
                let result = if unknown { -(SIZE as i128) } else { (moved - SIZE as i128 / 1_000).max(-(SIZE as i128)) };
                facts.push(Fact { here: through, unknown, c, result });
                there.push(facts.len() - 1);
                if through {
                    here.push(facts.len() - 1);
                }
            }
            if d.chance(25) && step < 120 {
                let (i, o) = (d.roll(4) as usize, if d.chance(50) { &w.hour } else { &quarter });
                if let Ok(Ok(k)) = w.g.try_rent(&w.p[i], &w.owner, &0, o) {
                    assert_eq!(k as usize, rentals.iter().filter(|r| r.0 .0 == i).count(), "everybody has their own count");
                    rentals.push(((i, k), o.clone(), now));
                }
            }
            // anybody tries to settle anything at any time
            if d.chance(30) && !rentals.is_empty() {
                let (id, ..) = rentals[d.roll(rentals.len() as u64) as usize];
                if let Ok(earned) = w.try_settle(id, w.after(id)) {
                    settled.push((id, earned));
                }
            }
            let waits: i128 = rentals.iter().filter(|r| !settled.iter().any(|s| s.0 == r.0)).map(|r| r.1.price).sum();
            assert_eq!(w.bal(&w.g.address), waits, "seed {seed}: what is here is what is not settled");
        }
        // everything that is left, long after
        w.at(w.now() + 3 * DAY);
        here.iter().for_each(|&i| facts[i].result = -(SIZE as i128));
        for (id, ..) in &rentals {
            if !settled.iter().any(|s| s.0 == *id) {
                settled.push((*id, w.settle(*id)));
            }
        }
        for (id, earned) in &settled {
            let (_, o, start) = rentals.iter().find(|r| r.0 == *id).unwrap();
            assert_eq!(*earned, verdict(&facts, *start, start + o.secs, o.floor), "seed {seed}, rental {id:?}");
            *(if *earned { &mut paid } else { &mut back }) += 1;
        }
        // money in is money out: nothing stays here, and every coin is with the owner or with whoever paid it
        assert_eq!((settled.len(), w.bal(&w.g.address)), (rentals.len(), 0));
        let earned: i128 = settled.iter().filter(|s| s.1).map(|s| rentals.iter().find(|r| r.0 == s.0).unwrap().1.price).sum();
        assert_eq!((w.bal(&w.owner), (0..4).map(|i| w.spent(i)).sum::<i128>()), (earned, earned));
        assert_eq!(w.book(2), facts.len() as u64);
    }
    // both ends have to have come up often, or this test shows nothing
    assert!(paid > 100 && back > 100, "{paid} paid, {back} back");
    std::println!("{paid} rents earned, {back} went back");
}
