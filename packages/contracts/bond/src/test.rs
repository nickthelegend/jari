//! Against the real record, market and registry contracts and Stellar Asset Contract tokens. Only Reflector is a stand-in: one price for
//! each five minutes, unless a test takes it away. Each way to cheat a bond is tried here, by name.
extern crate std;
use super::*;
use jari_record::{RecordBook, RecordBookClient, ACCOUNT, BOOK, COST};
use pumasi_market::{Market as RealMarket, MarketClient as RealMarketClient};
use pumasi_registry::{Registry, RegistryClient};
use soroban_sdk::{
    testutils::{storage::Persistent as _, Address as _, Ledger, MockAuth, MockAuthInvoke},
    token::StellarAssetClient,
    vec, EnvBase, String, TryFromVal,
};
use std::vec::Vec as StdVec;

const U: i128 = 10_000_000;
const T0: u64 = 1_800_000_000; // a tick
const HOUR: u64 = 3_600;
const WEEK: u64 = 7 * 86_400;
const HALF: u64 = 1_800;
const SIZE: u64 = ACCOUNT / 10;
const BY_HOUR: i128 = U / 10;
const BY_WEEK: i128 = 2 * U;

#[contract]
struct Feed;
#[contractimpl]
impl Feed {
    pub fn silent(env: Env, yes: bool) {
        env.storage().instance().set(&0, &yes);
    }
    /// From now on it asks the bond to write down agent 0's misses, each time that `record` asks for a price.
    pub fn meddle(env: Env, bond: Address, owner: Address) {
        env.storage().instance().set(&1, &(bond, owner));
    }
    pub fn price(env: Env, asset: (Symbol, Symbol), timestamp: u64) -> Option<jari_record::PriceData> {
        if let Some((bond, owner)) = env.storage().instance().get::<_, (Address, Address)>(&1) {
            let _ = BondClient::new(&env, &bond).try_miss(&owner, &0);
        }
        assert_eq!(asset.0, symbol_short!("Other"));
        let silent: bool = env.storage().instance().get(&0).unwrap_or(false);
        (!silent && timestamp <= env.ledger().timestamp()).then(|| jari_record::PriceData { price: 100 + (timestamp / 300 % 7) as i128, timestamp: timestamp / 300 * 300 })
    }
}

/// What a call was sealed with, and its number.
#[derive(Clone)]
struct Call {
    index: u32,
    coin: Symbol,
    up: bool,
    salt: BytesN<32>,
}

struct W {
    env: Env,
    b: BondClient<'static>,
    record: RecordBookClient<'static>,
    market: RealMarketClient<'static>,
    feed: FeedClient<'static>,
    usdc: Address,
    owner: Address,
    operator: Address,
    hour: u64,
    week: u64,
    /// Four people with 100 USDC each.
    p: StdVec<Address>,
}

/// An agent of ours with 5 USDC behind it, 1,000 in its owner's wallet, and two plans.
fn world() -> W {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(T0);
    let admin = Address::generate(&env);
    let reg = RegistryClient::new(&env, &env.register(Registry, (admin.clone(),)));
    let market = RealMarketClient::new(&env, &env.register(RealMarket, (admin.clone(), reg.address.clone())));
    reg.set_reporter(&market.address, &true);
    let feed = FeedClient::new(&env, &env.register(Feed, ()));
    let record = RecordBookClient::new(&env, &env.register(RecordBook, (feed.address.clone(),)));
    // this crate's code, or the built file that BOND_WASM names, the one that is deployed
    let id = match std::env::var("BOND_WASM") {
        Ok(file) => env.register(std::fs::read(file).unwrap().as_slice(), (record.address.clone(), market.address.clone())),
        Err(_) => env.register(Bond, (record.address.clone(), market.address.clone())),
    };
    let b = BondClient::new(&env, &id);
    let usdc = env.register_stellar_asset_contract_v2(admin).address();
    let (owner, operator) = (Address::generate(&env), Address::generate(&env));
    let p = (0..4).map(|_| Address::generate(&env)).collect::<StdVec<_>>();
    StellarAssetClient::new(&env, &usdc).mint(&owner, &(1_000 * U));
    for a in &p {
        StellarAssetClient::new(&env, &usdc).mint(a, &(100 * U));
    }
    let mut w = W { env, b, record, market, feed, usdc, owner, operator, hour: 0, week: 0, p };
    (w.hour, w.week) = (w.list(BY_HOUR, HOUR), w.list(BY_WEEK, WEEK));
    w.b.open(&w.owner, &0, &w.operator, &symbol_short!("laggard"), &w.usdc, &vec![&w.env, w.hour, w.week]);
    w.b.stake(&w.owner, &0, &(5 * U));
    w
}

