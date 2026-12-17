//! Intent tests run against Soroswap's real factory, router and pair wasm
//! (vendor/soroswap, fetched from testnet and hash-checked) with Stellar Asset
//! Contract tokens, and against the real Pumasi registry. Nothing about
//! Soroswap is mocked: liquidity is added through the router and every swap
//! goes through a real pair. `FakePair` below is an attacker contract used to
//! show that a hop which is not a real pair can only make settle revert.
extern crate std;
use super::*;
use pumasi_registry::{Registry, RegistryClient as RegClient};
use soroban_sdk::{
    contract, contractimpl,
    testutils::{Address as _, AuthorizedFunction, Events as _, Ledger, MockAuth, MockAuthInvoke},
    token::{StellarAssetClient, TokenClient},
    vec, Event, IntoVal, String, Symbol,
};

mod soroswap_factory {
    soroban_sdk::contractimport!(file = "../vendor/soroswap/factory.wasm");
}
mod soroswap_router {
    soroban_sdk::contractimport!(file = "../vendor/soroswap/router.wasm");
}
mod soroswap_pair {
    soroban_sdk::contractimport!(file = "../vendor/soroswap/pair.wasm");
}

const U: i128 = 10_000_000; // 1.0 with 7 decimals
const T0: u64 = 1_800_000_000;
const L0: u32 = 1_000;

/// An attacker "pair": claims to swap token_0 <-> token_1 at 1:1 but keeps
/// whatever it is sent and pays nothing.
#[contract]
pub struct FakePair;

#[contractimpl]
impl FakePair {
    pub fn __constructor(env: Env, t0: Address, t1: Address) {
        env.storage().instance().set(&0u32, &t0);
        env.storage().instance().set(&1u32, &t1);
    }
    pub fn token_0(env: Env) -> Address {
        env.storage().instance().get(&0u32).unwrap()
    }
    pub fn token_1(env: Env) -> Address {
        env.storage().instance().get(&1u32).unwrap()
    }
    pub fn get_reserves(_env: Env) -> (i128, i128) {
        (1_000_000 * U, 1_000_000 * U)
    }
    pub fn swap(_env: Env, _a0: i128, _a1: i128, _to: Address) {}
}

struct W {
    env: Env,
    reg: RegClient<'static>,
    router: soroswap_router::Client<'static>,
    factory: soroswap_factory::Client<'static>,
    it: IntentsClient<'static>,
    usdc: Address,
    xlm: Address,
    eurc: Address,
    user: Address,
    hana: Address,
    dul: Address,
}

fn sac(env: &Env, admin: &Address) -> Address {
    env.register_stellar_asset_contract_v2(admin.clone()).address()
}

fn w() -> W {
    let env = Env::default();
    env.mock_all_auths();
    env.cost_estimate().budget().reset_unlimited();
    env.ledger().set_timestamp(T0);
    env.ledger().set_sequence_number(L0);
    let admin = Address::generate(&env);
    let usdc = sac(&env, &admin);
    let xlm = sac(&env, &admin);
    let eurc = sac(&env, &admin);

    // Soroswap: factory with the real pair wasm, router on that factory
    let pair_hash = env.deployer().upload_contract_wasm(soroswap_pair::WASM);
    let factory = soroswap_factory::Client::new(&env, &env.register(soroswap_factory::WASM, ()));
    factory.initialize(&admin, &pair_hash);
    let router = soroswap_router::Client::new(&env, &env.register(soroswap_router::WASM, ()));
    router.initialize(&factory.address);

    // three pools at different prices: USDC->EURC->XLM beats USDC->XLM direct
    let lp = Address::generate(&env);
    for (t, amt) in [(&usdc, 100_000 * U), (&xlm, 2_000_000 * U), (&eurc, 100_000 * U)] {
        StellarAssetClient::new(&env, t).mint(&lp, &amt);
    }
    let dl = T0 + 1_000;
    router.add_liquidity(&usdc, &xlm, &(10_000 * U), &(100_000 * U), &0, &0, &lp, &dl);
    router.add_liquidity(&usdc, &eurc, &(10_000 * U), &(9_000 * U), &0, &0, &lp, &dl);
    router.add_liquidity(&eurc, &xlm, &(9_000 * U), &(110_000 * U), &0, &0, &lp, &dl);

    let reg = RegClient::new(&env, &env.register(Registry, (admin.clone(),)));
    let it = IntentsClient::new(
        &env,
        &env.register(Intents, (admin.clone(), reg.address.clone(), router.address.clone())),
    );
    reg.set_reporter(&it.address, &true);
    let hana = Address::generate(&env);
    let dul = Address::generate(&env);
    let n = |s: &str| String::from_str(&env, s);
    reg.register(&hana, &1, &n("Hana"), &n(""), &n(""), &0, &true);
    reg.register(&dul, &1, &n("Dul"), &n(""), &n(""), &0, &true);
    let user = Address::generate(&env);
    StellarAssetClient::new(&env, &usdc).mint(&user, &(1_000 * U));
    W { reg, router, factory, it, usdc, xlm, eurc, user, hana, dul, env }
}

