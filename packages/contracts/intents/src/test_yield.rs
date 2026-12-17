//! Yield intent tests against Blend's real v2 wasm (pool, pool factory,
//! backstop, emitter, comet and Blend's own testnet `oraclemock`, all in
//! vendor/blend and hash-checked) inside the Soroban test host.
//!
//! Two Blend pools list USDC: the benchmark pool is lightly borrowed (low
//! utilisation, low supply rate); the solver's pool is heavily borrowed. The
//! yield intent pays the solver only from what the solver's pool earned
//! above the benchmark pool's own b_rate growth over the same period.
extern crate std;
use super::*;
use pumasi_registry::{Registry, RegistryClient as RegClient};
use soroban_sdk::{
    testutils::{Address as _, Events as _, Ledger, MockAuth, MockAuthInvoke},
    token::{StellarAssetClient, TokenClient},
    vec, Event, String,
};

mod comet {
    soroban_sdk::contractimport!(file = "../vendor/blend/comet.wasm");
}
mod emitter {
    soroban_sdk::contractimport!(file = "../vendor/blend/emitter.wasm");
}
mod factory {
    soroban_sdk::contractimport!(file = "../vendor/blend/poolFactoryV2.wasm");
}
mod backstop {
    soroban_sdk::contractimport!(file = "../vendor/blend/backstopV2.wasm");
}
mod oracle {
    soroban_sdk::contractimport!(file = "../vendor/blend/oraclemock.wasm");
}

const U: i128 = 10_000_000;
const T0: u64 = 1_800_000_000;
const DAY: u64 = 86_400;

struct W {
    env: Env,
    reg: RegClient<'static>,
    it: IntentsClient<'static>,
    usdc: Address,
    bench: blend::Client<'static>,
    hot: blend::Client<'static>,
    user: Address,
    solver: Address,
    oracle: Address,
}

fn reserve_cfg(index: u32, cf: u32, lf: u32) -> blend::ReserveConfig {
    blend::ReserveConfig {
        index,
        decimals: 7,
        c_factor: cf,
        l_factor: lf,
        util: 6_000_000,
        max_util: 9_500_000,
        r_base: 5_000,
        r_one: 300_000,
        r_two: 2_000_000,
        r_three: 10_000_000,
        reactivity: 50,
        supply_cap: i128::MAX,
        enabled: true,
    }
}

fn mint(env: &Env, token: &Address, to: &Address, amount: i128) {
    StellarAssetClient::new(env, token).mint(to, &amount);
}

