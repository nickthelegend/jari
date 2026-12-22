//! Against the real market and registry contracts and Stellar Asset Contract tokens.
extern crate std;
use super::*;
use pumasi_market::{Market as RealMarket, MarketClient as Real, SubStatus, MAX_PERIODS as MARKET_MAX};
use pumasi_registry::{Registry, RegistryClient};
use soroban_sdk::{
    testutils::{Address as _, Events as _, Ledger, MockAuth, MockAuthInvoke},
    token::StellarAssetClient,
    BytesN, TryFromVal, Val,
};
use std::vec::Vec as StdVec;

const U: i128 = 10_000_000;
const T0: u64 = 1_800_000_000;
const WEEK: u64 = 7 * 86_400;
const PRICE: i128 = 2 * U;

struct W {
    env: Env,
    c: SplitBookClient<'static>,
    m: Real<'static>,
    usdc: Address,
    provider: Address,
    plan: u64,
    /// Five people with 100 USDC each.
    p: StdVec<Address>,
}

fn w() -> W {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(T0);
    let admin = Address::generate(&env);
    let reg = RegistryClient::new(&env, &env.register(Registry, (admin.clone(),)));
    let m = Real::new(&env, &env.register(RealMarket, (admin.clone(), reg.address.clone())));
    reg.set_reporter(&m.address, &true);
    let usdc = env.register_stellar_asset_contract_v2(admin).address();
    let provider = Address::generate(&env);
    let plan = m.list_plan(&provider, &usdc, &String::from_str(&env, "Page watcher weekly"), &500, &PRICE, &WEEK, &false, &0, &0);
    // this crate's code, or the built file that SPLIT_WASM names, the one that is deployed
    let id = match std::env::var("SPLIT_WASM") {
        Ok(file) => env.register(std::fs::read(file).unwrap().as_slice(), (m.address.clone(),)),
        Err(_) => env.register(SplitBook, (m.address.clone(),)),
    };
    let c = SplitBookClient::new(&env, &id);
    c.allow(&plan, &4);
    let p = (0..5).map(|_| Address::generate(&env)).collect::<StdVec<_>>();
    for a in &p {
        StellarAssetClient::new(&env, &usdc).mint(a, &(100 * U));
    }
    W { env, c, m, usdc, provider, plan, p }
}

impl W {
    fn bal(&self, a: &Address) -> i128 {
        TokenClient::new(&self.env, &self.usdc).balance(a)
    }
    fn held(&self) -> i128 {
        self.bal(&self.c.address)
    }
    fn spent(&self, i: usize) -> i128 {
        100 * U - self.bal(&self.p[i])
    }
    /// A split of `periods` weeks started by person 0, with a day to fill it.
    fn start(&self, seats: u32, periods: u32) -> u64 {
        self.c.start(&self.p[0], &self.plan, &periods, &seats, &(self.env.ledger().timestamp() + 86_400))
    }
    /// The same, with every seat taken.
    fn full(&self, seats: u32, periods: u32) -> u64 {
        let id = self.start(seats, periods);
        for i in 1..seats as usize {
            self.c.join(&self.p[i], &id);
        }
        id
    }
    fn split(&self, id: u64) -> Split {
        self.env.as_contract(&self.c.address, || load(&self.env, id)).unwrap()
    }
    fn sub(&self, id: u64) -> pumasi_market::Sub {
        self.m.sub(&self.split(id).sub.unwrap())
    }
    fn later(&self, secs: u64) {
        self.env.ledger().with_mut(|l| l.timestamp += secs);
    }
    /// What this contract said in the last call: (what, who, amount).
    fn said(&self) -> StdVec<(Symbol, Address, i128)> {
        let all = self.env.events().all().filter_by_contract(&self.c.address);
        all.events().iter().map(|e| {
            let soroban_sdk::xdr::ContractEventBody::V0(b) = &e.body;
            let what = Symbol::try_from_val(&self.env, &Val::try_from_val(&self.env, &b.topics[3]).unwrap()).unwrap();
            let (who, amount) = <(Address, i128)>::try_from_val(&self.env, &Val::try_from_val(&self.env, &b.data).unwrap()).unwrap();
            (what, who, amount)
        }).collect()
    }
}
macro_rules! refuse {
    ($call:expr, $e:expr) => {
        assert_eq!($call.err().unwrap().unwrap(), $e)
    };
}