impl W {
    fn bal(&self, t: &Address, a: &Address) -> i128 {
        TokenClient::new(&self.env, t).balance(a)
    }
    fn pair(&self, a: &Address, b: &Address) -> Address {
        self.factory.get_pair(a, b)
    }
    fn path(&self, p: &[&Address]) -> Vec<Address> {
        let mut v = Vec::new(&self.env);
        for a in p {
            v.push_back((*a).clone());
        }
        v
    }
    fn quote(&self, amount: i128, p: &[&Address]) -> i128 {
        self.router.router_get_amounts_out(&amount, &self.path(p)).last().unwrap()
    }
    /// Expected output of one hop through a real pair at its current reserves.
    fn hop_out(&self, pair: &Address, from: &Address, amount: i128) -> i128 {
        let p = soroswap_pair::Client::new(&self.env, pair);
        let (r0, r1) = p.get_reserves();
        if &p.token_0() == from { amount_out(amount, r0, r1) } else { amount_out(amount, r1, r0) }
    }
    fn post(&self, amount: i128, signed_min: i128, bps: u32) -> u64 {
        self.it.post_swap(
            &self.user,
            &self.usdc,
            &self.xlm,
            &amount,
            &signed_min,
            &BytesN::from_array(&self.env, &[5; 32]),
            &self.path(&[&self.usdc, &self.xlm]),
            &bps,
            &10,
            &10,
        )
    }
    fn at(&self, ledger: u32) {
        self.env.ledger().set_sequence_number(ledger);
    }
    fn leg(&self, amount: i128, pairs: &[&Address]) -> Leg {
        Leg { amount_in: amount, pairs: self.path(pairs) }
    }
    fn last_event(&self) -> soroban_sdk::xdr::ContractEvent {
        self.env.events().all().filter_by_contract(&self.it.address).events().last().unwrap().clone()
    }
}

#[test]
fn amount_out_never_trips_the_pair_k_check() {
    // the library formula, lowered by 1 when Soroswap's ceil fee would break K
    for (a, r_in, r_out) in [(1_001i128, 1_000_000i128, 1_000_000i128), (1_000, 5_000, 7_000), (333, 10_000, 10_000), (10_000 * U, 10_000 * U, 100_000 * U)] {
        let out = amount_out(a, r_in, r_out);
        let fee = (a * 3 + 999) / 1000;
        assert!((r_in + a - fee) * (r_out - out) >= r_in * r_out, "a={} out={}", a, out);
        assert!((r_in + a - fee) * (r_out - out - 1) < r_in * r_out || out == 0);
    }
    assert_eq!(amount_out(0, 1, 1), 0);
}

#[test]
fn direct_route_with_zero_surplus() {
    let w = w();
    let amount = 100 * U; // a multiple of 1000 units: Soroswap's ceil fee is exact
    let quote = w.quote(amount, &[&w.usdc, &w.xlm]);
    let id = w.post(amount, quote - 50 * U, 2_000);
    assert_eq!(w.bal(&w.usdc, &w.user), 900 * U);
    w.at(L0 + 5);
    w.it.bid(&w.hana, &id, &quote);
    w.at(L0 + 11);
    let ab = w.pair(&w.usdc, &w.xlm);
    let r = w.it.settle(&w.hana, &id, &vec![&w.env, w.leg(amount, &[&ab])]);
    assert_eq!(r.quote, quote);
    assert_eq!(r.reference, quote);
    assert_eq!(r.delivered, quote);
    assert_eq!((r.user_out, r.solver_out), (quote, 0));
    assert_eq!(w.bal(&w.xlm, &w.user), quote);
    assert_eq!(w.bal(&w.xlm, &w.hana), 0);
    assert_eq!(w.bal(&w.xlm, &w.it.address), 0);
    assert_eq!(w.bal(&w.usdc, &w.it.address), 0);
    let i = w.it.intent(&id);
    assert_eq!(i.status, Status::Settled);
    assert_eq!(i.receipt(), Some(r.clone()));
    assert_eq!(w.it.receipt(&id), Some(r));
    assert_eq!(w.reg.rep(&w.hana), pumasi_common::Rep { wins: 1, ..Default::default() });
}

