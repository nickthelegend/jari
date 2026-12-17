//! Escrow tests run against the real registry contract and a Stellar Asset
//! Contract token in the Soroban test host.
extern crate std;
use super::*;
use pumasi_registry::{Registry, RegistryClient as RegClient};
use soroban_sdk::{
    testutils::{Address as _, AuthorizedFunction, AuthorizedInvocation, Events as _, Ledger, MockAuth, MockAuthInvoke},
    token::{StellarAssetClient, TokenClient},
    vec, Event, IntoVal, Symbol,
};

const U: i128 = 10_000_000; // 1.0 with 7 decimals
const T0: u64 = 1_800_000_000;

struct W {
    env: Env,
    reg: RegClient<'static>,
    esc: EscrowClient<'static>,
    usdc: Address,
    buyer: Address,
    provider: Address,
}

fn w() -> W {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(T0);
    let admin = Address::generate(&env);
    let reg_id = env.register(Registry, (admin.clone(),));
    let reg = RegClient::new(&env, &reg_id);
    let esc_id = env.register(Escrow, (admin.clone(), reg_id.clone()));
    reg.set_reporter(&esc_id, &true);
    let usdc = env.register_stellar_asset_contract_v2(admin.clone()).address();
    let buyer = Address::generate(&env);
    let provider = Address::generate(&env);
    StellarAssetClient::new(&env, &usdc).mint(&buyer, &(1_000 * U));
    W { reg, esc: EscrowClient::new(&env, &esc_id), usdc, buyer, provider, env }
}

impl W {
    fn bal(&self, a: &Address) -> i128 {
        TokenClient::new(&self.env, &self.usdc).balance(a)
    }
    fn mint(&self, a: &Address, amt: i128) {
        StellarAssetClient::new(&self.env, &self.usdc).mint(a, &amt);
    }
    fn h(&self, b: u8) -> BytesN<32> {
        BytesN::from_array(&self.env, &[b; 32])
    }
    fn addrs(&self, n: usize) -> Vec<Address> {
        let mut v = Vec::new(&self.env);
        for _ in 0..n {
            v.push_back(Address::generate(&self.env));
        }
        v
    }
    fn ms(&self, amount: i128, kind: u32, verifiers: &Vec<Address>, threshold: u32, fee: i128) -> MilestoneIn {
        MilestoneIn { amount, kind, check_hash: self.h(9), verifiers: verifiers.clone(), threshold, fee }
    }
    fn review(&self, amount: i128) -> MilestoneIn {
        self.ms(amount, KIND_BUYER_REVIEW, &Vec::new(&self.env), 0, 0)
    }
    fn open(&self, ms: Vec<MilestoneIn>) -> u64 {
        self.esc.open_job(&self.buyer, &self.provider, &self.usdc, &self.h(1), &ms, &(T0 + 3_600))
    }
    fn later(&self, secs: u64) {
        self.env.ledger().with_mut(|l| l.timestamp += secs);
    }
    fn last_event(&self) -> soroban_sdk::xdr::ContractEvent {
        self.env.events().all().filter_by_contract(&self.esc.address).events().last().unwrap().clone()
    }
}

// ================================================================== jobs

#[test]
fn schema_milestone_passes_then_weak_milestone_fails_and_is_refunded() {
    let w = w();
    let v = w.addrs(1);
    let v2 = w.addrs(1);
    let fee = U / 10;
    let id = w.open(vec![&w.env, w.ms(3 * U, KIND_SCHEMA, &v, 1, fee), w.ms(2 * U, KIND_SCHEMA, &v2, 1, fee)]);
    let total = 5 * U + 2 * fee;
    assert_eq!(w.bal(&w.buyer), 1_000 * U - total);
    assert_eq!(w.bal(&w.esc.address), total);
    assert_eq!(w.esc.job_count(), 1);

    w.esc.deliver(&w.provider, &id, &0, &w.h(2));
    w.esc.attest(&v.get(0).unwrap(), &id, &0, &true, &w.h(3));
    assert_eq!(w.last_event(), MilestoneReleased { id, idx: 0, provider: w.provider.clone(), amount: 3 * U, fees_refunded: 0, via: 0 }.to_xdr(&w.env, &w.esc.address));
    assert_eq!(w.bal(&w.provider), 3 * U);
    assert_eq!(w.bal(&v.get(0).unwrap()), fee);

    w.esc.deliver(&w.provider, &id, &1, &w.h(4));
    w.esc.attest(&v2.get(0).unwrap(), &id, &1, &false, &w.h(5));
    assert_eq!(
        w.last_event(),
        MilestoneFailed { id, idx: 1, provider: w.provider.clone(), buyer: w.buyer.clone(), refunded: 2 * U, milestones_refunded: 1 }
            .to_xdr(&w.env, &w.esc.address)
    );
    // the failing verifier is still paid for its check; the buyer gets the milestone back
    assert_eq!(w.bal(&v2.get(0).unwrap()), fee);
    assert_eq!(w.bal(&w.buyer), 1_000 * U - 3 * U - 2 * fee);
    assert_eq!(w.bal(&w.esc.address), 0);

    let j = w.esc.job(&id);
    assert_eq!(j.status, JobStatus::Frozen);
    assert_eq!(j.failed_idx, Some(1));
    assert_eq!((j.released, j.fees_paid, j.refunded), (3 * U, 2 * fee, 2 * U));
    let m1 = j.milestones.get(1).unwrap();
    assert_eq!(m1.status, MsStatus::Failed);
    assert_eq!(m1.result_hash, Some(w.h(4)));
    assert_eq!(m1.attestations.get(0).unwrap().report_hash, w.h(5));
    assert_eq!(w.reg.rep(&w.provider), pumasi_common::Rep { passed: 1, failed: 1, ..Default::default() });
    // a frozen job takes no more deliveries
    assert_eq!(w.esc.try_deliver(&w.provider, &id, &1, &w.h(4)), Err(Ok(Error::JobNotOpen)));
}