fn w() -> W {
    let env = Env::default();
    env.mock_all_auths_allowing_non_root_auth();
    env.cost_estimate().budget().reset_unlimited();
    env.ledger().set_timestamp(T0);
    env.ledger().set_sequence_number(1_000);
    env.ledger().set_min_persistent_entry_ttl(2_000_000);
    env.ledger().set_min_temp_entry_ttl(2_000_000);
    env.ledger().set_max_entry_ttl(3_000_000);

    let admin = Address::generate(&env);
    let sac = |e: &Env| e.register_stellar_asset_contract_v2(admin.clone()).address();
    let blnd = sac(&env);
    let busd = sac(&env);
    let usdc = sac(&env);
    let xlm = sac(&env);

    // backstop LP (comet 80/20 BLND:USDC), enough for two pools
    mint(&env, &blnd, &admin, 10_000_000 * U);
    mint(&env, &busd, &admin, 250_000 * U);
    let comet_id = env.register(comet::WASM, ());
    let comet = comet::Client::new(&env, &comet_id);
    comet.init(
        &admin,
        &vec![&env, blnd.clone(), busd.clone()],
        &vec![&env, 8_000_000i128, 2_000_000i128],
        &vec![&env, 1_000_000 * U, 25_000 * U],
        &30_000,
    );

    let backstop_id = Address::generate(&env);
    let emitter_id = env.register(emitter::WASM, ());
    emitter::Client::new(&env, &emitter_id).initialize(&blnd, &backstop_id, &comet_id);
    let pool_hash = env.deployer().upload_contract_wasm(blend::WASM);
    let factory_id = env.register(
        factory::WASM,
        (factory::PoolInitMeta { backstop: backstop_id.clone(), blnd_id: blnd.clone(), pool_hash },),
    );
    env.register_at(
        &backstop_id,
        backstop::WASM,
        (comet_id.clone(), emitter_id.clone(), blnd.clone(), busd.clone(), factory_id.clone(), Vec::<(Address, i128)>::new(&env)),
    );

    // Blend's own testnet oracle mock: USDC $1, XLM $0.12
    let oracle_id = env.register(oracle::WASM, ());
    let oc = oracle::Client::new(&env, &oracle_id);
    oc.set_data(
        &admin,
        &oracle::Asset::Other(Symbol::new(&env, "USD")),
        &vec![&env, oracle::Asset::Stellar(usdc.clone()), oracle::Asset::Stellar(xlm.clone())],
        &7,
        &300,
    );
    oc.set_price_stable(&vec![&env, 10_000_000i128, 1_200_000i128]);

    let lp_total = comet.balance(&admin);
    let fac = factory::Client::new(&env, &factory_id);
    let bs = backstop::Client::new(&env, &backstop_id);
    let make_pool = |name: &str, salt: u8| -> blend::Client<'static> {
        let id = fac.deploy(&admin, &String::from_str(&env, name), &BytesN::from_array(&env, &[salt; 32]), &oracle_id, &1_000_000, &6, &0);
        let p = blend::Client::new(&env, &id);
        p.queue_set_reserve(&usdc, &reserve_cfg(0, 9_500_000, 10_000_000));
        p.set_reserve(&usdc);
        p.queue_set_reserve(&xlm, &reserve_cfg(1, 8_000_000, 8_500_000));
        p.set_reserve(&xlm);
        bs.deposit(&admin, &id, &(lp_total / 2));
        p.set_status(&0);
        p
    };
    let bench = make_pool("Bench", 1);
    let hot = make_pool("Hot", 2);

    // lenders and borrowers: bench ~10% utilised, hot ~80%
    let fill = |p: &blend::Client, borrow: i128| {
        let lender = Address::generate(&env);
        mint(&env, &usdc, &lender, 100_000 * U);
        p.submit(&lender, &lender, &lender, &vec![&env, blend::Request { address: usdc.clone(), amount: 100_000 * U, request_type: 0 }]);
        let borrower = Address::generate(&env);
        mint(&env, &xlm, &borrower, 2_000_000 * U);
        p.submit(
            &borrower,
            &borrower,
            &borrower,
            &vec![
                &env,
                blend::Request { address: xlm.clone(), amount: 2_000_000 * U, request_type: 2 },
                blend::Request { address: usdc.clone(), amount: borrow, request_type: 4 },
            ],
        );
    };
    fill(&bench, 10_000 * U);
    fill(&hot, 80_000 * U);

    let reg = RegClient::new(&env, &env.register(Registry, (admin.clone(),)));
    let router = Address::generate(&env); // the yield intent never calls the router
    let it = IntentsClient::new(&env, &env.register(Intents, (admin.clone(), reg.address.clone(), router)));
    reg.set_reporter(&it.address, &true);
    assert_eq!(
        it.try_post_yield(&Address::generate(&env), &usdc, &U, &bench.address, &0, &0),
        Err(Ok(Error::NoBlendFactory))
    );
    it.set_blend_factory(&factory_id);
    assert_eq!(it.blend_factory(), Some(factory_id.clone()));
    let solver = Address::generate(&env);
    reg.register(&solver, &1, &String::from_str(&env, "Hana"), &String::from_str(&env, ""), &String::from_str(&env, ""), &0, &true);
    let user = Address::generate(&env);
    mint(&env, &usdc, &user, 10_000 * U);
    W { reg, it, usdc, bench, hot, user, solver, oracle: oracle_id, env }
}

impl W {
    fn bal(&self, a: &Address) -> i128 {
        TokenClient::new(&self.env, &self.usdc).balance(a)
    }
    fn later(&self, secs: u64) {
        self.env.ledger().with_mut(|l| {
            l.timestamp += secs;
            l.sequence_number += (secs / 5) as u32;
        });
    }
    fn rate(&self, p: &blend::Client) -> i128 {
        p.get_reserve(&self.usdc).data.b_rate
    }
}