#[test]
fn split_route_beats_the_router_quote_and_splits_the_surplus() {
    let w = w();
    let amount = 1_000 * U;
    let quote = w.quote(amount, &[&w.usdc, &w.xlm]);
    let signed_min = 9_000 * U; // the Horizon floor in this test sits under the quote
    let id = w.post(amount, signed_min, 3_000);
    w.at(L0 + 1);
    w.it.bid(&w.dul, &id, &(quote + 100 * U));
    w.it.bid(&w.hana, &id, &(quote + 200 * U));
    w.it.bid(&w.dul, &id, &(quote + 300 * U));
    let bids = w.it.bids(&id);
    assert_eq!(bids.len(), 3);
    assert_eq!(bids.get(2).unwrap(), Bid { solver: w.dul.clone(), promised_out: quote + 300 * U, ledger: L0 + 1 });

    // Dul's legs: 400 USDC direct, 600 USDC via EURC
    let ab = w.pair(&w.usdc, &w.xlm);
    let ac = w.pair(&w.usdc, &w.eurc);
    let cb = w.pair(&w.eurc, &w.xlm);
    let direct = w.hop_out(&ab, &w.usdc, 400 * U);
    let mid = w.hop_out(&ac, &w.usdc, 600 * U);
    let via = w.hop_out(&cb, &w.eurc, mid);
    let expected = direct + via;
    // the exact numbers for these reserves
    assert_eq!(quote, 90_661_089_388);
    assert_eq!((direct, mid, via), (38_350_578_912, 5_079_919_231, 58_603_757_475));
    assert_eq!(expected, 96_954_336_387);

    w.at(L0 + 11);
    let r = w.it.settle(&w.dul, &id, &vec![&w.env, w.leg(400 * U, &[&ab]), w.leg(600 * U, &[&ac, &cb])]);
    let surplus = expected - quote;
    let solver_out = surplus * 3_000 / 10_000;
    assert_eq!(
        r,
        Receipt {
            id,
            quote,
            signed_min,
            reference: quote,
            delivered: expected,
            user_out: expected - solver_out,
            solver_out,
            ledger: L0 + 11,
        }
    );
    assert_eq!((surplus, solver_out), (6_293_246_999, 1_887_974_099));
    assert_eq!(
        w.last_event(),
        SwapSettled {
            id,
            user: w.user.clone(),
            solver: w.dul.clone(),
            token_in: w.usdc.clone(),
            token_out: w.xlm.clone(),
            amount_in: amount,
            quote,
            signed_min,
            reference: quote,
            promised_out: quote + 300 * U,
            delivered: expected,
            surplus,
            user_out: expected - solver_out,
            solver_out,
            solver_bps: 3_000,
            legs: 2,
            hops: 3,
            ledger: L0 + 11,
        }
        .to_xdr(&w.env, &w.it.address)
    );
    assert_eq!(w.bal(&w.xlm, &w.user), expected - solver_out);
    assert_eq!(w.bal(&w.xlm, &w.dul), solver_out);
    assert_eq!(w.bal(&w.xlm, &w.it.address), 0);
    assert_eq!(w.bal(&w.eurc, &w.it.address), 0);
    let rep = w.reg.rep(&w.dul);
    assert_eq!((rep.wins, rep.surplus_paid), (1, surplus - solver_out));
}