#[test]
fn quorum_two_of_three_releases_and_refunds_the_unused_fee() {
    let w = w();
    let v = w.addrs(3);
    let fee = U / 20;
    let id = w.open(vec![&w.env, w.ms(10 * U, KIND_QUORUM, &v, 2, fee)]);
    w.esc.deliver(&w.provider, &id, &0, &w.h(2));
    w.esc.attest(&v.get(0).unwrap(), &id, &0, &true, &w.h(3));
    assert_eq!(w.esc.job(&id).milestones.get(0).unwrap().status, MsStatus::Delivered);
    w.esc.attest(&v.get(1).unwrap(), &id, &0, &true, &w.h(3));
    let j = w.esc.job(&id);
    assert_eq!(j.status, JobStatus::Completed);
    assert_eq!(w.bal(&w.provider), 10 * U);
    // the third verifier never checked: its fee goes back to the buyer
    assert_eq!(w.bal(&w.buyer), 1_000 * U - 10 * U - 2 * fee);
    assert_eq!(w.bal(&w.esc.address), 0);
    assert_eq!(w.esc.try_attest(&v.get(2).unwrap(), &id, &0, &true, &w.h(3)), Err(Ok(Error::JobNotOpen)));
}

#[test]
fn quorum_fails_as_soon_as_a_pass_is_impossible() {
    let w = w();
    let v = w.addrs(3);
    let fee = U / 20;
    let id = w.open(vec![&w.env, w.ms(10 * U, KIND_QUORUM, &v, 2, fee)]);
    w.esc.deliver(&w.provider, &id, &0, &w.h(2));
    w.esc.attest(&v.get(0).unwrap(), &id, &0, &false, &w.h(3));
    assert_eq!(w.esc.job(&id).status, JobStatus::Open); // 1 fail of 3: 2 passes still possible
    w.esc.attest(&v.get(1).unwrap(), &id, &0, &false, &w.h(3));
    let j = w.esc.job(&id);
    assert_eq!(j.status, JobStatus::Frozen);
    assert_eq!(j.refunded, 10 * U + fee);
    assert_eq!(w.bal(&w.buyer), 1_000 * U - 2 * fee);
    assert_eq!(w.bal(&w.provider), 0);
}

#[test]
fn a_failing_first_milestone_refunds_every_later_one_in_the_same_tx() {
    let w = w();
    let v = w.addrs(1);
    let q = w.addrs(2);
    let id = w.open(vec![
        &w.env,
        w.ms(4 * U, KIND_TEST_HASH, &v, 1, U / 10),
        w.ms(5 * U, KIND_QUORUM, &q, 2, U / 10),
        w.review(6 * U),
    ]);
    assert_eq!(w.bal(&w.buyer), 1_000 * U - 15 * U - 3 * U / 10);
    w.esc.deliver(&w.provider, &id, &0, &w.h(2));
    w.esc.attest(&v.get(0).unwrap(), &id, &0, &false, &w.h(3));
    let ev = w.last_event();
    let j = w.esc.job(&id);
    assert_eq!(j.status, JobStatus::Frozen);
    assert_eq!(j.milestones.get(0).unwrap().status, MsStatus::Failed);
    assert_eq!(j.milestones.get(1).unwrap().status, MsStatus::Refunded);
    assert_eq!(j.milestones.get(2).unwrap().status, MsStatus::Refunded);
    // everything but the one fee actually earned comes back
    assert_eq!(j.refunded, 15 * U + 2 * U / 10);
    assert_eq!(w.bal(&w.buyer), 1_000 * U - U / 10);
    assert_eq!(w.bal(&w.esc.address), 0);
    assert_eq!(
        ev,
        MilestoneFailed { id, idx: 0, provider: w.provider.clone(), buyer: w.buyer.clone(), refunded: 15 * U + 2 * U / 10, milestones_refunded: 3 }
            .to_xdr(&w.env, &w.esc.address)
    );
}