#[test]
fn the_solver_is_paid_only_from_yield_above_the_benchmark_pools_b_rate() {
    let w = w();
    let amount = 1_000 * U;
    let id = w.it.post_yield(&w.user, &w.usdc, &amount, &w.bench.address, &2_000, &(7 * DAY));
    assert_eq!(w.bal(&w.user), 9_000 * U);
    let bench0 = w.rate(&w.bench);
    let hot0 = w.rate(&w.hot);
    w.it.take_yield(&w.solver, &id, &w.hot.address);
    let y = w.it.yield_intent(&id);
    assert_eq!(y.status, YieldStatus::Active);
    assert_eq!(y.bench_rate_start, bench0);
    // the position is this intent's bTokens in the hot pool
    assert_eq!(w.hot.get_positions(&w.it.address).supply.get(0).unwrap(), y.b_tokens);
    assert!((y.b_tokens * hot0 / SCALAR_12 - amount).abs() <= 1, "b_tokens {}", y.b_tokens);
    assert_eq!(w.bal(&w.it.address), 0);

    assert_eq!(w.it.try_close_yield(&w.user, &id), Err(Ok(Error::TooEarly)));
    w.later(30 * DAY);
    // b_rate is read with interest accrued to now, with nobody touching either pool
    let bench1 = w.rate(&w.bench);
    let hot1 = w.rate(&w.hot);
    assert!(bench1 > bench0 && hot1 > hot0);
    assert!(hot1 * bench0 > bench1 * hot0, "the hot pool grew faster");

    w.it.close_yield(&w.user, &id);
    let ev = w.env.events().all().filter_by_contract(&w.it.address).events().last().unwrap().clone();
    let y = w.it.yield_intent(&id);
    let benchmark = amount * bench1 / bench0;
    let surplus = y.got - benchmark;
    let solver_out = surplus * 2_000 / 10_000;
    assert_eq!((y.bench_rate_end, y.benchmark), (bench1, benchmark));
    assert_eq!((y.surplus, y.solver_out, y.user_out), (surplus, solver_out, y.got - solver_out));
    assert!(surplus > 0);
    // got is the position at the hot pool's rate (floor), less at most one unit of rounding
    assert!((y.got - y.b_tokens * hot1 / SCALAR_12).abs() <= 1, "got {}", y.got);
    assert_eq!(w.bal(&w.user), 9_000 * U + y.user_out);
    assert_eq!(w.bal(&w.solver), solver_out);
    assert_eq!(w.bal(&w.it.address), 0);
    assert_eq!(
        ev,
        YieldClosed {
            id,
            user: w.user.clone(),
            solver: w.solver.clone(),
            pool: w.hot.address.clone(),
            bench_pool: w.bench.address.clone(),
            principal: amount,
            got: y.got,
            bench_rate_start: bench0,
            bench_rate_end: bench1,
            benchmark,
            surplus,
            user_out: y.user_out,
            solver_out,
            secs: 30 * DAY,
        }
        .to_xdr(&w.env, &w.it.address)
    );
    let rep = w.reg.rep(&w.solver);
    assert_eq!((rep.wins, rep.surplus_paid), (1, surplus - solver_out));
    std::println!(
        "yield: principal {} got {} benchmark {} surplus {} solver {} user {} (bench b_rate {} -> {}, hot b_rate {} -> {})",
        amount, y.got, benchmark, surplus, solver_out, y.user_out, bench0, bench1, hot0, hot1
    );
}

#[test]
fn picking_the_benchmark_pool_itself_earns_the_solver_nothing() {
    let w = w();
    let amount = 1_000 * U;
    let id = w.it.post_yield(&w.user, &w.usdc, &amount, &w.bench.address, &5_000, &DAY);
    w.it.take_yield(&w.solver, &id, &w.bench.address);
    w.later(30 * DAY);
    w.it.close_yield(&w.solver, &id);
    let y = w.it.yield_intent(&id);
    // same pool, same rate: got equals the benchmark up to rounding, never above it by more than a unit
    assert!(y.got <= y.benchmark + 1, "got {} benchmark {}", y.got, y.benchmark);
    assert_eq!(y.solver_out, 0); // a one-unit rounding surplus at 50% rounds down to 0
    assert_eq!(w.bal(&w.user) + w.bal(&w.solver), 9_000 * U + y.got);
    assert!(y.got > amount);
}