impl W {
    fn list(&self, price: i128, secs: u64) -> u64 {
        self.market.list_plan(&self.owner, &self.usdc, &String::from_str(&self.env, "Laggard"), &1, &price, &secs, &false, &0, &0)
    }
    fn now(&self) -> u64 {
        self.env.ledger().timestamp()
    }
    fn at(&self, t: u64) {
        assert!(t >= self.now());
        self.env.ledger().set_timestamp(t);
    }
    fn agent(&self) -> Agent {
        self.env.as_contract(&self.b.address, || load(&self.env, &(self.owner.clone(), 0))).unwrap()
    }
    /// Calls made, missed and open, as `record` has them.
    fn public(&self) -> (u64, u64, u64) {
        let a: jari_record::Agent = self.env.as_contract(&self.record.address, || self.env.storage().persistent().get(&(self.owner.clone(), 0u32))).unwrap();
        let raw: [u8; BOOK] = a.2.to_array();
        let word = |i: usize| u64::from_le_bytes(raw[i * 8..i * 8 + 8].try_into().unwrap());
        (word(2), word(4), word(9))
    }
    fn bal(&self, a: &Address) -> i128 {
        TokenClient::new(&self.env, &self.usdc).balance(a)
    }
    fn spent(&self, i: usize) -> i128 {
        100 * U - self.bal(&self.p[i])
    }
    fn seal(&self, c: &Call) -> BytesN<32> {
        self.record_seal(&self.owner, c)
    }
    fn record_seal(&self, owner: &Address, c: &Call) -> BytesN<32> {
        let v: Vec<Val> = (&self.record.address, owner, 0u32, c.index, &c.coin, c.up, &c.salt).into_val(&self.env);
        self.env.crypto().sha256(&v.to_xdr(&self.env)).to_bytes()
    }
    fn next(&self, coin: &str) -> Call {
        let index = self.agent().made;
        Call { index, coin: Symbol::new(&self.env, coin), up: true, salt: BytesN::from_array(&self.env, &[index as u8 + 1; 32]) }
    }
    /// Seal a call of half an hour now. Its content, and when it ends.
    fn call(&self) -> (Call, u64) {
        let c = self.next("SOL");
        self.commit(&c);
        (c, self.agent().waiting.last().unwrap().end)
    }
    fn commit(&self, c: &Call) {
        self.b.commit(&self.owner, &0, &c.index, &self.seal(c), &SIZE, &HALF);
    }
    fn reveal(&self, c: &Call) {
        self.b.reveal(&self.owner, &0, &c.coin, &c.up, &c.salt);
    }
    fn refuse(&self, c: &Call) -> Error {
        self.b.try_reveal(&self.owner, &0, &c.coin, &c.up, &c.salt).unwrap_err().unwrap()
    }
    /// Somebody with the salt opens it in `record`, past the bond.
    fn direct(&self, c: &Call) {
        self.record.reveal(&self.owner, &0, &c.coin, &c.up, &c.salt);
    }
    fn rent(&self, i: usize, plan: u64, periods: u32) -> u64 {
        self.b.rent(&self.p[i], &self.owner, &0, &plan, &periods)
    }
    fn refuse_rent(&self, i: usize, plan: u64) -> Error {
        self.b.try_rent(&self.p[i], &self.owner, &0, &plan, &1).unwrap_err().unwrap()
    }
    fn refuse_settle(&self, sub: u64) -> Error {
        self.b.try_settle(&sub).unwrap_err().unwrap()
    }
    fn refuse_take(&self, amount: i128) -> Error {
        self.b.try_take(&self.owner, &0, &amount).unwrap_err().unwrap()
    }
    /// What the contract has is what the owner has in it, and what is set aside is there.
    fn sound(&self) {
        let a = self.agent();
        assert_eq!(self.bal(&self.b.address), a.stake);
        assert!(a.held >= 0 && a.held <= a.stake);
    }
}

#[test]
fn a_missed_call_pays_everybody_who_rented_then_once() {
    let w = world();
    let (a, b) = (w.rent(0, w.hour, 1), w.rent(1, w.week, 1));
    assert_eq!((w.agent().stake, w.agent().held), (5 * U, BY_HOUR + BY_WEEK));
    w.at(T0 + 60);
    let (_, end) = w.call();
    w.at(end + OPEN_FOR + 1);
    // the same miss, two renters, each their own period's price. Nobody has to post the miss first
    assert_eq!(w.b.settle(&a), BY_HOUR);
    assert_eq!(w.b.settle(&b), BY_WEEK);
    assert_eq!((w.spent(0), w.spent(1)), (0, 0));
    assert_eq!((w.agent().stake, w.agent().held), (5 * U - BY_HOUR - BY_WEEK, 0));
    // twice is not possible
    assert_eq!((w.refuse_settle(a), w.refuse_settle(b)), (Error::NotFound, Error::NotFound));
    // and the public record says the same
    assert_eq!(w.public(), (1, 1, 0));
    assert_eq!(w.agent().missed, vec![&w.env, T0 + 60]);
    w.sound();
}