#[test]
fn an_earlier_delivered_milestone_can_still_be_decided_after_a_later_one_fails() {
    let w = w();
    let q = w.addrs(2);
    let v = w.addrs(1);
    let id = w.open(vec![&w.env, w.ms(4 * U, KIND_QUORUM, &q, 2, 0), w.ms(5 * U, KIND_SCHEMA, &v, 1, 0)]);
    w.esc.deliver(&w.provider, &id, &0, &w.h(2));
    w.esc.deliver(&w.provider, &id, &1, &w.h(3));
    w.esc.attest(&v.get(0).unwrap(), &id, &1, &false, &w.h(4));
    assert_eq!(w.esc.job(&id).status, JobStatus::Frozen);
    w.esc.attest(&q.get(0).unwrap(), &id, &0, &true, &w.h(4));
    w.esc.attest(&q.get(1).unwrap(), &id, &0, &true, &w.h(4));
    assert_eq!(w.esc.job(&id).milestones.get(0).unwrap().status, MsStatus::Released);
    assert_eq!(w.bal(&w.provider), 4 * U);
    assert_eq!(w.bal(&w.buyer), 1_000 * U - 4 * U);
}

#[test]
fn buyer_review_accept_and_claim_after_review() {
    let w = w();
    let id = w.open(vec![&w.env, w.review(2 * U), w.review(3 * U)]);
    w.esc.deliver(&w.provider, &id, &0, &w.h(2));
    w.esc.accept(&w.buyer, &id, &0);
    assert_eq!(w.bal(&w.provider), 2 * U);
    w.esc.deliver(&w.provider, &id, &1, &w.h(3));
    assert_eq!(w.esc.try_claim_after_review(&w.provider, &id, &1), Err(Ok(Error::ReviewOpen)));
    w.later(REVIEW_SECS - 1);
    assert_eq!(w.esc.try_claim_after_review(&w.provider, &id, &1), Err(Ok(Error::ReviewOpen)));
    w.later(1);
    w.esc.claim_after_review(&w.provider, &id, &1);
    assert_eq!(
        w.last_event(),
        MilestoneReleased { id, idx: 1, provider: w.provider.clone(), amount: 3 * U, fees_refunded: 0, via: 2 }
            .to_xdr(&w.env, &w.esc.address)
    );
    assert_eq!(w.bal(&w.provider), 5 * U);
    assert_eq!(w.esc.job(&id).status, JobStatus::Completed);
    assert_eq!(w.reg.rep(&w.provider).passed, 2);
}

#[test]
fn refund_expired_returns_undelivered_and_stale_milestones() {
    let w = w();
    let v = w.addrs(1);
    let id = w.open(vec![&w.env, w.review(2 * U), w.ms(3 * U, KIND_SCHEMA, &v, 1, U / 10), w.review(4 * U)]);
    w.esc.deliver(&w.provider, &id, &0, &w.h(2));
    w.esc.accept(&w.buyer, &id, &0);
    w.esc.deliver(&w.provider, &id, &1, &w.h(3));
    assert_eq!(w.esc.try_refund_expired(&id), Err(Ok(Error::NotExpired)));
    w.later(3_601);
    assert_eq!(w.esc.try_deliver(&w.provider, &id, &2, &w.h(4)), Err(Ok(Error::PastDeadline)));
    // only the undelivered milestone is refundable right after the deadline
    assert_eq!(w.esc.refund_expired(&id), 4 * U);
    assert_eq!(w.esc.try_refund_expired(&id), Err(Ok(Error::NothingToRefund)));
    assert_eq!(w.esc.job(&id).status, JobStatus::Open);
    // the delivered schema milestone nobody checked becomes refundable after the grace period
    w.later(ATTEST_GRACE_SECS);
    assert_eq!(w.esc.refund_expired(&id), 3 * U + U / 10);
    let j = w.esc.job(&id);
    assert_eq!(j.status, JobStatus::Expired);
    assert_eq!(w.bal(&w.buyer), 1_000 * U - 2 * U);
    assert_eq!(w.bal(&w.esc.address), 0);
}