#[test]
fn two_legs_through_the_same_pair_see_the_moved_reserves() {
    let w = w();
    let amount = 200 * U;
    let quote = w.quote(amount, &[&w.usdc, &w.xlm]);
    let id = w.post(amount, U, 0);
    w.it.bid(&w.hana, &id, &(quote - 10 * U));
    w.at(L0 + 11);
    let ab = w.pair(&w.usdc, &w.xlm);
    // each leg is priced on the reserves the previous leg left behind, so the
    // pair's K check never trips; the split cannot beat the one-shot quote, so
    // the reference refuses it
    assert_eq!(
        w.it.try_settle(&w.hana, &id, &vec![&w.env, w.leg(100 * U, &[&ab]), w.leg(100 * U, &[&ab])]),
        Err(Ok(Error::BelowReference))
    );
    // one leg through the same pool clears it exactly
    let r = w.it.settle(&w.hana, &id, &vec![&w.env, w.leg(amount, &[&ab])]);
    assert_eq!(r.delivered, quote);
}

#[test]
fn signed_min_binds_the_reference() {
    let w = w();
    let amount = 100 * U;
    let quote = w.quote(amount, &[&w.usdc, &w.xlm]);
    let signed_min = quote + 5 * U; // Horizon's floor beats the Soroswap quote
    let id = w.post(amount, signed_min, 1_000);
    w.it.bid(&w.hana, &id, &signed_min);
    w.at(L0 + 11);
    let ab = w.pair(&w.usdc, &w.xlm);
    let reserves = soroswap_pair::Client::new(&w.env, &ab).get_reserves();
    assert_eq!(
        w.it.try_settle(&w.hana, &id, &vec![&w.env, w.leg(amount, &[&ab])]),
        Err(Ok(Error::BelowReference))
    );
    // the whole tx reverted: escrow and pool untouched
    assert_eq!(w.bal(&w.usdc, &w.it.address), amount);
    assert_eq!(soroswap_pair::Client::new(&w.env, &ab).get_reserves(), reserves);
    // a route that clears the signed floor settles against it
    let ac = w.pair(&w.usdc, &w.eurc);
    let cb = w.pair(&w.eurc, &w.xlm);
    let r = w.it.settle(&w.hana, &id, &vec![&w.env, w.leg(amount, &[&ac, &cb])]);
    assert_eq!((r.quote, r.reference), (quote, signed_min));
    assert_eq!(r.solver_out, (r.delivered - signed_min) * 1_000 / 10_000);
}

#[test]
fn delivering_less_than_the_bid_is_refused() {
    let w = w();
    let amount = 100 * U;
    let quote = w.quote(amount, &[&w.usdc, &w.xlm]);
    let id = w.post(amount, U, 1_000);
    w.it.bid(&w.hana, &id, &(quote + 20 * U)); // promises more than the direct pool gives
    w.at(L0 + 11);
    let ab = w.pair(&w.usdc, &w.xlm);
    assert_eq!(
        w.it.try_settle(&w.hana, &id, &vec![&w.env, w.leg(amount, &[&ab])]),
        Err(Ok(Error::BelowBid))
    );
}

#[test]
fn a_fake_pair_hop_only_makes_settle_revert() {
    let w = w();
    let amount = 100 * U;
    let quote = w.quote(amount, &[&w.usdc, &w.xlm]);
    // another user's EURC sits in the contract in a second intent
    let other = Address::generate(&w.env);
    StellarAssetClient::new(&w.env, &w.eurc).mint(&other, &(500 * U));
    w.it.post_swap(&other, &w.eurc, &w.xlm, &(500 * U), &U, &BytesN::from_array(&w.env, &[1; 32]), &w.path(&[&w.eurc, &w.xlm]), &0, &10, &10);

    let id = w.post(amount, U, 1_000);
    w.it.bid(&w.hana, &id, &quote);
    w.at(L0 + 11);
    let fake_ab = w.env.register(FakePair, (w.usdc.clone(), w.xlm.clone()));
    let fake_ac = w.env.register(FakePair, (w.usdc.clone(), w.eurc.clone()));
    let cb = w.pair(&w.eurc, &w.xlm);
    // a fake final hop delivers nothing
    assert_eq!(
        w.it.try_settle(&w.hana, &id, &vec![&w.env, w.leg(amount, &[&fake_ab])]),
        Err(Ok(Error::BelowReference))
    );
    // a fake first hop that "returns" EURC cannot spend the other user's EURC escrow
    assert_eq!(
        w.it.try_settle(&w.hana, &id, &vec![&w.env, w.leg(amount, &[&fake_ac, &cb])]),
        Err(Ok(Error::BelowReference))
    );
    assert_eq!(w.bal(&w.eurc, &w.it.address), 500 * U);
    assert_eq!(w.bal(&w.usdc, &w.it.address), amount);
}