#[test]
fn a_call_that_is_opened_pays_nobody_and_frees_the_money() {
    let w = world();
    let a = w.rent(0, w.hour, 1);
    let (c, end) = w.call();
    w.at(end);
    w.reveal(&c);
    assert_eq!(w.public(), (1, 0, 0));
    // it was a bad or a good call, that isn't what the stake is for
    assert_eq!(w.refuse_settle(a), Error::Running);
    w.at(T0 + HOUR - 1);
    assert_eq!(w.refuse_settle(a), Error::Running);
    w.at(T0 + HOUR);
    assert_eq!(w.b.settle(&a), 0);
    assert_eq!((w.agent().stake, w.agent().held, w.spent(0)), (5 * U, 0, BY_HOUR));
    w.sound();
}

#[test]
fn a_call_sealed_in_the_last_second_still_holds_the_money() {
    let w = world();
    let a = w.rent(0, w.hour, 1);
    w.at(T0 + HOUR - 1);
    let (_, end) = w.call();
    w.at(end + OPEN_FOR);
    assert_eq!(w.refuse_settle(a), Error::Running, "the rental is over, and its last call can still be opened or missed");
    assert_eq!(w.refuse_take(5 * U), Error::NotFree);
    w.at(end + OPEN_FOR + 1);
    assert_eq!(w.b.settle(&a), BY_HOUR);
    w.sound();
}

#[test]
fn cheat_rent_after_the_call_or_before_an_agent_that_is_silent() {
    let w = world();
    let (_, end) = w.call();
    // the renter comes one second later: that call isn't theirs
    w.at(T0 + 1);
    let late = w.rent(0, w.hour, 1);
    w.at(end + OPEN_FOR + 1);
    assert_eq!(w.b.settle(&late), 0);
    // the agent is dead from now on, and somebody rents it for that reason: no call, no miss, nothing back
    let hopeful = w.rent(1, w.hour, 1);
    w.at(w.now() + HOUR);
    assert_eq!(w.b.settle(&hopeful), 0);
    assert_eq!((w.spent(0), w.spent(1), w.agent().stake), (BY_HOUR, BY_HOUR, 5 * U));
    // the end of a rental isn't in it
    let a = w.rent(2, w.hour, 1);
    w.at(w.now() + HOUR);
    let (_, end) = w.call();
    w.at(end + OPEN_FOR + 1);
    assert_eq!(w.b.settle(&a), 0);
    w.sound();
}

#[test]
fn cheat_the_owner_takes_the_money_before_it_is_due() {
    let w = world();
    // the owner is quicker than the renter, in the same second: the renter's payment fails as a whole
    w.b.take(&w.owner, &0, &(5 * U - BY_HOUR + 1));
    assert_eq!(w.refuse_rent(0, w.hour), Error::NoCover);
    assert_eq!((w.spent(0), w.market.sub_count(), w.agent().held), (0, 0, 0));
    // the renter is quicker: that part stays
    w.b.stake(&w.owner, &0, &1);
    let a = w.rent(0, w.hour, 1);
    assert_eq!(w.refuse_take(1), Error::NotFree);
    let (_, end) = w.call();
    w.at(end + OPEN_FOR + 1);
    assert_eq!(w.refuse_take(1), Error::NotFree);
    assert_eq!(w.b.settle(&a), BY_HOUR);
    assert_eq!(w.bal(&w.b.address), 0);
    w.sound();
}

#[test]
fn cheat_the_owner_rents_from_themselves() {
    let w = world();
    let real = w.rent(0, w.week, 1);
    // a second wallet of the owner's: it can fill up what is free, and not touch what isn't
    let fake = [w.rent(1, w.week, 1), w.rent(1, w.hour, 1)];
    let (_, end) = w.call();
    w.at(end + OPEN_FOR + 1);
    for sub in fake {
        w.b.settle(&sub);
    }
    w.b.take(&w.owner, &0, &(w.agent().stake - w.agent().held));
    assert_eq!(w.b.settle(&real), BY_WEEK);
    assert_eq!((w.spent(0), w.bal(&w.b.address)), (0, 0));
    w.sound();
}

#[test]
fn the_three_hour_mark_is_the_same_second_as_in_the_record() {
    let w = world();
    let (c, end) = w.call();
    w.at(end - 1);
    assert_eq!(w.refuse(&c), Error::NotEnded);
    w.at(end + OPEN_FOR);
    assert_eq!(w.b.try_miss(&w.owner, &0).unwrap_err().unwrap(), Error::NothingMissed);
    w.reveal(&c);
    assert_eq!((w.public(), w.agent().missed.len()), ((1, 0, 0), 0));

    let a = w.rent(0, w.hour, 1);
    let (c, end) = w.call();
    w.at(end + OPEN_FOR + 1);
    assert_eq!(w.refuse(&c), Error::NoneOpen);
    assert!(w.record.try_reveal(&w.owner, &0, &c.coin, &c.up, &c.salt).is_err());
    w.b.miss(&w.owner, &0);
    assert_eq!((w.public(), w.agent().missed.len()), ((2, 1, 0), 1));
    assert_eq!(w.b.settle(&a), BY_HOUR);
}