#[test]
fn open_job_refusals() {
    let w = w();
    let e = &w.env;
    let v = w.addrs(2);
    let d = T0 + 100;
    let open = |ms: Vec<MilestoneIn>, deadline: u64| w.esc.try_open_job(&w.buyer, &w.provider, &w.usdc, &w.h(1), &ms, &deadline);
    assert_eq!(open(Vec::new(e), d), Err(Ok(Error::BadMilestones)));
    assert_eq!(open(vec![e, w.review(U), w.review(U), w.review(U), w.review(U)], d), Err(Ok(Error::BadMilestones)));
    assert_eq!(open(vec![e, w.review(U)], T0), Err(Ok(Error::BadDeadline)));
    assert_eq!(open(vec![e, w.review(0)], d), Err(Ok(Error::BadAmount)));
    assert_eq!(open(vec![e, w.ms(U, KIND_SCHEMA, &v, 1, -1)], d), Err(Ok(Error::BadAmount)));
    assert_eq!(open(vec![e, w.ms(U, 4, &v, 1, 0)], d), Err(Ok(Error::BadKind)));
    assert_eq!(open(vec![e, w.ms(U, KIND_SCHEMA, &Vec::new(e), 1, 0)], d), Err(Ok(Error::BadVerifiers)));
    assert_eq!(open(vec![e, w.ms(U, KIND_QUORUM, &v, 3, 0)], d), Err(Ok(Error::BadVerifiers)));
    assert_eq!(open(vec![e, w.ms(U, KIND_QUORUM, &v, 0, 0)], d), Err(Ok(Error::BadVerifiers)));
    let dup = vec![e, v.get(0).unwrap(), v.get(0).unwrap()];
    assert_eq!(open(vec![e, w.ms(U, KIND_QUORUM, &dup, 1, 0)], d), Err(Ok(Error::BadVerifiers)));
    let selfcheck = vec![e, w.provider.clone()];
    assert_eq!(open(vec![e, w.ms(U, KIND_SCHEMA, &selfcheck, 1, 0)], d), Err(Ok(Error::BadVerifiers)));
    assert_eq!(open(vec![e, w.ms(U, KIND_BUYER_REVIEW, &v, 1, 0)], d), Err(Ok(Error::BadVerifiers)));
    assert_eq!(open(vec![e, w.ms(U, KIND_SCHEMA, &w.addrs(8), 1, 0)], d), Err(Ok(Error::BadVerifiers)));
    assert_eq!(w.esc.try_job(&0), Err(Ok(Error::NotFound)));
    assert_eq!(w.esc.job_count(), 0);
}

#[test]
fn milestone_flow_refusals() {
    let w = w();
    let v = w.addrs(1);
    let id = w.open(vec![&w.env, w.ms(U, KIND_SCHEMA, &v, 1, 0), w.review(U)]);
    let stranger = Address::generate(&w.env);
    assert_eq!(w.esc.try_deliver(&stranger, &id, &0, &w.h(2)), Err(Ok(Error::NotProvider)));
    assert_eq!(w.esc.try_deliver(&w.provider, &id, &1, &w.h(2)), Err(Ok(Error::OutOfOrder)));
    assert_eq!(w.esc.try_deliver(&w.provider, &id, &2, &w.h(2)), Err(Ok(Error::BadIndex)));
    assert_eq!(w.esc.try_attest(&v.get(0).unwrap(), &id, &0, &true, &w.h(3)), Err(Ok(Error::NotDelivered)));
    assert_eq!(w.esc.try_attest(&v.get(0).unwrap(), &id, &5, &true, &w.h(3)), Err(Ok(Error::BadIndex)));
    w.esc.deliver(&w.provider, &id, &0, &w.h(2));
    assert_eq!(w.esc.try_deliver(&w.provider, &id, &0, &w.h(2)), Err(Ok(Error::OutOfOrder)));
    assert_eq!(w.esc.try_attest(&stranger, &id, &0, &true, &w.h(3)), Err(Ok(Error::NotVerifier)));
    assert_eq!(w.esc.try_accept(&w.buyer, &id, &0), Err(Ok(Error::WrongKind)));
    w.esc.attest(&v.get(0).unwrap(), &id, &0, &true, &w.h(3));
    assert_eq!(w.esc.try_attest(&v.get(0).unwrap(), &id, &0, &true, &w.h(3)), Err(Ok(Error::NotDelivered)));
    assert_eq!(w.esc.try_accept(&w.buyer, &id, &1), Err(Ok(Error::NotDelivered)));
    w.esc.deliver(&w.provider, &id, &1, &w.h(4));
    assert_eq!(w.esc.try_attest(&v.get(0).unwrap(), &id, &1, &true, &w.h(3)), Err(Ok(Error::WrongKind)));
    assert_eq!(w.esc.try_accept(&stranger, &id, &1), Err(Ok(Error::NotBuyer)));
    assert_eq!(w.esc.try_claim_after_review(&stranger, &id, &1), Err(Ok(Error::NotProvider)));
    assert_eq!(w.esc.try_accept(&w.buyer, &id, &9), Err(Ok(Error::BadIndex)));

    // AlreadyAttested: a 2-of-2 quorum where the first verifier tries twice
    let q = w.addrs(2);
    let id2 = w.open(vec![&w.env, w.ms(U, KIND_QUORUM, &q, 2, 0)]);
    w.esc.deliver(&w.provider, &id2, &0, &w.h(2));
    w.esc.attest(&q.get(0).unwrap(), &id2, &0, &true, &w.h(3));
    assert_eq!(w.esc.try_attest(&q.get(0).unwrap(), &id2, &0, &true, &w.h(3)), Err(Ok(Error::AlreadyAttested)));
}