#[test]
fn yield_refusals() {
    let w = w();
    assert_eq!(w.it.try_post_yield(&w.user, &w.usdc, &0, &w.bench.address, &0, &0), Err(Ok(Error::BadAmount)));
    assert_eq!(w.it.try_post_yield(&w.user, &w.usdc, &U, &w.bench.address, &5_001, &0), Err(Ok(Error::BadBps)));
    let id = w.it.post_yield(&w.user, &w.usdc, &(10 * U), &w.bench.address, &1_000, &DAY);
    let stranger = Address::generate(&w.env);
    assert_eq!(w.it.try_take_yield(&stranger, &id, &w.hot.address), Err(Ok(Error::NotSolver)));
    assert_eq!(w.it.try_close_yield(&w.user, &id), Err(Ok(Error::BadState)));
    assert_eq!(w.it.try_cancel_yield(&stranger, &id), Err(Ok(Error::NotUser)));
    w.it.take_yield(&w.solver, &id, &w.hot.address);
    assert_eq!(w.it.try_take_yield(&w.solver, &id, &w.hot.address), Err(Ok(Error::BadState)));
    assert_eq!(w.it.try_cancel_yield(&w.user, &id), Err(Ok(Error::BadState)));
    w.later(DAY);
    assert_eq!(w.it.try_close_yield(&stranger, &id), Err(Ok(Error::NotParty)));
    w.it.close_yield(&w.solver, &id);
    assert_eq!(w.it.try_close_yield(&w.user, &id), Err(Ok(Error::BadState)));
    assert_eq!(w.it.try_yield_intent(&9), Err(Ok(Error::NotFound)));

    // a pool the Blend factory did not deploy is refused, even one running Blend's own wasm
    let g = || Address::generate(&w.env);
    let rogue = w.env.register(
        blend::WASM,
        (g(), String::from_str(&w.env, "Rogue"), w.oracle.clone(), 1_000_000u32, 6u32, 0i128, g(), g()),
    );
    assert_eq!(w.it.try_post_yield(&w.user, &w.usdc, &U, &rogue, &0, &0), Err(Ok(Error::NotBlendPool)));
    let id3 = w.it.post_yield(&w.user, &w.usdc, &U, &w.bench.address, &0, &0);
    assert_eq!(w.it.try_take_yield(&w.solver, &id3, &rogue), Err(Ok(Error::NotBlendPool)));
    assert_eq!(w.it.try_take_yield(&w.solver, &id3, &w.usdc), Err(Ok(Error::NotBlendPool)));

    // an untaken intent can be cancelled
    let id2 = w.it.post_yield(&w.user, &w.usdc, &(10 * U), &w.bench.address, &1_000, &DAY);
    let before = w.bal(&w.user);
    w.it.cancel_yield(&w.user, &id2);
    assert_eq!(w.bal(&w.user), before + 10 * U);
    assert_eq!(w.it.yield_intent(&id2).status, YieldStatus::Cancelled);
    assert_eq!(w.it.yield_count(), 3);
}

#[test]
fn take_yield_needs_only_the_solvers_signature() {
    let w = w();
    let id = w.it.post_yield(&w.user, &w.usdc, &(10 * U), &w.bench.address, &1_000, &DAY);
    w.env.set_auths(&[]);
    assert!(w.it.try_take_yield(&w.solver, &id, &w.hot.address).is_err());
    // the solver signs take_yield alone; the contract authorises its own supply to Blend
    w.env.mock_auths(&[MockAuth {
        address: &w.solver,
        invoke: &MockAuthInvoke {
            contract: &w.it.address,
            fn_name: "take_yield",
            args: (&w.solver, id, &w.hot.address).into_val(&w.env),
            sub_invokes: &[],
        },
    }]);
    w.it.take_yield(&w.solver, &id, &w.hot.address);
    assert_eq!(w.env.auths().len(), 1);
    assert_eq!(w.it.yield_intent(&id).status, YieldStatus::Active);
    // closing needs the user's or the solver's own signature
    w.later(DAY);
    w.env.mock_auths(&[MockAuth {
        address: &w.user,
        invoke: &MockAuthInvoke { contract: &w.it.address, fn_name: "close_yield", args: (&w.user, id).into_val(&w.env), sub_invokes: &[] },
    }]);
    w.it.close_yield(&w.user, &id);
    assert_eq!(w.it.yield_intent(&id).status, YieldStatus::Closed);
}
