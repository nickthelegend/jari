extern crate std;
use super::*;
use soroban_sdk::testutils::storage::Persistent as _;
use soroban_sdk::{
    testutils::{Address as _, Ledger, AuthorizedFunction, AuthorizedInvocation, MockAuth, MockAuthInvoke},
    IntoVal, Symbol,
};

fn s(env: &Env, v: &str) -> String {
    String::from_str(env, v)
}

fn setup() -> (Env, Address, RegistryClient<'static>) {
    let env = Env::default();
    env.mock_all_auths();
    let admin = Address::generate(&env);
    let id = env.register(Registry, (admin.clone(),));
    let c = RegistryClient::new(&env, &id);
    (env, admin, c)
}


#[test]
fn register_get_list_and_update_in_place() {
    let (env, _, c) = setup();
    let a = Address::generate(&env);
    let b = Address::generate(&env);
    c.register(&a, &0, &s(&env, "Scout"), &s(&env, "https://x/scout"), &s(&env, "claude-haiku-5-5"), &500_000, &true);
    c.register(&b, &0, &s(&env, "Coda"), &s(&env, "https://x/coda"), &s(&env, "claude-haiku-5-5"), &900_000, &true);
    c.register(&a, &1, &s(&env, "Scout solver"), &s(&env, ""), &s(&env, ""), &0, &false);
    assert_eq!(c.list(&0), soroban_sdk::vec![&env, a.clone(), b.clone()]);
    assert_eq!(c.list(&1), soroban_sdk::vec![&env, a.clone()]);
    assert!(c.is(&a, &0) && c.is(&a, &1) && !c.is(&b, &1));
    let before = c.get(&a, &0).unwrap();

    // re-register: updated, same place in the list, no duplicate
    env.ledger().with_mut(|l| l.timestamp += 60);
    c.register(&a, &0, &s(&env, "Scout v2"), &s(&env, "https://x/scout2"), &s(&env, "claude-haiku-5-5"), &600_000, &true);
    assert_eq!(c.list(&0), soroban_sdk::vec![&env, a.clone(), b.clone()]);
    let after = c.get(&a, &0).unwrap();
    assert_eq!(after.name, s(&env, "Scout v2"));
    assert_eq!(after.price, 600_000);
    assert_eq!(after.registered_at, before.registered_at);
    assert_eq!(after.updated_at, before.updated_at + 60);
    assert!(c.get(&b, &3).is_none());
}

#[test]
fn register_refusals() {
    let (env, _, c) = setup();
    let a = Address::generate(&env);
    let n = s(&env, "x");
    assert_eq!(c.try_register(&a, &4, &n, &n, &n, &0, &false), Err(Ok(Error::BadRole)));
    assert_eq!(c.try_register(&a, &0, &n, &n, &n, &-1, &false), Err(Ok(Error::NegativeAmount)));
    assert_eq!(c.try_register(&a, &0, &s(&env, ""), &n, &n, &0, &false), Err(Ok(Error::BadText)));
    let long = String::from_bytes(&env, &[b'a'; 201]);
    assert_eq!(c.try_register(&a, &0, &n, &long, &n, &0, &false), Err(Ok(Error::BadText)));
}

#[test]
fn role_is_capped() {
    let (env, _, c) = setup();
    env.cost_estimate().budget().reset_unlimited();
    let n = s(&env, "x");
    for _ in 0..MAX_PER_ROLE {
        c.register(&Address::generate(&env), &2, &n, &n, &n, &0, &false);
    }
    assert_eq!(c.list(&2).len(), MAX_PER_ROLE);
    let late = Address::generate(&env);
    assert_eq!(c.try_register(&late, &2, &n, &n, &n, &0, &false), Err(Ok(Error::RoleFull)));
}