#[test]
fn the_times_are_the_records_own() {
    for s in [0, 1, 299, 300, 301, 599] {
        let w = world();
        w.at(T0 + s);
        let (c, end) = w.call();
        let raw: jari_record::Agent = w.env.as_contract(&w.record.address, || w.env.storage().persistent().get(&(w.owner.clone(), 0u32))).unwrap();
        // the first open call stands after eleven numbers and the running hash's 32 bytes less one number: seal, size, start, end
        let raw = raw.2.to_array();
        let first = BOOK - 3 * 56;
        assert_eq!(raw[first..first + 32], w.seal(&c).to_array());
        assert_eq!(u64::from_le_bytes(raw[first + 48..first + 56].try_into().unwrap()), end);
    }
    assert_eq!((TICK, OPEN_FOR, MAX_OPEN), (jari_record::TICK, jari_record::OPEN_FOR, jari_record::MAX_OPEN as u32));
    assert_eq!(COST, 1_000);
}

#[test]
fn a_stranger_with_the_salt_opens_it() {
    let w = world();
    let a = w.rent(0, w.hour, 1);
    let (c, end) = w.call();
    w.at(end);
    // whoever sends it signs nothing: the salt is all it takes
    w.env.set_auths(&[]);
    w.reveal(&c);
    assert_eq!(w.public(), (1, 0, 0));
    w.at(T0 + HOUR);
    assert_eq!(w.b.settle(&a), 0);
}

#[test]
fn a_call_opened_past_the_bond_has_to_be_shown_here_too() {
    let w = world();
    // alone, and with a later call behind it that hasn't ended, that has ended, and that was opened as well
    let (c, end) = w.call();
    w.at(end);
    w.direct(&c);
    w.reveal(&c);
    let (a, _) = w.call();
    w.at(w.now() + 900);
    let (b, end) = w.call();
    w.at(end - 900);
    w.direct(&a);
    w.reveal(&a);
    let (c, _) = w.call();
    w.at(w.now() + 900);
    let (d, last) = w.call();
    w.at(last);
    w.direct(&b);
    w.direct(&c);
    w.reveal(&b);
    w.direct(&d);
    w.reveal(&c);
    w.reveal(&d);
    assert_eq!((w.public(), w.agent().missed.len(), w.agent().waiting.len()), ((5, 0, 0), 0, 0));
    // never shown here: the owner pays, though the record has it. That is what the runner is for
    let sub = w.rent(0, w.hour, 1);
    let (c, end) = w.call();
    w.at(end);
    w.direct(&c);
    w.at(end + OPEN_FOR + 1);
    assert_eq!(w.b.settle(&sub), BY_HOUR);
    assert_eq!(w.public(), (6, 0, 0));
}

#[test]
fn cheat_a_coin_the_record_never_opens() {
    let w = world();
    let a = w.rent(0, w.hour, 1);
    let c = w.next("DOGE");
    w.commit(&c);
    let end = w.agent().waiting.get(0).unwrap().end;
    w.at(end);
    // the record answers "another seal" for this one, which must not pass for "opened before"
    assert_eq!(w.refuse(&c), Error::BadSeal);
    w.at(end + OPEN_FOR + 1);
    assert_eq!(w.b.settle(&a), BY_HOUR);
    assert_eq!(w.public(), (1, 1, 0));
}

#[test]
fn cheat_the_same_coin_in_a_form_the_record_doesnt_know() {
    let w = world();
    let a = w.rent(0, w.hour, 1);
    let (c, end) = w.call();
    w.at(end);
    // another contract can hand over "SOL" as an object. It is equal, and gives the same seal, but its raw value differs
    let long = Symbol::try_from_val(&w.env, &w.env.host().symbol_new_from_slice(b"SOL").unwrap().to_val()).unwrap();
    assert_eq!(long, c.coin);
    assert_ne!(long.to_val().get_payload(), c.coin.to_val().get_payload());
    // alone, `record` refuses it, as a coin it doesn't know
    assert!(w.record.try_reveal(&w.owner, &0, &long, &c.up, &c.salt).is_err());
    w.reveal(&Call { coin: long, ..c });
    // it counts here, so it has to count there
    assert_eq!((w.agent().waiting.len(), w.public()), (0, (1, 0, 0)));
    w.at(w.now() + HOUR);
    assert_eq!(w.b.settle(&a), 0);
}