#[test]
fn malformed_routes_are_refused() {
    let w = w();
    let amount = 100 * U;
    let id = w.post(amount, U, 1_000);
    w.it.bid(&w.hana, &id, &U);
    w.at(L0 + 11);
    let ab = w.pair(&w.usdc, &w.xlm);
    let ac = w.pair(&w.usdc, &w.eurc);
    let cb = w.pair(&w.eurc, &w.xlm);
    let e = &w.env;
    // a hop whose pair does not hold the current token
    assert_eq!(w.it.try_settle(&w.hana, &id, &vec![e, w.leg(amount, &[&cb])]), Err(Ok(Error::BadRoute)));
    // a leg that ends on EURC
    assert_eq!(w.it.try_settle(&w.hana, &id, &vec![e, w.leg(amount, &[&ac])]), Err(Ok(Error::BadRoute)));
    // legs that do not add up, or an empty leg
    assert_eq!(w.it.try_settle(&w.hana, &id, &vec![e, w.leg(amount - 1, &[&ab])]), Err(Ok(Error::LegsMismatch)));
    assert_eq!(w.it.try_settle(&w.hana, &id, &vec![e, w.leg(amount, &[])]), Err(Ok(Error::LegsMismatch)));
    assert_eq!(w.it.try_settle(&w.hana, &id, &Vec::new(e)), Err(Ok(Error::BadRoute)));
    assert_eq!(w.it.try_settle(&w.hana, &id, &vec![e, w.leg(amount, &[&ab, &ab, &ab, &ab])]), Err(Ok(Error::BadRoute)));
    let five = vec![e, w.leg(20 * U, &[&ab]), w.leg(20 * U, &[&ab]), w.leg(20 * U, &[&ab]), w.leg(20 * U, &[&ab]), w.leg(20 * U, &[&ab])];
    assert_eq!(w.it.try_settle(&w.hana, &id, &five), Err(Ok(Error::BadRoute)));
}

#[test]
fn only_the_winner_settles_and_only_inside_the_fill_window() {
    let w = w();
    let amount = 100 * U;
    let quote = w.quote(amount, &[&w.usdc, &w.xlm]);
    let id = w.post(amount, U, 1_000);
    let ab = w.pair(&w.usdc, &w.xlm);
    let legs = vec![&w.env, w.leg(amount, &[&ab])];
    assert_eq!(w.it.try_settle(&w.hana, &id, &legs), Err(Ok(Error::NotWinner))); // no bids yet
    w.it.bid(&w.dul, &id, &(quote - 2 * U));
    w.it.bid(&w.hana, &id, &(quote - U));
    assert_eq!(w.it.try_settle(&w.dul, &id, &legs), Err(Ok(Error::NotWinner)));
    w.at(L0 + 10); // last bid ledger
    assert_eq!(w.it.try_settle(&w.hana, &id, &legs), Err(Ok(Error::TooEarly)));
    w.at(L0 + 21); // one past the fill window
    assert_eq!(w.it.try_settle(&w.hana, &id, &legs), Err(Ok(Error::FillWindowClosed)));
    w.at(L0 + 20); // last fill ledger
    w.it.settle(&w.hana, &id, &legs);
    assert_eq!(w.it.try_settle(&w.hana, &id, &legs), Err(Ok(Error::NotOpen)));
    assert_eq!(w.it.try_expire(&id), Err(Ok(Error::NotOpen)));
}