#[test]
fn open_job_and_attest_need_the_right_signatures() {
    let env = Env::default();
    env.ledger().set_timestamp(T0);
    let admin = Address::generate(&env);
    let reg_id = env.register(Registry, (admin.clone(),));
    let esc_id = env.register(Escrow, (admin.clone(), reg_id.clone()));
    let esc = EscrowClient::new(&env, &esc_id);
    env.mock_all_auths();
    RegClient::new(&env, &reg_id).set_reporter(&esc_id, &true);
    let usdc = env.register_stellar_asset_contract_v2(admin.clone()).address();
    let buyer = Address::generate(&env);
    let provider = Address::generate(&env);
    let verifier = Address::generate(&env);
    StellarAssetClient::new(&env, &usdc).mint(&buyer, &(10 * U));
    env.set_auths(&[]);

    let spec = BytesN::from_array(&env, &[1; 32]);
    let ms = vec![&env, MilestoneIn { amount: U, kind: KIND_SCHEMA, check_hash: spec.clone(), verifiers: vec![&env, verifier.clone()], threshold: 1, fee: 0 }];
    let deadline = T0 + 100;
    // nobody signed: refused
    assert!(esc.try_open_job(&buyer, &provider, &usdc, &spec, &ms, &deadline).is_err());
    // the buyer signs open_job and the token pull underneath it
    let args = (&buyer, &provider, &usdc, &spec, ms.clone(), deadline).into_val(&env);
    env.mock_auths(&[MockAuth {
        address: &buyer,
        invoke: &MockAuthInvoke {
            contract: &esc_id,
            fn_name: "open_job",
            args,
            sub_invokes: &[MockAuthInvoke {
                contract: &usdc,
                fn_name: "transfer",
                args: (&buyer, &esc_id, U).into_val(&env),
                sub_invokes: &[],
            }],
        },
    }]);
    let id = esc.open_job(&buyer, &provider, &usdc, &spec, &ms, &deadline);
    assert_eq!(
        env.auths(),
        std::vec![(
            buyer.clone(),
            AuthorizedInvocation {
                function: AuthorizedFunction::Contract((esc_id.clone(), Symbol::new(&env, "open_job"), (&buyer, &provider, &usdc, &spec, ms.clone(), deadline).into_val(&env))),
                sub_invocations: std::vec![AuthorizedInvocation {
                    function: AuthorizedFunction::Contract((usdc.clone(), Symbol::new(&env, "transfer"), (&buyer, &esc_id, U).into_val(&env))),
                    sub_invocations: std::vec![],
                }],
            }
        )]
    );

    // the provider's delivery needs the provider; a verifier's attest needs that verifier
    env.set_auths(&[]);
    assert!(esc.try_deliver(&provider, &id, &0, &spec).is_err());
    env.mock_auths(&[MockAuth {
        address: &provider,
        invoke: &MockAuthInvoke { contract: &esc_id, fn_name: "deliver", args: (&provider, id, 0u32, &spec).into_val(&env), sub_invokes: &[] },
    }]);
    esc.deliver(&provider, &id, &0, &spec);
    env.set_auths(&[]);
    assert!(esc.try_attest(&verifier, &id, &0, &true, &spec).is_err());
    env.mock_auths(&[MockAuth {
        address: &verifier,
        invoke: &MockAuthInvoke { contract: &esc_id, fn_name: "attest", args: (&verifier, id, 0u32, true, &spec).into_val(&env), sub_invokes: &[] },
    }]);
    esc.attest(&verifier, &id, &0, &true, &spec);
    assert_eq!(TokenClient::new(&env, &usdc).balance(&provider), U);
}

// ================================================================== tasks

fn task(w: &W, reward: i128, free: u32, deposit: i128, arbiter: &Address, min_passed: u32) -> u64 {
    w.esc.post_task(&w.buyer, &w.usdc, &reward, &w.h(7), &free, &deposit, arbiter, &min_passed, &(T0 + 3_600))
}

fn worker(w: &W) -> Address {
    let a = Address::generate(&w.env);
    w.mint(&a, 10 * U);
    a
}

