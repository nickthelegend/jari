//! Pumasi registry: an open, on-chain list of agents by role, and the
//! reputation counters the other Pumasi contracts write.
//!
//! Anyone registers themselves under a role (0 Provider, 1 Solver,
//! 2 Verifier, 3 Reseller); re-registering updates the entry in place and
//! keeps its place in `list(role)`. Team-run agents set `run_by_team` so the
//! UI and README can label them. Reputation (`rep`) is written only by
//! contracts the admin allowed with `set_reporter` (escrow, intents, market).
#![no_std]

use pumasi_common::{bump, bump_instance, field, Rep};
use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error, Address,
    Env, String, Vec,
};

/// At most this many agents per role, so `list` stays cheap to read.
pub const MAX_PER_ROLE: u32 = 200;
/// Longest name / endpoint / model string, in bytes.
pub const MAX_TEXT: u32 = 200;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// role is not 0 Provider, 1 Solver, 2 Verifier or 3 Reseller.
    BadRole = 1,
    /// record() from a contract the admin has not allowed.
    NotReporter = 2,
    /// record() field is not 0..=5.
    BadField = 3,
    /// Negative price, or a negative amount for surplus_paid / royalties.
    NegativeAmount = 4,
    /// MAX_PER_ROLE agents already registered under this role.
    RoleFull = 5,
    /// name, endpoint or model longer than MAX_TEXT bytes, or an empty name.
    BadText = 6,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AgentInfo {
    pub who: Address,
    pub role: u32,
    pub name: String,
    pub endpoint: String,
    pub model: String,
    /// Price per call in the provider's token units (7 decimals); 0 if not priced.
    pub price: i128,
    pub run_by_team: bool,
    pub registered_at: u64,
    pub updated_at: u64,
}

#[contracttype]
#[derive(Clone)]
enum Key {
    Admin,
    Reporter(Address),
    Agent(Address, u32),
    List(u32),
    Rep(Address),
}

#[contractevent(topics = ["registry", "reporter"])]
pub struct ReporterSet {
    #[topic]
    pub contract: Address,
    pub allowed: bool,
}

#[contractevent(topics = ["registry", "register"])]
pub struct Registered {
    #[topic]
    pub who: Address,
    #[topic]
    pub role: u32,
    pub name: String,
    pub endpoint: String,
    pub model: String,
    pub price: i128,
    pub run_by_team: bool,
    /// true when this call updated an existing entry.
    pub updated: bool,
}

#[contractevent(topics = ["registry", "record"])]
pub struct Recorded {
    #[topic]
    pub who: Address,
    pub reporter: Address,
    pub field: u32,
    pub amount: i128,
    pub passed: u32,
    pub failed: u32,
    pub wins: u32,
    pub defaults: u32,
    pub surplus_paid: i128,
    pub royalties: i128,
}

#[contract]
pub struct Registry;

fn check_text(env: &Env, s: &String, allow_empty: bool) {
    if s.len() > MAX_TEXT || (!allow_empty && s.len() == 0) {
        panic_with_error!(env, Error::BadText);
    }
}

#[contractimpl]
impl Registry {
    pub fn __constructor(env: Env, admin: Address) {
        env.storage().instance().set(&Key::Admin, &admin);
        bump_instance(&env);
    }

    pub fn admin(env: Env) -> Address {
        env.storage().instance().get(&Key::Admin).unwrap()
    }

    /// Admin only: allow (or stop) a contract writing reputation.
    pub fn set_reporter(env: Env, contract: Address, allowed: bool) {
        let admin: Address = env.storage().instance().get(&Key::Admin).unwrap();
        admin.require_auth();
        let key = Key::Reporter(contract.clone());
        if allowed {
            env.storage().persistent().set(&key, &true);
            bump(&env, &key);
        } else {
            env.storage().persistent().remove(&key);
        }
        bump_instance(&env);
        ReporterSet { contract, allowed }.publish(&env);
    }

    pub fn is_reporter(env: Env, contract: Address) -> bool {
        env.storage().persistent().has(&Key::Reporter(contract))
    }