#[test]
fn expire_refunds_the_user_and_records_the_winners_default() {
    let w = w();
    let amount = 100 * U;
    let id = w.post(amount, U, 1_000);
    w.it.bid(&w.dul, &id, &(2 * U));
    w.at(L0 + 20);
    assert_eq!(w.it.try_expire(&id), Err(Ok(Error::TooEarly)));
    w.at(L0 + 21);
    w.it.expire(&id);
    assert_eq!(
        w.last_event(),
        SwapExpired { id, user: w.user.clone(), refunded: amount, defaulted: Some(w.dul.clone()) }.to_xdr(&w.env, &w.it.address)
    );
    assert_eq!(w.bal(&w.usdc, &w.user), 1_000 * U);
    assert_eq!(w.it.intent(&id).status, Status::Expired);
    assert_eq!(w.reg.rep(&w.dul).defaults, 1);
    assert_eq!(w.reg.rep(&w.hana).defaults, 0);
    // with no bids at all nobody is blamed
    let id2 = w.post(amount, U, 1_000);
    w.at(L0 + 50);
    w.it.expire(&id2);
    assert_eq!(w.reg.rep(&w.dul).defaults, 1);
}

#[test]
fn bid_refusals() {
    let w = w();
    let id = w.post(100 * U, 5 * U, 1_000);
    let nobody = Address::generate(&w.env);
    assert_eq!(w.it.try_bid(&nobody, &id, &(10 * U)), Err(Ok(Error::NotSolver)));
    assert_eq!(w.it.try_bid(&w.hana, &id, &(5 * U - 1)), Err(Ok(Error::BelowSignedMin)));
    w.it.bid(&w.hana, &id, &(10 * U));
    assert_eq!(w.it.try_bid(&w.dul, &id, &(10 * U)), Err(Ok(Error::BidTooLow)));
    assert_eq!(w.it.try_bid(&w.hana, &9, &(10 * U)), Err(Ok(Error::NotFound)));
    for k in 1..MAX_BIDS {
        w.it.bid(&w.dul, &id, &(10 * U + k as i128));
    }
    assert_eq!(w.it.try_bid(&w.hana, &id, &(20 * U)), Err(Ok(Error::TooManyBids)));
    let id2 = w.post(100 * U, 5 * U, 1_000);
    w.at(L0 + 11);
    assert_eq!(w.it.try_bid(&w.hana, &id2, &(10 * U)), Err(Ok(Error::BidWindowClosed)));
    assert_eq!(w.it.intent(&id).bid_count, MAX_BIDS);
}

#[test]
fn post_and_cancel_refusals() {
    let w = w();
    let e = &w.env;
    let h = BytesN::from_array(e, &[5; 32]);
    let p = |amount: i128, min: i128, path: Vec<Address>, out: &Address, bps: u32, bl: u32, fl: u32| {
        w.it.try_post_swap(&w.user, &w.usdc, out, &amount, &min, &h, &path, &bps, &bl, &fl)
    };
    let good = w.path(&[&w.usdc, &w.xlm]);
    assert_eq!(p(0, U, good.clone(), &w.xlm, 0, 1, 1), Err(Ok(Error::BadAmount)));
    assert_eq!(p(U, 0, good.clone(), &w.xlm, 0, 1, 1), Err(Ok(Error::BadAmount)));
    assert_eq!(p(U, U, w.path(&[&w.usdc]), &w.xlm, 0, 1, 1), Err(Ok(Error::BadPath)));
    assert_eq!(p(U, U, w.path(&[&w.eurc, &w.xlm]), &w.xlm, 0, 1, 1), Err(Ok(Error::BadPath)));
    assert_eq!(p(U, U, w.path(&[&w.usdc, &w.eurc]), &w.xlm, 0, 1, 1), Err(Ok(Error::BadPath)));
    assert_eq!(p(U, U, w.path(&[&w.usdc, &w.usdc]), &w.usdc, 0, 1, 1), Err(Ok(Error::BadPath)));
    assert_eq!(p(U, U, w.path(&[&w.usdc, &w.eurc, &w.usdc, &w.eurc, &w.xlm]), &w.xlm, 0, 1, 1), Err(Ok(Error::BadPath)));
    assert_eq!(p(U, U, good.clone(), &w.xlm, 5_001, 1, 1), Err(Ok(Error::BadBps)));
    assert_eq!(p(U, U, good.clone(), &w.xlm, 0, 0, 1), Err(Ok(Error::BadWindow)));
    assert_eq!(p(U, U, good.clone(), &w.xlm, 0, 1, 0), Err(Ok(Error::BadWindow)));
    assert_eq!(p(U, U, good.clone(), &w.xlm, 0, MAX_WINDOW + 1, 1), Err(Ok(Error::BadWindow)));
    assert_eq!(w.it.count(), 0);

    let id = w.post(100 * U, U, 0);
    assert_eq!(w.it.try_cancel(&w.hana, &id), Err(Ok(Error::NotUser)));
    w.it.cancel(&w.user, &id);
    assert_eq!(w.bal(&w.usdc, &w.user), 1_000 * U);
    assert_eq!(w.it.try_cancel(&w.user, &id), Err(Ok(Error::NotOpen)));
    let id2 = w.post(100 * U, U, 0);
    w.it.bid(&w.hana, &id2, &U);
    assert_eq!(w.it.try_cancel(&w.user, &id2), Err(Ok(Error::HasBids)));
    assert_eq!(w.it.try_intent(&7), Err(Ok(Error::NotFound)));
    assert_eq!(w.it.count(), 2);
}