/// `record` can't be called again while it runs. Whoever gets a turn in the middle of one of its calls (a contract that holds the
/// owner's key does, in `open`) could ask the bond then.
#[test]
fn cheat_write_a_miss_down_while_the_record_is_busy() {
    let w = world();
    // an agent that has nothing to do with the bond, and whose call is opened late enough
    let other = Address::generate(&w.env);
    w.record.open(&other, &0, &other, &symbol_short!("other"));
    let (_, end) = w.call();
    w.at(T0 + 900);
    let (c1, end1) = w.call();
    let x = Call { index: 0, coin: symbol_short!("BTC"), up: true, salt: BytesN::from_array(&w.env, &[7; 32]) };
    w.record.commit(&other, &0, &0, &w.record_seal(&other, &x), &SIZE, &HALF);
    w.at(end + OPEN_FOR + 1);
    assert!(w.now() <= end1 + OPEN_FOR);
    w.feed.meddle(&w.b.address, &w.owner);
    w.record.reveal(&other, &0, &x.coin, &x.up, &x.salt);
    // neither has it, or both
    assert_eq!((w.agent().missed.len(), w.public().1), (0, 0));
    w.b.miss(&w.owner, &0);
    assert_eq!((w.agent().missed.len(), w.public().1), (1, 1));
    // so the next call can still be opened in its own time
    w.reveal(&c1);
    assert_eq!((w.agent().missed.len(), w.agent().waiting.len(), w.public()), (1, 0, (2, 1, 0)));
}

#[test]
fn cheat_other_words_for_the_same_call() {
    let w = world();
    let (c, end) = w.call();
    w.at(end);
    let bad = BytesN::from_array(&w.env, &[9; 32]);
    for x in [Call { up: false, ..c.clone() }, Call { coin: symbol_short!("BTC"), ..c.clone() }, Call { salt: bad, ..c.clone() }] {
        assert_eq!(w.refuse(&x), Error::BadSeal);
    }
    w.reveal(&c);
    assert_eq!(w.refuse(&c), Error::NoneOpen);
}

#[test]
fn without_a_price_it_is_opened_neither_here_nor_there() {
    let w = world();
    let a = w.rent(0, w.hour, 1);
    let (c, end) = w.call();
    w.at(end);
    w.feed.silent(&true);
    assert_eq!(w.refuse(&c), Error::NotOpened);
    assert_eq!((w.public(), w.agent().waiting.len()), ((1, 0, 1), 1));
    w.feed.silent(&false);
    w.reveal(&c);
    // and when Reflector stays away for three hours, both say missed
    let (c, end) = w.call();
    w.feed.silent(&true);
    w.at(end + OPEN_FOR);
    assert_eq!(w.refuse(&c), Error::NotOpened);
    w.at(end + OPEN_FOR + 1);
    assert_eq!(w.b.settle(&a), BY_HOUR);
    assert_eq!(w.public(), (2, 1, 0));
}

#[test]
fn cheat_seal_past_the_bond() {
    let w = world();
    let c = w.next("SOL");
    w.env.set_auths(&[]);
    // nobody but the bond can seal for this agent: not its owner and not its operator, who sign for themselves here
    for who in [&w.owner, &w.operator] {
        let args = (&w.owner, 0u32, 0u32, w.seal(&c), SIZE, HALF).into_val(&w.env);
        w.env.mock_auths(&[MockAuth { address: who, invoke: &MockAuthInvoke { contract: &w.record.address, fn_name: "commit", args, sub_invokes: &[] } }]);
        assert!(w.record.try_commit(&w.owner, &0, &0, &w.seal(&c), &SIZE, &HALF).is_err());
    }
    // and through the bond only the operator can
    for (who, may) in [(&w.owner, false), (&w.p[0], false), (&w.operator, true)] {
        let args = (&w.owner, 0u32, 0u32, w.seal(&c), SIZE, HALF).into_val(&w.env);
        w.env.mock_auths(&[MockAuth { address: who, invoke: &MockAuthInvoke { contract: &w.b.address, fn_name: "commit", args, sub_invokes: &[] } }]);
        assert_eq!(w.b.try_commit(&w.owner, &0, &0, &w.seal(&c), &SIZE, &HALF).is_ok(), may);
    }
}

#[test]
fn an_agent_with_a_past_cant_be_bonded() {
    let w = world();
    let open = |n: u32| w.b.try_open(&w.owner, &n, &w.operator, &symbol_short!("again"), &w.usdc, &vec![&w.env]).is_ok();
    // one that is here, one that skips a number, and one that somebody opened in the record alone
    assert!(!open(0) && !open(2));
    w.record.open(&w.owner, &1, &w.operator, &symbol_short!("free"));
    assert!(!open(1));
    assert_eq!(w.b.try_stake(&w.owner, &1, &U).unwrap_err().unwrap(), Error::NotFound);
    assert!(open(2));
}