#[test]
fn three_people_share_a_subscription() {
    let w = w();
    let id = w.start(3, 4);
    // 8 USDC in three parts, each rounded up
    let part = 26_666_667;
    assert_eq!(w.said(), [(symbol_short!("start"), w.p[0].clone(), part)]);
    assert_eq!(w.held(), part);
    w.c.join(&w.p[1], &id);
    assert_eq!(w.m.sub_count(), 0);
    w.c.join(&w.p[2], &id);
    assert_eq!(w.said(), [(symbol_short!("join"), w.p[2].clone(), part), (symbol_short!("run"), w.p[2].clone(), 0)]);
    let s = w.sub(id);
    assert_eq!((s.subscriber, s.periods, s.paid, s.status), (w.c.address.clone(), 4, 4 * PRICE, SubStatus::Active));
    assert_eq!(w.held(), 3 * part - 4 * PRICE);
    for i in 0..3 {
        assert_eq!(w.spent(i), part);
    }
    // the provider is paid by the market as for anyone else
    w.m.claim_period(&w.provider, &0, &0, &BytesN::from_array(&w.env, &[1; 32]));
    assert_eq!(w.bal(&w.provider), PRICE);
    refuse!(w.c.try_join(&w.p[3], &id), Error::Full);
}

#[test]
fn before_it_is_full_anyone_leaves_alone_with_their_whole_part() {
    let w = w();
    let id = w.start(3, 3);
    w.c.join(&w.p[1], &id);
    // the one who started it leaves, and the seat is free again
    assert_eq!(w.c.take(&w.p[0], &id), 2 * U);
    assert_eq!((w.spent(0), w.held()), (0, 2 * U));
    refuse!(w.c.try_take(&w.p[0], &id), Error::NotIn);
    w.c.join(&w.p[2], &id);
    w.c.join(&w.p[0], &id);
    assert!(w.split(id).sub.is_some());
    refuse!(w.c.try_take(&w.p[1], &id), Error::Running);
}

#[test]
fn after_the_deadline_nobody_joins_and_everybody_gets_their_part_back() {
    let w = w();
    let id = w.start(3, 3);
    w.later(86_400);
    w.c.join(&w.p[1], &id); // the last second still counts
    w.later(1);
    refuse!(w.c.try_join(&w.p[2], &id), Error::TooLate);
    w.later(400 * 86_400); // there is no hurry to take it
    w.c.take(&w.p[1], &id);
    w.c.take(&w.p[0], &id);
    assert_eq!((w.spent(0), w.spent(1), w.held()), (0, 0, 0));
    // the last one out took the entry with them
    refuse!(w.c.try_join(&w.p[2], &id), Error::NotFound);
}

#[test]
fn cancelling_needs_more_than_half() {
    for (seats, votes) in [(2, 2), (3, 2), (4, 3)] {
        let w = w();
        let id = w.full(seats, 5);
        for i in 0..votes - 1 {
            assert!(!w.c.vote(&w.p[i], &id, &true));
            assert!(!w.c.vote(&w.p[i], &id, &true), "a second vote by the same member is one vote");
        }
        assert_eq!(w.sub(id).status, SubStatus::Active);
        // a vote can be taken back until then
        assert!(!w.c.vote(&w.p[0], &id, &false));
        assert!(!w.c.vote(&w.p[votes - 1], &id, &true));
        assert!(w.c.vote(&w.p[0], &id, &true));
        assert_eq!(w.sub(id).status, SubStatus::Cancelled);
        refuse!(w.c.try_vote(&w.p[0], &id, &true), Error::NotRunning);
    }
}

#[test]
fn what_comes_back_is_shared_equally_and_each_takes_it_alone() {
    let w = w();
    let id = w.full(3, 5);
    w.later(WEEK + 1); // two of the five weeks have begun
    w.c.vote(&w.p[0], &id, &true);
    w.c.vote(&w.p[1], &id, &true);
    let share = 3 * PRICE / 3;
    // the one who didn't vote for it is first
    assert_eq!(w.c.take(&w.p[2], &id), share);
    refuse!(w.c.try_take(&w.p[2], &id), Error::AlreadyTaken);
    refuse!(w.c.try_take(&w.p[3], &id), Error::NotIn);
    assert_eq!(w.c.take(&w.p[0], &id), share);
    assert_eq!(w.c.take(&w.p[1], &id), share);
    assert!((0..3).contains(&w.held()), "at most the rounding stays behind: {}", w.held());
}

#[test]
fn a_vote_to_cancel_after_the_last_week_began_brings_nothing_back() {
    let w = w();
    let id = w.full(2, 1);
    w.c.vote(&w.p[0], &id, &true);
    w.c.vote(&w.p[1], &id, &true);
    assert_eq!(w.c.take(&w.p[0], &id), 0);
}