#[test]
fn task_claim_needs_reputation_and_accept_pays_reward_and_returns_deposits() {
    let w = w();
    let arb = Address::generate(&w.env);
    let id = task(&w, 20 * U, 1, U, &arb, 1);
    assert_eq!(w.bal(&w.buyer), 980 * U);
    let a = worker(&w);
    let b = worker(&w);
    assert_eq!(w.esc.try_claim_task(&a, &id), Err(Ok(Error::RepTooLow)));
    // a passes one milestone somewhere, then qualifies
    let j = w.esc.open_job(&w.buyer, &a, &w.usdc, &w.h(1), &vec![&w.env, w.review(U)], &(T0 + 100));
    w.esc.deliver(&a, &j, &0, &w.h(2));
    w.esc.accept(&w.buyer, &j, &0);
    assert_eq!(w.reg.rep(&a).passed, 1);
    w.esc.claim_task(&a, &id);
    assert_eq!(w.esc.try_claim_task(&a, &id), Err(Ok(Error::AlreadyClaimed)));
    assert_eq!(w.esc.try_submit(&b, &id, &w.h(3)), Err(Ok(Error::NotClaimed)));

    // first submission free, then each pulls the deposit
    assert_eq!(w.esc.submit(&a, &id, &w.h(3)), 0);
    assert_eq!(w.esc.submit(&a, &id, &w.h(4)), 1);
    assert_eq!(w.esc.submit(&a, &id, &w.h(5)), 2);
    assert_eq!(w.bal(&a), 11 * U - 2 * U);
    let t = w.esc.task(&id);
    assert_eq!((t.subs.get(0).unwrap().deposit, t.subs.get(1).unwrap().deposit), (0, U));

    w.esc.accept_submission(&w.buyer, &id, &1);
    assert_eq!(
        w.last_event(),
        SubmissionAccepted { id, sub: 1, worker: a.clone(), reward: 20 * U, deposit_returned: U, other_deposits_returned: U }
            .to_xdr(&w.env, &w.esc.address)
    );
    assert_eq!(w.bal(&a), 11 * U + 20 * U);
    let t = w.esc.task(&id);
    assert_eq!(t.status, TaskStatus::Done);
    assert_eq!(t.winner, Some(1));
    assert_eq!(t.subs.get(2).unwrap().status, SubStatus::Returned);
    assert_eq!(w.reg.rep(&a).passed, 2);
    assert_eq!(w.esc.try_submit(&a, &id, &w.h(6)), Err(Ok(Error::TaskNotOpen)));
    assert_eq!(w.esc.try_accept_submission(&w.buyer, &id, &0), Err(Ok(Error::TaskNotOpen)));
    assert_eq!(w.esc.task_count(), 1);
}

#[test]
fn rejection_dispute_and_arbiter_rulings() {
    let w = w();
    let arb = Address::generate(&w.env);
    let id = task(&w, 20 * U, 0, U, &arb, 0);
    let a = worker(&w);
    let b = worker(&w);
    w.esc.claim_task(&a, &id);
    w.esc.claim_task(&b, &id);
    let sa = w.esc.submit(&a, &id, &w.h(3));
    let sb = w.esc.submit(&b, &id, &w.h(4));
    assert_eq!(w.esc.try_dispute(&a, &id, &sa), Err(Ok(Error::NotRejected)));
    w.esc.reject_submission(&w.buyer, &id, &sa);
    w.esc.reject_submission(&w.buyer, &id, &sb);
    assert_eq!(w.esc.try_reject_submission(&w.buyer, &id, &sa), Err(Ok(Error::SubNotPending)));
    assert_eq!(w.esc.try_dispute(&b, &id, &sa), Err(Ok(Error::NotWorker)));
    assert_eq!(w.esc.try_resolve(&arb, &id, &sa, &true), Err(Ok(Error::NotDisputed)));
    w.esc.dispute(&a, &id, &sa);
    w.esc.dispute(&b, &id, &sb);
    assert_eq!(w.esc.try_resolve(&w.buyer, &id, &sa, &true), Err(Ok(Error::NotArbiter)));

    // owner wins against b: b's deposit goes to the owner
    w.esc.resolve(&arb, &id, &sb, &false);
    assert_eq!(w.bal(&b), 9 * U);
    assert_eq!(w.bal(&w.buyer), 980 * U + U);
    assert_eq!(w.reg.rep(&b).failed, 1);
    // worker wins for a: reward + deposit, task done
    w.esc.resolve(&arb, &id, &sa, &true);
    assert_eq!(
        w.last_event(),
        DisputeResolved { id, sub: sa, worker: a.clone(), worker_wins: true, paid_worker: 21 * U, paid_owner: 0 }
            .to_xdr(&w.env, &w.esc.address)
    );
    assert_eq!(w.bal(&a), 10 * U + 20 * U);
    assert_eq!(w.esc.task(&id).status, TaskStatus::Done);
    assert_eq!(w.reg.rep(&a).passed, 1);
    assert_eq!(w.bal(&w.esc.address), 0);
}