#[test]
fn only_the_owner_moves_the_stake_and_only_the_renter_pays() {
    let w = world();
    w.env.set_auths(&[]);
    let (o, plans) = (&w.owner, vec![&w.env, w.hour]);
    assert!(w.b.try_stake(o, &0, &U).is_err());
    assert!(w.b.try_take(o, &0, &U).is_err());
    assert!(w.b.try_change(o, &0, &w.p[0], &plans).is_err());
    assert!(w.b.try_open(o, &1, &w.p[0], &symbol_short!("x"), &w.usdc, &plans).is_err());
    assert!(w.b.try_rent(&w.p[0], o, &0, &w.hour, &1).is_err());
    // one signature of the renter's covers it all: the rental, the subscription in it and the payment in that
    let pay = MockAuthInvoke { contract: &w.usdc, fn_name: "transfer", args: (&w.p[0], &w.market.address, BY_HOUR).into_val(&w.env), sub_invokes: &[] };
    let subscribe = MockAuthInvoke { contract: &w.market.address, fn_name: "subscribe", args: (&w.p[0], w.hour, 1u32).into_val(&w.env), sub_invokes: &[pay] };
    let rent = MockAuthInvoke { contract: &w.b.address, fn_name: "rent", args: (&w.p[0], o, 0u32, w.hour, 1u32).into_val(&w.env), sub_invokes: &[subscribe] };
    w.env.mock_auths(&[MockAuth { address: &w.p[0], invoke: &rent }]);
    w.rent(0, w.hour, 1);
    assert_eq!((w.spent(0), w.agent().held), (BY_HOUR, BY_HOUR));
}

#[test]
fn only_this_agents_plans_count() {
    let w = world();
    let free = w.list(BY_HOUR, HOUR);
    assert_eq!(w.refuse_rent(0, free), Error::BadPlan);
    // on the list, but somebody else's, in another token, or longer than a year
    let other = Address::generate(&w.env);
    let theirs = w.market.list_plan(&other, &w.usdc, &String::from_str(&w.env, "x"), &1, &U, &HOUR, &false, &0, &0);
    let token = w.env.register_stellar_asset_contract_v2(other.clone()).address();
    StellarAssetClient::new(&w.env, &token).mint(&w.p[0], &U);
    let strange = w.market.list_plan(&w.owner, &token, &String::from_str(&w.env, "x"), &1, &1, &HOUR, &false, &0, &0);
    let endless = w.list(BY_HOUR, u64::MAX);
    w.b.change(&w.owner, &0, &w.operator, &vec![&w.env, theirs, strange, endless]);
    for plan in [theirs, strange, endless] {
        assert_eq!(w.refuse_rent(0, plan), Error::BadPlan);
    }
    assert_eq!((w.spent(0), w.market.sub_count()), (0, 0));
    let five = vec![&w.env, 0, 1, 2, 3, 4];
    assert_eq!(w.b.try_change(&w.owner, &0, &w.operator, &five).unwrap_err().unwrap(), Error::BadPlan);
}

#[test]
fn a_new_price_or_a_new_key_changes_nothing_for_who_is_in() {
    let w = world();
    let a = w.rent(0, w.week, 1);
    let dear = w.list(3 * U, WEEK);
    let key = Address::generate(&w.env);
    w.b.change(&w.owner, &0, &key, &vec![&w.env, dear]);
    assert_eq!(w.refuse_rent(1, w.week), Error::BadPlan);
    let b = w.rent(1, dear, 1);
    assert_eq!(w.agent().held, BY_WEEK + 3 * U);
    // the plans are taken off altogether, and a call is missed
    w.b.change(&w.owner, &0, &key, &vec![&w.env]);
    let (_, end) = w.call();
    w.at(end + OPEN_FOR + 1);
    assert_eq!((w.b.settle(&a), w.b.settle(&b)), (BY_WEEK, 3 * U));
    assert_eq!((w.spent(0), w.spent(1), w.agent().stake), (0, 0, 0));
}

#[test]
fn a_renter_who_cancels_is_covered_for_what_they_paid() {
    let w = world();
    let (a, b) = (w.rent(0, w.hour, 5), w.rent(1, w.hour, 5));
    w.at(T0 + 100);
    let (_, end) = w.call();
    // both leave in their first hour, and four come back to them
    w.at(T0 + 200);
    w.market.cancel_sub(&w.p[0], &a);
    assert_eq!(w.spent(0), BY_HOUR);
    w.at(end + OPEN_FOR + 1);
    assert_eq!(w.b.settle(&a), BY_HOUR);
    assert_eq!(w.spent(0), 0);
    assert_eq!(w.b.settle(&b), BY_HOUR);
    // a call from after they left isn't theirs
    let c = w.rent(2, w.hour, 5);
    w.at(w.now() + 10);
    w.market.cancel_sub(&w.p[2], &c);
    w.at(w.now() + HOUR);
    let (_, end) = w.call();
    w.at(end + OPEN_FOR + 1);
    assert_eq!(w.b.settle(&c), 0);
    assert_eq!(w.spent(2), BY_HOUR);
    w.sound();
}