#[test]
fn settle_needs_only_the_solvers_signature() {
    let w = w();
    let amount = 100 * U;
    let quote = w.quote(amount, &[&w.usdc, &w.xlm]);
    let id = w.post(amount, U, 1_000);
    w.it.bid(&w.hana, &id, &quote);
    w.at(L0 + 11);
    let ab = w.pair(&w.usdc, &w.xlm);
    let legs = vec![&w.env, w.leg(amount, &[&ab])];
    w.env.set_auths(&[]);
    // unsigned: refused
    assert!(w.it.try_settle(&w.hana, &id, &legs).is_err());
    // Dul's signature does not settle for Hana
    w.env.mock_auths(&[MockAuth {
        address: &w.dul,
        invoke: &MockAuthInvoke { contract: &w.it.address, fn_name: "settle", args: (&w.hana, id, legs.clone()).into_val(&w.env), sub_invokes: &[] },
    }]);
    assert!(w.it.try_settle(&w.hana, &id, &legs).is_err());
    // Hana's signature on settle alone is enough: the contract moves its own escrow into the pair
    w.env.mock_auths(&[MockAuth {
        address: &w.hana,
        invoke: &MockAuthInvoke { contract: &w.it.address, fn_name: "settle", args: (&w.hana, id, legs.clone()).into_val(&w.env), sub_invokes: &[] },
    }]);
    let r = w.it.settle(&w.hana, &id, &legs);
    let auths = w.env.auths();
    assert_eq!(auths.len(), 1);
    assert_eq!(auths[0].0, w.hana);
    assert!(matches!(&auths[0].1.function, AuthorizedFunction::Contract((c, f, _)) if *c == w.it.address && *f == Symbol::new(&w.env, "settle")));
    assert!(auths[0].1.sub_invocations.is_empty());
    assert_eq!(r.delivered, quote);
}

#[test]
fn post_swap_needs_the_users_signature_for_the_escrow() {
    let w = w();
    let e = &w.env;
    let h = BytesN::from_array(e, &[5; 32]);
    let path = w.path(&[&w.usdc, &w.xlm]);
    e.set_auths(&[]);
    assert!(w.it.try_post_swap(&w.user, &w.usdc, &w.xlm, &U, &U, &h, &path, &0, &1, &1).is_err());
    e.mock_auths(&[MockAuth {
        address: &w.user,
        invoke: &MockAuthInvoke {
            contract: &w.it.address,
            fn_name: "post_swap",
            args: (&w.user, &w.usdc, &w.xlm, U, U, h.clone(), path.clone(), 0u32, 1u32, 1u32).into_val(e),
            sub_invokes: &[MockAuthInvoke { contract: &w.usdc, fn_name: "transfer", args: (&w.user, &w.it.address, U).into_val(e), sub_invokes: &[] }],
        },
    }]);
    w.it.post_swap(&w.user, &w.usdc, &w.xlm, &U, &U, &h, &path, &0, &1, &1);
    assert_eq!(w.bal(&w.usdc, &w.it.address), U);
}

#[test]
fn intents_keep_a_long_ttl() {
    let w = w();
    let id = w.post(U, U, 0);
    let ttl = w.env.as_contract(&w.it.address, || {
        use soroban_sdk::testutils::storage::Persistent as _;
        w.env.storage().persistent().get_ttl(&Key::Intent(id))
    });
    assert!(ttl >= pumasi_common::BUMP_TO - 1, "ttl {}", ttl);
}