    /// Register `who` under `role`, or update its entry. `list(role)` keeps
    /// first-registration order and never holds duplicates.
    pub fn register(
        env: Env,
        who: Address,
        role: u32,
        name: String,
        endpoint: String,
        model: String,
        price: i128,
        run_by_team: bool,
    ) -> Result<(), Error> {
        who.require_auth();
        if role > 3 {
            return Err(Error::BadRole);
        }
        if price < 0 {
            return Err(Error::NegativeAmount);
        }
        check_text(&env, &name, false);
        check_text(&env, &endpoint, true);
        check_text(&env, &model, true);
        let now = env.ledger().timestamp();
        let key = Key::Agent(who.clone(), role);
        let prev: Option<AgentInfo> = env.storage().persistent().get(&key);
        let updated = prev.is_some();
        let registered_at = match &prev {
            Some(p) => p.registered_at,
            None => {
                let lkey = Key::List(role);
                let mut list: Vec<Address> =
                    env.storage().persistent().get(&lkey).unwrap_or(Vec::new(&env));
                if list.len() >= MAX_PER_ROLE {
                    return Err(Error::RoleFull);
                }
                list.push_back(who.clone());
                env.storage().persistent().set(&lkey, &list);
                bump(&env, &lkey);
                now
            }
        };
        let info = AgentInfo {
            who: who.clone(),
            role,
            name: name.clone(),
            endpoint: endpoint.clone(),
            model: model.clone(),
            price,
            run_by_team,
            registered_at,
            updated_at: now,
        };
        env.storage().persistent().set(&key, &info);
        bump(&env, &key);
        bump_instance(&env);
        Registered { who, role, name, endpoint, model, price, run_by_team, updated }.publish(&env);
        Ok(())
    }

    pub fn get(env: Env, who: Address, role: u32) -> Option<AgentInfo> {
        env.storage().persistent().get(&Key::Agent(who, role))
    }

    pub fn is(env: Env, who: Address, role: u32) -> bool {
        env.storage().persistent().has(&Key::Agent(who, role))
    }

    pub fn list(env: Env, role: u32) -> Vec<Address> {
        env.storage().persistent().get(&Key::List(role)).unwrap_or(Vec::new(&env))
    }

    /// Reporter contracts only. Fields 0 passed, 1 failed, 2 wins, 3 defaults
    /// add 1 (amount ignored); 4 surplus_paid and 5 royalties add `amount`.
    pub fn record(
        env: Env,
        reporter: Address,
        who: Address,
        field: u32,
        amount: i128,
    ) -> Result<(), Error> {
        reporter.require_auth();
        if !env.storage().persistent().has(&Key::Reporter(reporter.clone())) {
            return Err(Error::NotReporter);
        }
        let key = Key::Rep(who.clone());
        let mut r: Rep = env.storage().persistent().get(&key).unwrap_or_default();
        match field {
            field::PASSED => r.passed += 1,
            field::FAILED => r.failed += 1,
            field::WINS => r.wins += 1,
            field::DEFAULTS => r.defaults += 1,
            field::SURPLUS_PAID | field::ROYALTIES => {
                if amount < 0 {
                    return Err(Error::NegativeAmount);
                }
                if field == field::SURPLUS_PAID {
                    r.surplus_paid += amount;
                } else {
                    r.royalties += amount;
                }
            }
            _ => return Err(Error::BadField),
        }
        env.storage().persistent().set(&key, &r);
        bump(&env, &key);
        bump_instance(&env);
        Recorded {
            who,
            reporter,
            field,
            amount,
            passed: r.passed,
            failed: r.failed,
            wins: r.wins,
            defaults: r.defaults,
            surplus_paid: r.surplus_paid,
            royalties: r.royalties,
        }
        .publish(&env);
        Ok(())
    }

    pub fn rep(env: Env, who: Address) -> Rep {
        env.storage().persistent().get(&Key::Rep(who)).unwrap_or_default()
    }
}

#[cfg(test)]
mod test;