#[test]
fn several_periods_and_several_misses_are_one_payment() {
    let w = world();
    let a = w.rent(0, w.hour, 12);
    for _ in 0..3 {
        w.call();
        w.at(w.now() + 900);
    }
    assert_eq!(w.b.try_commit(&w.owner, &0, &3, &w.seal(&w.next("SOL")), &SIZE, &HALF).unwrap_err().unwrap(), Error::TooManyOpen);
    w.at(w.now() + 6 * HOUR);
    // all three at once
    w.b.miss(&w.owner, &0);
    assert_eq!((w.agent().missed.len(), w.public()), (3, (3, 3, 0)));
    assert_eq!(w.b.settle(&a), BY_HOUR);
    assert_eq!(w.refuse_settle(a), Error::NotFound);
    assert_eq!(w.spent(0), 11 * BY_HOUR);
    w.sound();
}

#[test]
fn a_miss_in_front_of_a_call_that_can_still_be_opened() {
    let w = world();
    w.call();
    w.at(T0 + 900);
    let (c, end) = w.call();
    w.at(end + OPEN_FOR);
    // the older one's time is over, the newer one's isn't, and nobody posted the miss
    w.reveal(&c);
    assert_eq!((w.agent().missed.len(), w.agent().waiting.len(), w.public()), (1, 0, (2, 1, 0)));
    // sealing the next one posts a miss too
    let (_, end) = w.call();
    w.at(end + OPEN_FOR + 1);
    w.call();
    assert_eq!((w.agent().missed.len(), w.public()), (2, (4, 2, 1)));
}

#[test]
fn a_rental_past_the_bond_is_not_covered() {
    let w = world();
    let direct = w.market.subscribe(&w.p[0], &w.hour, &1);
    let (_, end) = w.call();
    w.at(end + OPEN_FOR + 1);
    assert_eq!(w.refuse_settle(direct), Error::NotFound);
    assert_eq!(w.refuse_settle(99), Error::NotFound);
}

#[test]
fn amounts_that_dont_fit() {
    let w = world();
    for bad in [0, -1, i128::MIN] {
        assert_eq!(w.refuse_take(bad), Error::BadAmount);
        assert_eq!(w.b.try_stake(&w.owner, &0, &bad).unwrap_err().unwrap(), Error::BadAmount);
    }
    assert_eq!(w.refuse_take(5 * U + 1), Error::NotFree);
    assert_eq!(w.refuse_take(i128::MAX), Error::NotFree);
    assert!(w.b.try_stake(&w.owner, &0, &i128::MAX).is_err());
    let dear = w.list(i128::MAX, HOUR);
    w.b.change(&w.owner, &0, &w.operator, &vec![&w.env, dear]);
    assert!(w.b.try_rent(&w.p[0], &w.owner, &0, &dear, &1).is_err());
    assert!(w.b.try_rent(&w.p[0], &w.owner, &0, &dear, &2).is_err());
    // the last ten-millionth
    w.b.take(&w.owner, &0, &(5 * U));
    w.b.stake(&w.owner, &0, &1);
    let least = w.list(1, HOUR);
    w.b.change(&w.owner, &0, &w.operator, &vec![&w.env, least]);
    w.rent(0, least, 1);
    assert_eq!(w.refuse_rent(1, least), Error::NoCover);
    w.sound();
}

#[test]
fn an_agent_that_missed_too_many_is_worn_out() {
    let w = world();
    for _ in 0..MAX_MISSED {
        let c = w.next("SOL");
        w.b.commit(&w.owner, &0, &c.index, &w.seal(&c), &(ACCOUNT / 100), &HALF);
        w.at(w.agent().waiting.last().unwrap().end + OPEN_FOR + 1);
    }
    // the last rental can still be paid out, with the entry as large as it gets
    let a = w.rent(0, w.hour, 1);
    w.b.miss(&w.owner, &0);
    assert_eq!((w.agent().missed.len(), w.public().1), (MAX_MISSED, MAX_MISSED as u64));
    w.at(w.now() + HOUR);
    assert_eq!(w.b.settle(&a), 0);
    let c = w.next("SOL");
    assert_eq!(w.b.try_commit(&w.owner, &0, &c.index, &w.seal(&c), &SIZE, &HALF).unwrap_err().unwrap(), Error::WornOut);
    // it never seals again, so nobody may pay for it either
    assert_eq!(w.refuse_rent(1, w.hour), Error::WornOut);
}