#[test]
fn undisputed_rejection_forfeits_the_deposit_after_the_window() {
    let w = w();
    let arb = Address::generate(&w.env);
    let id = task(&w, 5 * U, 0, U, &arb, 0);
    let a = worker(&w);
    w.esc.claim_task(&a, &id);
    let s = w.esc.submit(&a, &id, &w.h(3));
    w.esc.reject_submission(&w.buyer, &id, &s);
    assert_eq!(w.esc.try_finalize_rejection(&id, &s), Err(Ok(Error::WindowOpen)));
    w.later(DISPUTE_SECS);
    assert_eq!(w.esc.try_dispute(&a, &id, &s), Err(Ok(Error::WindowClosed)));
    w.esc.finalize_rejection(&id, &s);
    assert_eq!(w.esc.task(&id).subs.get(0).unwrap().status, SubStatus::Forfeited);
    assert_eq!(w.bal(&w.buyer), 995 * U + U);
    assert_eq!(w.reg.rep(&a).failed, 1);
    assert_eq!(w.esc.try_finalize_rejection(&id, &s), Err(Ok(Error::NotRejected)));
}

/// Regression: the owner must not be able to pull the reward back while a
/// rejected worker can still dispute, or while a dispute is open.
#[test]
fn cancel_is_refused_while_a_rejection_can_still_be_disputed() {
    let w = w();
    let arb = Address::generate(&w.env);
    let id = task(&w, 20 * U, 0, U, &arb, 0);
    let a = worker(&w);
    let b = worker(&w);
    w.esc.claim_task(&a, &id);
    w.esc.claim_task(&b, &id);
    let sa = w.esc.submit(&a, &id, &w.h(3));
    let sb = w.esc.submit(&b, &id, &w.h(4));
    w.esc.reject_submission(&w.buyer, &id, &sa);
    // inside the window
    assert_eq!(w.esc.try_cancel_task(&w.buyer, &id), Err(Ok(Error::RejectionPending)));
    assert_eq!(w.esc.try_accept_submission(&w.buyer, &id, &sb), Err(Ok(Error::RejectionPending)));
    w.later(DISPUTE_SECS - 1);
    assert_eq!(w.esc.try_cancel_task(&w.buyer, &id), Err(Ok(Error::RejectionPending)));
    // disputed at the last second: still refused after the window
    w.esc.dispute(&a, &id, &sa);
    w.later(10 * DISPUTE_SECS);
    assert_eq!(w.esc.try_cancel_task(&w.buyer, &id), Err(Ok(Error::RejectionPending)));
    w.esc.resolve(&arb, &id, &sa, &false);
    // nothing open any more: cancel refunds the reward and b's pending deposit
    assert_eq!(w.esc.try_cancel_task(&a, &id), Err(Ok(Error::NotOwner)));
    w.esc.cancel_task(&w.buyer, &id);
    assert_eq!(
        w.last_event(),
        TaskCancelled { id, owner: w.buyer.clone(), refunded: 20 * U, deposits_returned: U }.to_xdr(&w.env, &w.esc.address)
    );
    assert_eq!(w.bal(&w.buyer), 1_000 * U + U); // reward back + a's lost deposit
    assert_eq!(w.bal(&b), 10 * U);
    assert_eq!(w.bal(&w.esc.address), 0);
    assert_eq!(w.esc.try_cancel_task(&w.buyer, &id), Err(Ok(Error::TaskNotOpen)));
}