#[test]
fn rounding_never_leaves_a_debt() {
    // every price from 1 to 60 ten-millionths, every number of seats, every number of periods to cancel after
    for price in 1..=60i128 {
        for seats in 2..=4u32 {
            let w = w();
            let plan = w.m.list_plan(&w.provider, &w.usdc, &String::from_str(&w.env, "x"), &1, &price, &WEEK, &false, &0, &0);
            w.c.allow(&plan, &4);
            let id = w.c.start(&w.p[0], &plan, &7, &seats, &(T0 + 1));
            for i in 1..seats as usize {
                w.c.join(&w.p[i], &id);
            }
            let part = w.split(id).part;
            assert!(part * seats as i128 >= 7 * price && (part - 1) * (seats as i128) < 7 * price);
            w.later((price as u64 % 8) * WEEK);
            for i in 0..=(seats / 2) as usize {
                w.c.vote(&w.p[i], &id, &true);
            }
            for i in 0..seats as usize {
                w.c.take(&w.p[i], &id);
            }
            assert!((0..2 * seats as i128).contains(&w.held()), "{} left of {price} x 7 for {seats}", w.held());
        }
    }
}

#[test]
fn two_splits_never_touch_each_others_money() {
    let w = w();
    let (a, b) = (w.start(2, 1), w.start(4, 6));
    w.c.join(&w.p[1], &b);
    let of_b = 2 * w.split(b).part;
    w.c.join(&w.p[1], &a);
    assert!(w.held() - of_b < 2);
    w.c.vote(&w.p[0], &a, &true);
    w.c.vote(&w.p[1], &a, &true);
    w.c.take(&w.p[0], &a);
    w.c.take(&w.p[1], &a);
    assert!(w.held() >= of_b);
    w.c.take(&w.p[0], &b);
    w.c.take(&w.p[1], &b);
    assert!((0..2).contains(&w.held()));
}

#[test]
fn a_split_that_fell_asleep_still_pays_back() {
    use soroban_sdk::testutils::storage::Persistent as _;
    let w = w();
    let (waiting, cancelled) = (w.start(3, 2), w.full(2, 5));
    w.c.vote(&w.p[0], &cancelled, &true);
    w.c.vote(&w.p[1], &cancelled, &true);
    let ttl = |id: u64| w.env.as_contract(&w.c.address, || w.env.storage().persistent().get_ttl(&id));
    let sleep = ttl(waiting).max(ttl(cancelled)) + 1;
    // the storage time of both runs out, and the network puts them away
    w.env.ledger().with_mut(|l| {
        l.sequence_number += sleep;
        l.timestamp += 5 * sleep as u64;
    });
    assert_eq!(w.c.take(&w.p[0], &waiting), 13_333_334); // a third of two weeks, rounded up
    assert_eq!(w.c.take(&w.p[0], &cancelled), 4 * PRICE / 2);
    assert_eq!(w.c.take(&w.p[1], &cancelled), 4 * PRICE / 2);
}

#[test]
fn a_seat_is_sold_at_its_price_and_the_money_goes_to_the_seller() {
    let w = w();
    let id = w.full(3, 5);
    refuse!(w.c.try_buy(&w.p[3], &id, &w.p[1], &0), Error::NotForSale);
    w.c.vote(&w.p[1], &id, &true);
    w.c.ask(&w.p[1], &id, &(3 * U));
    refuse!(w.c.try_buy(&w.p[3], &id, &w.p[1], &(3 * U - 1)), Error::NotForSale);
    refuse!(w.c.try_buy(&w.p[0], &id, &w.p[1], &(3 * U)), Error::AlreadyIn);
    // the price went up between the look and the purchase
    w.c.ask(&w.p[1], &id, &(4 * U));
    refuse!(w.c.try_buy(&w.p[3], &id, &w.p[1], &(3 * U)), Error::NotForSale);
    let before = (w.bal(&w.p[1]), w.held());
    w.c.buy(&w.p[3], &id, &w.p[1], &(4 * U));
    assert_eq!((w.bal(&w.p[1]) - before.0, w.held(), w.spent(3)), (4 * U, before.1, 4 * U));
    let s = w.split(id);
    assert_eq!(s.members, vec![&w.env, w.p[0].clone(), w.p[3].clone(), w.p[2].clone()]);
    // the seller's vote and asking price went with them
    assert_eq!((s.marks, s.asks), (0, vec![&w.env, 0, 0, 0]));
    refuse!(w.c.try_vote(&w.p[1], &id, &true), Error::NotIn);
    refuse!(w.c.try_buy(&w.p[4], &id, &w.p[3], &(4 * U)), Error::NotForSale);
}

