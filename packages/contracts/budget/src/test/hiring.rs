use super::*;
use soroban_sdk::String;

fn world() -> W {
    let mut w = w();
    let venues = Venues {
        market: w.m.address.clone(),
        court: w.esc.address.clone(),
    };
    let id = w.env.register(
        Budget,
        (
            w.owner.clone(),
            w.agent.clone(),
            w.usdc.clone(),
            caps(&w.env),
            Some(venues),
        ),
    );
    w.b = BudgetClient::new(&w.env, &id);
    w.b.fund(&w.owner, &(100 * U));
    w.b.set_rules(&rules(&w));
    w
}
fn rules(w: &W) -> Rules {
    Rules {
        per_hire: 3 * U,
        per_day: 5 * U,
        ends: T0 + 86401,
        allowed: Vec::new(&w.env),
        ask_above: 2 * U,
    }
}
fn hire(w: &W, amount: i128) -> Hire {
    Hire {
        recipient: Recipient {
            owner: w.provider.clone(),
            id: String::from_str(&w.env, "reviewer"),
            plan: None,
        },
        kind: symbol_short!("channel"),
        amount,
        args: w.channel_args(amount),
        reason: String::from_str(&w.env, "Check the changes"),
    }
}
#[test]
fn thresholds_utc_rollover_and_end_are_exact() {
    let w = world();
    let small = hire(&w, 2 * U);
    w.b.hire(&small, &None);
    assert_eq!(
        err(w.b.try_hire(&hire(&w, 3 * U + 1), &None)),
        Some(Error::PerHire)
    );
    assert_eq!(
        err(w.b.try_hire(&hire(&w, 2 * U + 1), &None)),
        Some(Error::AskFirst)
    );
    let large = hire(&w, 3 * U);
    let id = w.b.ask_owner(&large);
    w.b.approve_request(&id);
    w.b.hire(&large, &Some(id));
    assert_eq!(
        err(w.b.try_hire(&hire(&w, 1), &None)),
        Some(Error::CapPerDay)
    );
    w.env.ledger().set_timestamp(T0 + 86400);
    w.b.hire(&small, &None);
    w.env.ledger().set_timestamp(T0 + 86401);
    assert_eq!(err(w.b.try_hire(&small, &None)), Some(Error::Ended));
    assert_eq!(w.b.try_ask_owner(&large), Err(Ok(Error::Ended)));
}
#[test]
fn payment_must_name_the_listed_agent_plan_and_owner() {
    let w = world();
    let mut h = hire(&w, U);
    let mut r = rules(&w);
    r.allowed.push_back(h.recipient.clone());
    w.b.set_rules(&r);
    assert_eq!(err(w.b.try_hire(&h, &None)), Some(Error::NoPlan));
    let plan = w.m.list_plan(
        &w.provider,
        &w.usdc,
        &String::from_str(&w.env, "Review"),
        &10,
        &U,
        &3600,
        &false,
        &0,
        &0,
    );
    h.recipient.plan = Some(plan);
    r.allowed = vec![&w.env, h.recipient.clone()];
    w.b.set_rules(&r);
    assert_eq!(err(w.b.try_hire(&h, &None)), Some(Error::BadTarget));
    h.args.set(5, plan.into_val(&w.env));
    w.b.hire(&h, &None);
    h.args.set(1, w.agent.into_val(&w.env));
    assert_eq!(err(w.b.try_hire(&h, &None)), Some(Error::BadTarget));
    h.recipient.id = String::from_str(&w.env, "another");
    assert_eq!(err(w.b.try_hire(&h, &None)), Some(Error::NotAllowed));
    assert_eq!(
        err(w.b.try_spend(
            &h.kind,
            &w.provider,
            &U,
            &w.m.address,
            &w.sym("open_channel"),
            &w.channel_args(U)
        )),
        Some(Error::BadTarget)
    );
    assert_eq!(w.b.try_set_caps(&caps(&w.env)), Err(Ok(Error::BadTarget)));
}
#[test]
fn approval_is_exact_once_rejectable_and_expires() {
    let w = world();
    let h = hire(&w, 3 * U);
    let id = w.b.ask_owner(&h);
    assert_eq!(w.b.ask_owner(&h), id);
    assert_eq!(err(w.b.try_hire(&h, &Some(id))), Some(Error::BadRequest));
    w.b.reject_request(&id);
    assert_eq!(w.b.try_approve_request(&id), Err(Ok(Error::BadRequest)));
    let id = w.b.ask_owner(&h);
    w.b.approve_request(&id);
    w.env.ledger().set_timestamp(T0 + 600);
    assert!(w.b.waiting_requests().is_empty());
    assert_eq!(err(w.b.try_hire(&h, &Some(id))), Some(Error::BadRequest));
    let id = w.b.ask_owner(&h);
    w.b.approve_request(&id);
    let mut altered = h.clone();
    altered.args.set(7, 180u64.into_val(&w.env));
    assert_eq!(
        err(w.b.try_hire(&altered, &Some(id))),
        Some(Error::BadRequest)
    );
    assert_eq!(
        err(w.b.try_hire(&hire(&w, 3 * U - 1), &Some(id))),
        Some(Error::BadRequest)
    );
    w.b.hire(&h, &Some(id));
    w.env.ledger().set_timestamp(T0 + 86400);
    assert_eq!(err(w.b.try_hire(&h, &Some(id))), Some(Error::BadRequest));
    assert_eq!(w.b.status().balance, 97 * U);
}
#[test]
fn agent_cannot_decide_edit_pause_or_withdraw() {
    let w = world();
    let e = &w.env;
    let id = w.b.ask_owner(&hire(&w, 3 * U));
    let sign = |name, args| {
        e.mock_auths(&[MockAuth {
            address: &w.agent,
            invoke: &MockAuthInvoke {
                contract: &w.b.address,
                fn_name: name,
                args,
                sub_invokes: &[],
            },
        }])
    };
    sign("approve_request", (id,).into_val(e));
    assert!(w.b.try_approve_request(&id).is_err());
    sign("reject_request", (id,).into_val(e));
    assert!(w.b.try_reject_request(&id).is_err());
    sign("set_rules", (rules(&w),).into_val(e));
    assert!(w.b.try_set_rules(&rules(&w)).is_err());
    sign("pause", ().into_val(e));
    assert!(w.b.try_pause().is_err());
    sign("close", ().into_val(e));
    assert!(w.b.try_close().is_err());
    assert_eq!(w.b.status().balance, 100 * U);
}
#[test]
fn pause_cancels_even_approved_hires_and_close_returns_idle_money() {
    let w = world();
    let h = hire(&w, 3 * U);
    let id = w.b.ask_owner(&h);
    w.b.approve_request(&id);
    w.b.pause();
    assert_eq!(err(w.b.try_hire(&h, &Some(id))), Some(Error::Paused));
    assert_eq!(err(w.b.try_hire(&hire(&w, U), &None)), Some(Error::Paused));
    w.b.set_rules(&rules(&w));
    assert_eq!(err(w.b.try_hire(&h, &Some(id))), Some(Error::BadRequest));
    w.b.hire(&hire(&w, U), &None);
    w.b.pause();
    assert_eq!(w.b.close(), 99 * U);
    assert_eq!(w.b.try_set_rules(&rules(&w)), Err(Ok(Error::Revoked)));
}
// Deterministic generated traces of allowed and refused hires, refills, day
// changes, pauses, and close. Count what actually arrived at the market.
#[test]
fn conservation_across_generated_operations() {
    for seed in 1..=8u64 {
        let w = world();
        let mut state = seed;
        let mut funded = 100 * U;
        let mut returned = 0;
        let before = w.bal(&w.owner);
        for i in 0..25 {
            state = state.wrapping_mul(6364136223846793005).wrapping_add(1);
            let amount = (state >> 24) as i128 % (4 * U) + 1;
            match (i, state % 8) {
                (24, _) => returned = w.b.close(),
                (_, 0) => {
                    w.b.fund(&w.owner, &amount);
                    funded += amount;
                }
                (_, 1) => w.b.pause(),
                (_, 2) => w.b.set_rules(&rules(&w)),
                (_, 3) => w.env.ledger().set_timestamp(T0 + 86400),
                _ => {
                    let _ = w.b.try_hire(&hire(&w, amount), &None);
                }
            }
            assert_eq!(funded, w.bal(&w.m.address) + w.bal(&w.b.address) + returned);
            assert_eq!(w.bal(&w.owner), before + 100 * U - funded + returned);
        }
    }
}