#[test]
fn task_refusals() {
    let w = w();
    let arb = Address::generate(&w.env);
    let p = |reward: i128, deposit: i128, deadline: u64| {
        w.esc.try_post_task(&w.buyer, &w.usdc, &reward, &w.h(7), &0, &deposit, &arb, &0, &deadline)
    };
    assert_eq!(p(0, 0, T0 + 10), Err(Ok(Error::BadAmount)));
    assert_eq!(p(U, -1, T0 + 10), Err(Ok(Error::BadAmount)));
    assert_eq!(p(U, 0, T0), Err(Ok(Error::BadDeadline)));
    assert_eq!(w.esc.try_task(&3), Err(Ok(Error::NotFound)));
    let id = task(&w, U, 40, 0, &arb, 0);
    let a = worker(&w);
    w.esc.claim_task(&a, &id);
    assert_eq!(w.esc.try_accept_submission(&w.buyer, &id, &0), Err(Ok(Error::NotFound)));
    let s = w.esc.submit(&a, &id, &w.h(1));
    assert_eq!(w.esc.try_accept_submission(&a, &id, &s), Err(Ok(Error::NotOwner)));
    assert_eq!(w.esc.try_reject_submission(&a, &id, &s), Err(Ok(Error::NotOwner)));
    for _ in 1..MAX_SUBMISSIONS {
        w.esc.submit(&a, &id, &w.h(1));
    }
    assert_eq!(w.esc.try_submit(&a, &id, &w.h(1)), Err(Ok(Error::TooManySubmissions)));
    for _ in 1..MAX_WORKERS {
        w.esc.claim_task(&Address::generate(&w.env), &id);
    }
    assert_eq!(w.esc.try_claim_task(&Address::generate(&w.env), &id), Err(Ok(Error::TooManyWorkers)));
    w.later(3_601);
    assert_eq!(w.esc.try_claim_task(&Address::generate(&w.env), &id), Err(Ok(Error::PastDeadline)));
    assert_eq!(w.esc.try_submit(&a, &id, &w.h(1)), Err(Ok(Error::PastDeadline)));
    w.esc.cancel_task(&w.buyer, &id);
    assert_eq!(w.esc.try_claim_task(&a, &id), Err(Ok(Error::TaskNotOpen)));
    assert_eq!(w.esc.try_reject_submission(&w.buyer, &id, &s), Err(Ok(Error::TaskNotOpen)));
}

// ================================================================== purchases

#[test]
fn purchase_pays_only_on_a_matching_key_and_publishes_it() {
    let w = w();
    let key = w.h(42);
    let key_hash: BytesN<32> = w.env.crypto().sha256(&key.clone().into()).into();
    let id = w.esc.lock_purchase(&w.buyer, &w.provider, &w.usdc, &(3 * U), &key_hash, &w.h(8), &(T0 + 600));
    assert_eq!(w.bal(&w.buyer), 997 * U);
    assert_eq!(w.esc.try_reveal(&w.provider, &id, &w.h(41)), Err(Ok(Error::BadKey)));
    assert_eq!(w.esc.try_reveal(&w.buyer, &id, &key), Err(Ok(Error::NotProvider)));
    assert_eq!(w.esc.try_refund_purchase(&id), Err(Ok(Error::NotExpired)));
    w.esc.reveal(&w.provider, &id, &key);
    assert_eq!(
        w.last_event(),
        PurchaseRevealed { id, provider: w.provider.clone(), amount: 3 * U, key: key.clone() }.to_xdr(&w.env, &w.esc.address)
    );
    assert_eq!(w.bal(&w.provider), 3 * U);
    let p = w.esc.purchase(&id);
    assert_eq!(p.status, PurchaseStatus::Revealed);
    assert_eq!(p.key, Some(key.clone()));
    assert_eq!(w.esc.try_reveal(&w.provider, &id, &key), Err(Ok(Error::NotLocked)));
    assert_eq!(w.esc.purchase_count(), 1);
}

#[test]
fn unrevealed_purchase_refunds_after_expiry() {
    let w = w();
    let key = w.h(42);
    let key_hash: BytesN<32> = w.env.crypto().sha256(&key.clone().into()).into();
    assert_eq!(
        w.esc.try_lock_purchase(&w.buyer, &w.provider, &w.usdc, &0, &key_hash, &w.h(8), &(T0 + 600)),
        Err(Ok(Error::BadAmount))
    );
    assert_eq!(
        w.esc.try_lock_purchase(&w.buyer, &w.provider, &w.usdc, &U, &key_hash, &w.h(8), &T0),
        Err(Ok(Error::BadDeadline))
    );
    let id = w.esc.lock_purchase(&w.buyer, &w.provider, &w.usdc, &(3 * U), &key_hash, &w.h(8), &(T0 + 600));
    w.later(601);
    assert_eq!(w.esc.try_reveal(&w.provider, &id, &key), Err(Ok(Error::PurchaseExpired)));
    w.esc.refund_purchase(&id);
    assert_eq!(w.bal(&w.buyer), 1_000 * U);
    assert_eq!(w.esc.purchase(&id).status, PurchaseStatus::Refunded);
    assert_eq!(w.esc.try_refund_purchase(&id), Err(Ok(Error::NotLocked)));
    assert_eq!(w.esc.try_purchase(&9), Err(Ok(Error::NotFound)));
}

#[test]
fn jobs_and_purchases_keep_a_long_ttl() {
    let w = w();
    let id = w.open(vec![&w.env, w.review(U)]);
    let ttl = w.env.as_contract(&w.esc.address, || {
        use soroban_sdk::testutils::storage::Persistent as _;
        w.env.storage().persistent().get_ttl(&Key::Job(id))
    });
    assert!(ttl >= pumasi_common::BUMP_TO - 1, "ttl {}", ttl);
}