#[test]
fn no_seat_is_sold_before_it_runs_or_after_it_is_cancelled() {
    let w = w();
    let id = w.start(2, 2);
    refuse!(w.c.try_ask(&w.p[0], &id, &U), Error::NotRunning);
    w.c.join(&w.p[1], &id);
    refuse!(w.c.try_ask(&w.p[0], &id, &-1), Error::NotForSale);
    refuse!(w.c.try_ask(&w.p[2], &id, &U), Error::NotIn);
    w.c.ask(&w.p[0], &id, &U);
    w.c.vote(&w.p[0], &id, &true);
    w.c.vote(&w.p[1], &id, &true);
    refuse!(w.c.try_buy(&w.p[2], &id, &w.p[0], &U), Error::NotRunning);
    refuse!(w.c.try_ask(&w.p[0], &id, &U), Error::NotRunning);
}

#[test]
fn only_the_provider_says_whether_a_plan_is_split() {
    let w = w();
    let other = w.m.list_plan(&w.provider, &w.usdc, &String::from_str(&w.env, "x"), &1, &PRICE, &WEEK, &false, &0, &0);
    let until = T0 + 60;
    refuse!(w.c.try_start(&w.p[0], &other, &1, &2, &until), Error::BadSeats);
    w.c.allow(&other, &2);
    refuse!(w.c.try_start(&w.p[0], &other, &1, &3, &until), Error::BadSeats);
    let id = w.c.start(&w.p[0], &other, &1, &2, &until);
    refuse!(w.c.try_allow(&other, &5), Error::BadSeats);
    // switched off again: the split that is there goes on, a new one doesn't start
    w.c.allow(&other, &0);
    refuse!(w.c.try_start(&w.p[0], &other, &1, &2, &until), Error::BadSeats);
    w.c.join(&w.p[1], &id);
    assert!(w.split(id).sub.is_some());
}

#[test]
fn bad_starts_are_refused() {
    let w = w();
    assert_eq!(MAX_PERIODS, MARKET_MAX);
    for (periods, seats, until, e) in [
        (0, 2, T0 + 60, Error::BadTime),
        (MAX_PERIODS + 1, 2, T0 + 60, Error::BadTime),
        (1, 2, T0, Error::BadTime),
        (1, 2, T0 + MAX_WAIT + 1, Error::BadTime),
        (1, 1, T0 + 60, Error::BadSeats),
        (1, 5, T0 + 60, Error::BadSeats),
    ] {
        refuse!(w.c.try_start(&w.p[0], &w.plan, &periods, &seats, &until), e);
    }
    refuse!(w.c.try_join(&w.p[0], &9), Error::NotFound);
    let id = w.start(2, 1);
    refuse!(w.c.try_join(&w.p[0], &id), Error::AlreadyIn);
    assert_eq!(w.held(), PRICE / 2);
}

#[test]
fn nobody_acts_for_somebody_else() {
    let w = w();
    let id = w.full(3, 5);
    w.c.ask(&w.p[0], &id, &U);
    // from here on only person 4's signature counts, whatever is asked
    let env = &w.env;
    let (four, p0, p3) = (&w.p[4], &w.p[0], &w.p[3]);
    let as4 = |name: &'static str, args: Vec<Val>| {
        env.mock_auths(&[MockAuth { address: four, invoke: &MockAuthInvoke { contract: &w.c.address, fn_name: name, args, sub_invokes: &[] } }]);
    };
    as4("vote", (p0, id, true).into_val(env));
    assert!(w.c.try_vote(p0, &id, &true).is_err());
    as4("ask", (p0, id, 1i128).into_val(env));
    assert!(w.c.try_ask(p0, &id, &1).is_err());
    as4("buy", (p3, id, p0, U).into_val(env));
    assert!(w.c.try_buy(p3, &id, p0, &U).is_err());
    as4("take", (p0, id).into_val(env));
    assert!(w.c.try_take(p0, &id).is_err());
    as4("allow", (w.plan, 0u32).into_val(env));
    assert!(w.c.try_allow(&w.plan, &0).is_err());
    as4("start", (p3, w.plan, 1u32, 2u32, T0 + 60).into_val(env));
    assert!(w.c.try_start(p3, &w.plan, &1, &2, &(T0 + 60)).is_err());
    assert_eq!(w.split(id).marks, 0);
}

#[test]
fn the_contract_allows_the_market_exactly_the_price() {
    // real signatures only: each person allows their own part, and nothing is mocked for the contract itself
    let w = w();
    let id = w.start(2, 2);
    let part = w.split(id).part;
    w.env.mock_auths(&[MockAuth {
        address: &w.p[1],
        invoke: &MockAuthInvoke {
            contract: &w.c.address,
            fn_name: "join",
            args: (&w.p[1], id).into_val(&w.env),
            sub_invokes: &[MockAuthInvoke { contract: &w.usdc, fn_name: "transfer", args: (&w.p[1], &w.c.address, part).into_val(&w.env), sub_invokes: &[] }],
        },
    }]);
    w.c.join(&w.p[1], &id);
    assert_eq!(w.sub(id).paid, 2 * PRICE);
}