#[test]
fn money_set_aside_outlives_its_storage() {
    let w = world();
    let (a, b) = (w.rent(0, w.week, 1), w.rent(1, w.hour, 1));
    let (_, end) = w.call();
    let life = w.env.as_contract(&w.b.address, || {
        let s = w.env.storage().persistent();
        s.get_ttl(&a).min(s.get_ttl(&(w.owner.clone(), 0u32)))
    });
    // every entry is archived by now. An archived entry can be brought back, and says what it said
    w.env.ledger().with_mut(|l| {
        l.sequence_number += life + 10;
        l.timestamp = end + OPEN_FOR + 1;
    });
    assert_eq!((w.b.settle(&a), w.b.settle(&b)), (BY_WEEK, BY_HOUR));
    w.sound();
}

/// A few thousand steps nobody would think of. After each one the money adds up, no rental is lost, and nothing the record
/// counts as missed is taken for opened.
#[test]
fn anything_in_any_order() {
    let (mut paid_out, mut freed, mut opened, mut past) = (0, 0, 0, 0);
    for seed in 1..=12u64 {
        let w = world();
        let mut x = seed.wrapping_mul(0x9E37_79B9_7F4A_7C15);
        let mut dice = |n: u64| {
            x ^= x << 13;
            x ^= x >> 7;
            x ^= x << 17;
            x % n
        };
        let mut calls: StdVec<Call> = StdVec::new();
        let mut subs: StdVec<(u64, usize, i128)> = StdVec::new();
        for _ in 0..250 {
            match dice(9) {
                0 | 1 => {
                    let c = w.next("SOL");
                    if w.b.try_commit(&w.owner, &0, &c.index, &w.seal(&c), &(ACCOUNT / 80), &HALF).is_ok() {
                        calls.push(c);
                    }
                }
                2 | 3 => {
                    if let Some(c) = calls.iter().find(|c| c.index == w.agent().made - w.agent().waiting.len()) {
                        opened += w.b.try_reveal(&w.owner, &0, &c.coin, &c.up, &c.salt).is_ok() as u32;
                    }
                }
                4 => {
                    let i = calls.len() as u64;
                    if i > 0 {
                        let c = &calls[(i - 1 - dice(i.min(4))) as usize];
                        past += w.record.try_reveal(&w.owner, &0, &c.coin, &c.up, &c.salt).is_ok() as u32;
                    }
                }
                5 => {
                    let (i, plan) = (dice(4) as usize, if dice(5) == 0 { w.week } else { w.hour });
                    let periods = 1 + dice(3) as u32;
                    if let Ok(Ok(id)) = w.b.try_rent(&w.p[i], &w.owner, &0, &plan, &periods) {
                        subs.push((id, i, if plan == w.week { BY_WEEK } else { BY_HOUR }));
                    }
                }
                6 => {
                    if !subs.is_empty() {
                        let j = dice(subs.len() as u64) as usize;
                        let (id, i, price) = subs[j];
                        let before = w.bal(&w.p[i]);
                        if let Ok(Ok(paid)) = w.b.try_settle(&id) {
                            // paid exactly when a call from its time was missed, and never before that time was over otherwise
                            let s = w.market.sub(&id);
                            let until = s.start + s.periods as u64 * s.period_secs;
                            let missed = w.agent().missed.iter().any(|t| t >= s.start && t < until);
                            assert_eq!(paid, if missed { price } else { 0 });
                            assert!(missed || w.now() >= until);
                            assert_eq!(w.bal(&w.p[i]) - before, paid);
                            if missed { paid_out += 1 } else { freed += 1 }
                            subs.remove(j);
                        }
                    }
                }
                7 => {
                    let _ = w.b.try_take(&w.owner, &0, &(dice(U as u64) as i128 + 1));
                    let _ = w.b.try_stake(&w.owner, &0, &(dice(U as u64) as i128 + 1));
                }
                _ => {
                    if let Some((id, i, _)) = subs.last() {
                        let _ = w.market.try_cancel_sub(&w.p[*i], id);
                    }
                }
            }
            w.at(w.now() + [5, 200, 1_300, 5_000, 12_000][dice(5) as usize]);
            w.sound();
            let a = w.agent();
            assert_eq!(a.held, subs.iter().map(|s| s.2).sum::<i128>());
            assert_eq!(a.made as u64, w.public().0);
            assert_eq!(a.made as usize, calls.len());
        }
        // at the end everybody is settled, and the bond counts at least the misses the record does
        w.at(w.now() + 4 * WEEK);
        let _ = w.b.try_miss(&w.owner, &0);
        let _ = w.record.try_miss(&w.owner, &0);
        assert!(w.agent().missed.len() as u64 >= w.public().1, "seed {seed}");
        for (id, ..) in subs {
            w.b.settle(&id);
        }
        assert_eq!(w.agent().held, 0);
        w.sound();
    }
    // the dice did reach each of these
    assert!(paid_out > 20 && freed > 20 && opened > 100 && past > 20, "{paid_out} paid, {freed} freed, {opened} opened here, {past} past it");
}

#[path = "review.rs"]
mod review;
