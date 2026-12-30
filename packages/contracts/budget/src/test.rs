//! Budget integration tests: the agent opens a real escrow job, a real swap
//! intent and a real market channel THROUGH `spend`, with the real registry,
//! escrow, intents (on Soroswap's real router wasm) and market contracts in
//! the same Env, and a Stellar Asset Contract token.
extern crate std;
use super::*;
use ed25519_dalek::{Signer, SigningKey};
use pumasi_escrow::{Escrow, EscrowClient, MilestoneIn, KIND_BUYER_REVIEW};
use pumasi_intents::{Intents, IntentsClient, Status as IntentStatus};
use pumasi_market::{ChannelStatus, Market, MarketClient};
use pumasi_registry::{Registry, RegistryClient as RegClient};
use soroban_sdk::{
    map,
    testutils::{Address as _, Events as _, Ledger, MockAuth, MockAuthInvoke},
    token::{StellarAssetClient, TokenClient},
    BytesN, Event,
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

const U: i128 = 10_000_000;
const T0: u64 = 1_800_000_000; // 2027-01-15 08:00 UTC
const L0: u32 = 5_000;

struct W {
    env: Env,
    usdc: Address,
    xlm: Address,
    owner: Address,
    agent: Address,
    provider: Address,
    esc: EscrowClient<'static>,
    it: IntentsClient<'static>,
    m: MarketClient<'static>,
    b: BudgetClient<'static>,
    sk: SigningKey,
}

fn caps(env: &Env) -> Caps {
    Caps {
        per_day: 50 * U,
        per_provider_day: 20 * U,
        per_kind: map![
            env,
            (symbol_short!("job"), 30 * U),
            (symbol_short!("swap"), 20 * U),
            (symbol_short!("channel"), 20 * U),
            (symbol_short!("sub"), 10 * U),
            (symbol_short!("task"), 10 * U),
            (symbol_short!("buy"), 10 * U)
        ],
    }
}

fn w() -> W {
    let env = Env::default();
    env.mock_all_auths();
    env.cost_estimate().budget().reset_unlimited();
    env.ledger().set_timestamp(T0);
    env.ledger().set_sequence_number(L0);
    let admin = Address::generate(&env);
    let usdc = env.register_stellar_asset_contract_v2(admin.clone()).address();
    let xlm = env.register_stellar_asset_contract_v2(admin.clone()).address();

    let pair_hash = env.deployer().upload_contract_wasm(soroswap_pair::WASM);
    let factory = soroswap_factory::Client::new(&env, &env.register(soroswap_factory::WASM, ()));
    factory.initialize(&admin, &pair_hash);
    let router = soroswap_router::Client::new(&env, &env.register(soroswap_router::WASM, ()));
    router.initialize(&factory.address);

    let reg = RegClient::new(&env, &env.register(Registry, (admin.clone(),)));
    let esc = EscrowClient::new(&env, &env.register(Escrow, (admin.clone(), reg.address.clone())));
    let it = IntentsClient::new(&env, &env.register(Intents, (admin.clone(), reg.address.clone(), router.address.clone())));
    let m = MarketClient::new(&env, &env.register(Market, (admin.clone(), reg.address.clone())));
    for c in [&esc.address, &it.address, &m.address] {
        reg.set_reporter(c, &true);
    }

    let owner = Address::generate(&env);
    let agent = Address::generate(&env);
    let provider = Address::generate(&env);
    let b = BudgetClient::new(&env, &env.register(Budget, (owner.clone(), agent.clone(), usdc.clone(), caps(&env), None::<Venues>)));
    StellarAssetClient::new(&env, &usdc).mint(&owner, &(1_000 * U));
    b.fund(&owner, &(100 * U));
    W { usdc, xlm, owner, agent, provider, esc, it, m, b, sk: SigningKey::from_bytes(&[3u8; 32]), env }
}

fn err(r: Result<Result<Val, soroban_sdk::ConversionError>, Result<Error, soroban_sdk::InvokeError>>) -> Option<Error> {
    match r {
        Err(Ok(e)) => Some(e),
        _ => None,
    }
}

impl W {
    fn bal(&self, a: &Address) -> i128 {
        TokenClient::new(&self.env, &self.usdc).balance(a)
    }
    fn h(&self, x: u8) -> BytesN<32> {
        BytesN::from_array(&self.env, &[x; 32])
    }
    fn sym(&self, s: &str) -> Symbol {
        Symbol::new(&self.env, s)
    }
    fn job_args(&self, amount: i128) -> Vec<Val> {
        let ms = vec![&self.env, MilestoneIn { amount, kind: KIND_BUYER_REVIEW, check_hash: self.h(9), verifiers: Vec::new(&self.env), threshold: 0, fee: 0 }];
        (self.b.address.clone(), self.provider.clone(), self.usdc.clone(), self.h(1), ms, self.env.ledger().timestamp() + 3_600).into_val(&self.env)
    }
    fn open_job(&self, amount: i128) -> u64 {
        let r = self.b.spend(&self.sym("job"), &self.provider, &amount, &self.esc.address, &self.sym("open_job"), &self.job_args(amount));
        u64::try_from_val(&self.env, &r).unwrap()
    }
    fn swap_args(&self, amount: i128) -> Vec<Val> {
        let e = &self.env;
        vec![
            e,
            self.b.address.into_val(e),
            self.usdc.into_val(e),
            self.xlm.into_val(e),
            amount.into_val(e),
            (amount * 9).into_val(e),
            self.h(5).into_val(e),
            vec![e, self.usdc.clone(), self.xlm.clone()].into_val(e),
            2_000u32.into_val(e),
            10u32.into_val(e),
            10u32.into_val(e),
        ]
    }
    fn channel_args(&self, deposit: i128) -> Vec<Val> {
        let pk = BytesN::from_array(&self.env, &self.sk.verifying_key().to_bytes());
        (self.b.address.clone(), self.provider.clone(), self.usdc.clone(), deposit, pk, Option::<u64>::None, U / 10, 120u64).into_val(&self.env)
    }
    fn open_channel(&self, deposit: i128) -> u64 {
        let r = self.b.spend(&self.sym("channel"), &self.provider, &deposit, &self.m.address, &self.sym("open_channel"), &self.channel_args(deposit));
        u64::try_from_val(&self.env, &r).unwrap()
    }
    fn sign(&self, ch: u64, cumulative: i128, calls: u32) -> BytesN<64> {
        let msg: std::vec::Vec<u8> = self.m.commitment_message(&ch, &cumulative, &calls).iter().collect();
        BytesN::from_array(&self.env, &self.sk.sign(&msg).to_bytes())
    }
}

#[test]
fn the_agent_opens_a_job_a_swap_intent_and_a_channel_through_spend() {
    let w = w();
    // escrow job: the budget is the buyer
    let job = w.open_job(5 * U);
    let j = w.esc.job(&job);
    assert_eq!((j.buyer.clone(), j.total), (w.b.address.clone(), 5 * U));
    assert_eq!(w.bal(&w.esc.address), 5 * U);

    // swap intent: the budget is the user
    let r = w.b.spend(&w.sym("swap"), &w.provider, &(4 * U), &w.it.address, &w.sym("post_swap"), &w.swap_args(4 * U));
    let intent = u64::try_from_val(&w.env, &r).unwrap();
    assert_eq!(w.it.intent(&intent).user, w.b.address);
    assert_eq!(w.bal(&w.it.address), 4 * U);

    // market channel: the budget is the payer, and the channel is tracked
    let ch = w.open_channel(3 * U);
    assert_eq!(
        w.env.events().all().filter_by_contract(&w.b.address).events().last().unwrap().clone(),
        Spent {
            kind: symbol_short!("channel"),
            provider: w.provider.clone(),
            amount: 3 * U,
            target: w.m.address.clone(),
            func: w.sym("open_channel"),
            day: T0 / 86_400,
            spent_today: 12 * U,
            provider_today: 12 * U,
            kind_today: 3 * U,
            balance: 88 * U,
            channel: Some(ch),
        }
        .to_xdr(&w.env, &w.b.address)
    );
    assert_eq!(w.m.channel(&ch).payer, w.b.address);
    let s = w.b.status();
    assert_eq!((s.balance, s.spent_today, s.day), (88 * U, 12 * U, T0 / 86_400));
    assert_eq!(s.channels, vec![&w.env, ChannelRef { market: w.m.address.clone(), id: ch }]);
    assert_eq!(w.b.spent_by(&w.provider), 12 * U);
    assert_eq!(w.b.spent_on(&symbol_short!("job")), 5 * U);

    // refunds come back to the budget: the unsettled swap intent expires
    w.env.ledger().set_sequence_number(L0 + 21);
    w.it.expire(&intent);
    assert_eq!(w.it.intent(&intent).status, IntentStatus::Expired);
    assert_eq!(w.bal(&w.b.address), 92 * U);
}

#[test]
fn caps_are_refused_on_chain_and_reset_the_next_utc_day() {
    let w = w();
    let p2 = Address::generate(&w.env);
    let p3 = Address::generate(&w.env);
    // per kind: job cap is 30
    w.open_job(20 * U);
    let args = |amt: i128, who: &Address| {
        let ms = vec![&w.env, MilestoneIn { amount: amt, kind: KIND_BUYER_REVIEW, check_hash: w.h(9), verifiers: Vec::new(&w.env), threshold: 0, fee: 0 }];
        (w.b.address.clone(), who.clone(), w.usdc.clone(), w.h(1), ms, T0 + 3_600).into_val(&w.env)
    };
    // per provider: 20 already spent with `provider`
    assert_eq!(
        err(w.b.try_spend(&w.sym("job"), &w.provider, &U, &w.esc.address, &w.sym("open_job"), &args(U, &w.provider))),
        Some(Error::CapPerProvider)
    );
    w.b.spend(&w.sym("job"), &p2, &(10 * U), &w.esc.address, &w.sym("open_job"), &args(10 * U, &p2));
    assert_eq!(
        err(w.b.try_spend(&w.sym("job"), &p3, &U, &w.esc.address, &w.sym("open_job"), &args(U, &p3))),
        Some(Error::CapPerKind)
    );
    // per day: 30 spent; a 20 swap is within its kind and provider caps but tips the day over 50
    let r = w.b.spend(&w.sym("swap"), &p3, &(15 * U), &w.it.address, &w.sym("post_swap"), &w.swap_args(15 * U));
    let _ = r;
    let p4 = Address::generate(&w.env);
    assert_eq!(
        err(w.b.try_spend(&w.sym("channel"), &p4, &(6 * U), &w.m.address, &w.sym("open_channel"), &w.channel_args(6 * U))),
        Some(Error::CapPerDay)
    );
    // a kind that is not in the map
    assert_eq!(
        err(w.b.try_spend(&w.sym("bribe"), &p4, &U, &w.esc.address, &w.sym("open_job"), &args(U, &p4))),
        Some(Error::KindNotAllowed)
    );
    assert_eq!(w.b.status().spent_today, 45 * U);
    // the next UTC day starts fresh
    w.env.ledger().with_mut(|l| l.timestamp = (T0 / 86_400 + 1) * 86_400);
    assert_eq!(w.b.status().spent_today, 0);
    w.open_job(20 * U);
    assert_eq!(w.b.spent_by(&w.provider), 20 * U);
}

#[test]
fn spend_refusals() {
    let w = w();
    let e = &w.env;
    // the token itself is not a target: the agent cannot transfer to itself
    let steal: Vec<Val> = (w.b.address.clone(), w.agent.clone(), U).into_val(e);
    assert_eq!(err(w.b.try_spend(&w.sym("job"), &w.provider, &U, &w.usdc, &w.sym("transfer"), &steal)), Some(Error::BadTarget));
    assert_eq!(err(w.b.try_spend(&w.sym("job"), &w.provider, &U, &w.b.address, &w.sym("sweep"), &Vec::new(e))), Some(Error::BadTarget));
    assert_eq!(err(w.b.try_spend(&w.sym("job"), &w.provider, &0, &w.esc.address, &w.sym("open_job"), &w.job_args(U))), Some(Error::BadAmount));
    // a call that does not pull the amount
    assert_eq!(err(w.b.try_spend(&w.sym("job"), &w.provider, &U, &w.esc.address, &w.sym("job_count"), &Vec::new(e))), Some(Error::NotPulled));
    // a pull of a different amount than declared fails the pre-authorised transfer
    assert!(w.b.try_spend(&w.sym("job"), &w.provider, &U, &w.esc.address, &w.sym("open_job"), &w.job_args(2 * U)).is_err());
    // a `channel` spend must return a channel id
    let ch = w.open_channel(2 * U);
    let top: Vec<Val> = (w.b.address.clone(), ch, U).into_val(e);
    assert_eq!(err(w.b.try_spend(&w.sym("channel"), &w.provider, &U, &w.m.address, &w.sym("top_up"), &top)), Some(Error::BadReturn));
    assert_eq!(w.bal(&w.b.address), 98 * U);
    // funding and caps
    assert_eq!(w.b.try_fund(&w.owner, &0), Err(Ok(Error::BadAmount)));
    let mut bad = caps(e);
    bad.per_day = -1;
    assert_eq!(w.b.try_set_caps(&bad), Err(Ok(Error::BadCaps)));
    let mut tight = caps(e);
    tight.per_kind.set(symbol_short!("job"), U);
    w.b.set_caps(&tight);
    assert_eq!(err(w.b.try_spend(&w.sym("job"), &w.provider, &(2 * U), &w.esc.address, &w.sym("open_job"), &w.job_args(2 * U))), Some(Error::CapPerKind));
    assert_eq!(w.b.try_sweep(), Err(Ok(Error::NotRevoked)));
}

#[test]
fn revoke_closes_channels_returns_funds_and_sweep_collects_the_rest() {
    let w = w();
    let job = w.open_job(5 * U);
    let ch = w.open_channel(4 * U);
    let price = U / 10;
    // the agent signed a commitment for 6 calls before the revoke
    let signed = w.sign(ch, 6 * price, 6);
    let owner_before = w.bal(&w.owner);

    let returned = w.b.revoke();
    assert_eq!(returned, 91 * U);
    assert_eq!(
        w.env.events().all().filter_by_contract(&w.b.address).events().last().unwrap().clone(),
        BudgetRevoked { owner: w.owner.clone(), returned: 91 * U, channels_closing: 1, channels_skipped: 0 }.to_xdr(&w.env, &w.b.address)
    );
    assert_eq!(w.bal(&w.owner), owner_before + 91 * U);
    assert_eq!(w.bal(&w.b.address), 0);
    let c = w.m.channel(&ch);
    assert_eq!((c.status, c.closing_at), (ChannelStatus::Closing, T0 + 120));
    assert!(w.b.is_revoked());

    // the agent is stopped, and the budget cannot be refilled or revoked twice
    assert_eq!(err(w.b.try_spend(&w.sym("job"), &w.provider, &U, &w.esc.address, &w.sym("open_job"), &w.job_args(U))), Some(Error::Revoked));
    assert_eq!(w.b.try_fund(&w.owner, &U), Err(Ok(Error::Revoked)));
    assert_eq!(w.b.try_revoke(), Err(Ok(Error::Revoked)));

    // during the wait the payee settles the pre-revoke commitment
    w.env.ledger().with_mut(|l| l.timestamp += 60);
    w.m.settle(&w.provider, &ch, &(6 * price), &6, &signed);
    assert_eq!(w.bal(&w.provider), 6 * price);
    // after the wait anyone finalizes; the rest lands in the budget
    w.env.ledger().with_mut(|l| l.timestamp += 60);
    w.m.finalize(&ch);
    assert_eq!(w.bal(&w.b.address), 4 * U - 6 * price);
    // the open job expires and refunds to the budget too
    w.env.ledger().with_mut(|l| l.timestamp = T0 + 3_601);
    w.esc.refund_expired(&job);
    assert_eq!(w.bal(&w.b.address), 9 * U - 6 * price);
    // sweep (anyone) sends it all to the owner
    assert_eq!(w.b.sweep(), 9 * U - 6 * price);
    assert_eq!(w.bal(&w.owner), owner_before + 100 * U - 6 * price);
    assert_eq!(w.bal(&w.b.address), 0);
}

#[test]
fn revoke_skips_a_channel_that_was_already_closed() {
    let w = w();
    let ch1 = w.open_channel(2 * U);
    let ch2 = w.open_channel(2 * U);
    // the payee closes ch1 cooperatively first
    w.m.close(&w.provider, &ch1, &U, &10, &w.sign(ch1, U, 10));
    w.b.revoke();
    assert_eq!(
        w.env.events().all().filter_by_contract(&w.b.address).events().last().unwrap().clone(),
        BudgetRevoked { owner: w.owner.clone(), returned: 97 * U, channels_closing: 1, channels_skipped: 1 }.to_xdr(&w.env, &w.b.address)
    );
    assert_eq!(w.m.channel(&ch2).status, ChannelStatus::Closing);
}

#[test]
fn only_the_agent_spends_and_only_the_owner_revokes() {
    let w = w();
    let e = &w.env;
    let args = w.job_args(U);
    let kind = w.sym("job");
    let func = w.sym("open_job");
    e.set_auths(&[]);
    assert!(w.b.try_spend(&kind, &w.provider, &U, &w.esc.address, &func, &args).is_err());
    // the owner's signature is not the agent's
    e.mock_auths(&[MockAuth {
        address: &w.owner,
        invoke: &MockAuthInvoke { contract: &w.b.address, fn_name: "spend", args: (kind.clone(), w.provider.clone(), U, w.esc.address.clone(), func.clone(), args.clone()).into_val(e), sub_invokes: &[] },
    }]);
    assert!(w.b.try_spend(&kind, &w.provider, &U, &w.esc.address, &func, &args).is_err());
    // the agent signs spend alone; the escrow pull is authorised by the budget itself
    e.mock_auths(&[MockAuth {
        address: &w.agent,
        invoke: &MockAuthInvoke { contract: &w.b.address, fn_name: "spend", args: (kind.clone(), w.provider.clone(), U, w.esc.address.clone(), func.clone(), args.clone()).into_val(e), sub_invokes: &[] },
    }]);
    w.b.spend(&kind, &w.provider, &U, &w.esc.address, &func, &args);
    assert_eq!(e.auths().len(), 1);
    assert_eq!(e.auths()[0].0, w.agent);
    assert_eq!(w.bal(&w.esc.address), U);
    // revoke and set_caps need the owner
    e.set_auths(&[]);
    assert!(w.b.try_revoke().is_err());
    e.mock_auths(&[MockAuth { address: &w.agent, invoke: &MockAuthInvoke { contract: &w.b.address, fn_name: "revoke", args: ().into_val(e), sub_invokes: &[] } }]);
    assert!(w.b.try_revoke().is_err());
    e.mock_auths(&[MockAuth { address: &w.owner, invoke: &MockAuthInvoke { contract: &w.b.address, fn_name: "revoke", args: ().into_val(e), sub_invokes: &[] } }]);
    w.b.revoke();
    assert!(w.b.is_revoked());
}

#[test]
#[should_panic]
fn negative_caps_are_refused_at_construction() {
    let env = Env::default();
    let mut c = caps(&env);
    c.per_provider_day = -5;
    let a = Address::generate(&env);
    env.register(Budget, (a.clone(), a.clone(), a, c, None::<Venues>));
}

#[test]
fn the_budget_tracks_at_most_max_channels() {
    let w = w();
    for _ in 0..MAX_CHANNELS {
        w.open_channel(U / 10);
    }
    assert_eq!(w.b.status().channels.len(), MAX_CHANNELS);
    assert_eq!(
        err(w.b.try_spend(&w.sym("channel"), &w.provider, &(U / 10), &w.m.address, &w.sym("open_channel"), &w.channel_args(U / 10))),
        Some(Error::TooManyChannels)
    );
    // the refused spend moved nothing
    assert_eq!(w.bal(&w.b.address), 100 * U - MAX_CHANNELS as i128 * U / 10);
}

#[test]
fn owner_collects_other_assets_but_never_the_budget_token() {
    let w = w();
    let sac = StellarAssetClient::new(&w.env, &w.xlm);
    sac.mint(&w.b.address, &(7 * U));
    assert_eq!(w.b.collect(&w.xlm), 7 * U);
    assert_eq!(TokenClient::new(&w.env, &w.xlm).balance(&w.b.address), 0);
    assert_eq!(TokenClient::new(&w.env, &w.xlm).balance(&w.owner) >= 7 * U, true);
    assert_eq!(w.b.try_collect(&w.usdc), Err(Ok(Error::BadTarget)));
    // works after revoke too: late swap output still belongs to the owner
    w.b.revoke();
    sac.mint(&w.b.address, &U);
    assert_eq!(w.b.collect(&w.xlm), U);
}

#[test]
fn only_the_owner_can_collect() {
    let w = w();
    let stranger = Address::generate(&w.env);
    w.env.mock_auths(&[MockAuth {
        address: &stranger,
        invoke: &MockAuthInvoke { contract: &w.b.address, fn_name: "collect", args: (w.xlm.clone(),).into_val(&w.env), sub_invokes: &[] },
    }]);
    assert!(w.b.try_collect(&w.xlm).is_err());
}

mod hiring;
