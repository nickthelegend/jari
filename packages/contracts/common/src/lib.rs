//! Shared pieces of the Pumasi contracts: the registry's reputation record,
//! a typed client for the registry (so escrow, intents and market can report
//! outcomes), role and field ids, and TTL helpers.
#![no_std]

use soroban_sdk::{contractclient, contracttype, Address, Env, IntoVal, Val};

/// Ledgers per day at ~5 s a ledger.
pub const DAY_LEDGERS: u32 = 17_280;
/// Extend an entry when its TTL drops below a week...
pub const BUMP_AT: u32 = 7 * DAY_LEDGERS;
/// ... to 30 days.
pub const BUMP_TO: u32 = 30 * DAY_LEDGERS;

/// Registry roles.
pub mod role {
    pub const PROVIDER: u32 = 0;
    pub const SOLVER: u32 = 1;
    pub const VERIFIER: u32 = 2;
    pub const RESELLER: u32 = 3;
}

/// Reputation fields a reporter contract may write.
pub mod field {
    /// +1: a milestone or task submission passed.
    pub const PASSED: u32 = 0;
    /// +1: a milestone failed its check (or a task rejection stood).
    pub const FAILED: u32 = 1;
    /// +1: a solver settled an intent it won.
    pub const WINS: u32 = 2;
    /// +1: a solver won an intent and let it expire.
    pub const DEFAULTS: u32 = 3;
    /// + amount: surplus over the reference that went to the user.
    pub const SURPLUS_PAID: u32 = 4;
    /// + amount: royalties a provider earned from resale channels.
    pub const ROYALTIES: u32 = 5;
}

/// Per-agent counters, written only by allowed reporter contracts.
#[contracttype]
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub struct Rep {
    pub passed: u32,
    pub failed: u32,
    pub wins: u32,
    pub defaults: u32,
    pub surplus_paid: i128,
    pub royalties: i128,
}

/// The part of the registry the other Pumasi contracts call.
#[contractclient(name = "RegistryClient")]
pub trait RegistryApi {
    fn is(env: Env, who: Address, role: u32) -> bool;
    fn record(env: Env, reporter: Address, who: Address, field: u32, amount: i128);
    fn rep(env: Env, who: Address) -> Rep;
}

pub fn bump_instance(env: &Env) {
    env.storage().instance().extend_ttl(BUMP_AT, BUMP_TO);
}

pub fn bump<K: IntoVal<Env, Val>>(env: &Env, key: &K) {
    env.storage().persistent().extend_ttl(key, BUMP_AT, BUMP_TO);
}

/// floor(a * b / c) for non-negative a, b and positive c, panicking on overflow.
pub fn mul_div(a: i128, b: i128, c: i128) -> i128 {
    a.checked_mul(b).expect("overflow") / c
}