#[test]
fn only_reporters_write_reputation() {
    let (env, _, c) = setup();
    let reporter = Address::generate(&env);
    let who = Address::generate(&env);
    assert_eq!(c.try_record(&reporter, &who, &0, &0), Err(Ok(Error::NotReporter)));
    c.set_reporter(&reporter, &true);
    assert!(c.is_reporter(&reporter));
    c.record(&reporter, &who, &0, &0);
    c.record(&reporter, &who, &0, &99); // amount ignored for counters
    c.record(&reporter, &who, &1, &0);
    c.record(&reporter, &who, &2, &0);
    c.record(&reporter, &who, &3, &0);
    c.record(&reporter, &who, &4, &1_234);
    c.record(&reporter, &who, &4, &6);
    c.record(&reporter, &who, &5, &77);
    assert_eq!(
        c.rep(&who),
        Rep { passed: 2, failed: 1, wins: 1, defaults: 1, surplus_paid: 1_240, royalties: 77 }
    );
    assert_eq!(c.try_record(&reporter, &who, &6, &0), Err(Ok(Error::BadField)));
    assert_eq!(c.try_record(&reporter, &who, &5, &-1), Err(Ok(Error::NegativeAmount)));
    c.set_reporter(&reporter, &false);
    assert!(!c.is_reporter(&reporter));
    assert_eq!(c.try_record(&reporter, &who, &0, &0), Err(Ok(Error::NotReporter)));
    assert_eq!(c.rep(&Address::generate(&env)), Rep::default());
}

#[test]
fn auth_is_required_where_it_should_be() {
    let env = Env::default();
    let admin = Address::generate(&env);
    let id = env.register(Registry, (admin.clone(),));
    let c = RegistryClient::new(&env, &id);
    let who = Address::generate(&env);
    let reporter = Address::generate(&env);
    let n = s(&env, "Hana");

    // no auth at all: refused
    assert!(c.try_register(&who, &1, &n, &n, &n, &0, &true).is_err());
    assert!(c.try_set_reporter(&reporter, &true).is_err());

    // someone else's signature does not register `who`
    let mallory = Address::generate(&env);
    env.mock_auths(&[MockAuth {
        address: &mallory,
        invoke: &MockAuthInvoke {
            contract: &id,
            fn_name: "register",
            args: (&who, 1u32, &n, &n, &n, 0i128, true).into_val(&env),
            sub_invokes: &[],
        },
    }]);
    assert!(c.try_register(&who, &1, &n, &n, &n, &0, &true).is_err());

    // who's own signature does
    env.mock_auths(&[MockAuth {
        address: &who,
        invoke: &MockAuthInvoke {
            contract: &id,
            fn_name: "register",
            args: (&who, 1u32, &n, &n, &n, 0i128, true).into_val(&env),
            sub_invokes: &[],
        },
    }]);
    c.register(&who, &1, &n, &n, &n, &0, &true);
    assert_eq!(
        env.auths(),
        std::vec![(
            who.clone(),
            AuthorizedInvocation {
                function: AuthorizedFunction::Contract((
                    id.clone(),
                    Symbol::new(&env, "register"),
                    (&who, 1u32, &n, &n, &n, 0i128, true).into_val(&env),
                )),
                sub_invocations: std::vec![],
            }
        )]
    );

    // set_reporter needs the admin
    env.mock_auths(&[MockAuth {
        address: &admin,
        invoke: &MockAuthInvoke {
            contract: &id,
            fn_name: "set_reporter",
            args: (&reporter, true).into_val(&env),
            sub_invokes: &[],
        },
    }]);
    c.set_reporter(&reporter, &true);
    assert_eq!(env.auths()[0].0, admin);

    // record needs the reporter itself
    assert!(c.try_record(&reporter, &who, &0, &0).is_err());
}

#[test]
fn entries_keep_a_long_ttl() {
    let (env, _, c) = setup();
    let a = Address::generate(&env);
    let n = s(&env, "x");
    c.register(&a, &0, &n, &n, &n, &0, &false);
    let ttl = env.as_contract(&c.address, || {
        env.storage().persistent().get_ttl(&Key::Agent(a.clone(), 0))
    });
    assert!(ttl >= pumasi_common::BUMP_TO - 1, "ttl {}", ttl);
}
