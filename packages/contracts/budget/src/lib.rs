//! Pumasi budget: one instance per owner + agent.
//!
//! The owner funds it and sets caps per UTC day, per provider per day and
//! per job kind per day (`job`, `swap`, `channel`, `sub`, `task`, `buy`; a
//! kind missing from the map is refused). The agent spends only through
//! `spend(kind, provider, amount, target, func, args)`: the caps are checked,
//! exactly one `token.transfer(budget -> target, amount)` is pre-authorised
//! with `authorize_as_current_contract`, and `target.func(args)` is invoked
//! with the budget as its buyer / user / payer (the agent builds `args` that
//! way). The target must pull exactly `amount`. Refunds from escrow, intents
//! and channels come back to the budget.
//!
//! `revoke` (owner, one tx) stops all spending, sends the whole balance to
//! the owner and calls `close_start` on every channel the budget opened; the
//! payee may still settle commitments signed before the revoke during the
//! refund wait, then `finalize` returns the rest here and `sweep` (anyone,
//! after revoke) sends it to the owner.
#![no_std]

use pumasi_common::{bump_instance, DAY_LEDGERS};
use soroban_sdk::{
    auth::{ContractContext, InvokerContractAuthEntry, SubContractInvocation},
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error,
    symbol_short, token, vec, Address, Env, IntoVal, Map, Symbol, TryFromVal, Val, Vec,
};

mod rules;
pub use rules::*;

pub const MAX_CHANNELS: u32 = 20;
/// Day counters live in temporary storage for three days.
const SPENT_TTL: u32 = 3 * DAY_LEDGERS;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// The owner revoked this budget: no more spending or funding.
    Revoked = 1,
    /// This spend would take today's total over caps.per_day.
    CapPerDay = 2,
    /// This spend would take today's total for this provider over caps.per_provider_day.
    CapPerProvider = 3,
    /// This spend would take today's total for this kind over caps.per_kind[kind].
    CapPerKind = 4,
    /// The kind is not in caps.per_kind.
    KindNotAllowed = 5,
    /// amount must be > 0.
    BadAmount = 6,
    /// A cap is negative.
    BadCaps = 7,
    /// The target is the token itself or the budget.
    BadTarget = 8,
    /// The target did not pull exactly `amount` from the budget.
    NotPulled = 9,
    /// sweep() before revoke().
    NotRevoked = 10,
    /// The budget already tracks MAX_CHANNELS open channels.
    TooManyChannels = 11,
    /// A `channel` spend whose target did not return a u64 channel id.
    BadReturn = 12,
    Paused = 13,
    Ended = 14,
    PerHire = 15,
    NotAllowed = 16,
    AskFirst = 17,
    BadRequest = 18,
    QueueFull = 19,
    NoPlan = 20,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Caps {
    pub per_day: i128,
    pub per_provider_day: i128,
    pub per_kind: Map<Symbol, i128>,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ChannelRef {
    /// The market contract that holds the channel.
    pub market: Address,
    pub id: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Status {
    pub owner: Address,
    pub agent: Address,
    pub token: Address,
    pub balance: i128,
    pub revoked: bool,
    pub paused: bool,
    /// Empty on general budgets, one entry on hiring budgets.
    pub rules: Vec<Rules>,
    /// Current UTC day (ledger timestamp / 86400).
    pub day: u64,
    pub spent_today: i128,
    pub caps: Caps,
    /// Channels opened through `spend(channel, ...)`.
    pub channels: Vec<ChannelRef>,
}

#[contracttype]
#[derive(Clone)]
enum Key {
    Owner,
    Agent,
    Token,
    Caps,
    Revoked,
    Paused,
    Rules,
    Venues,
    Requests,
    Next,
    Channels,
    Day(u64),
    Provider(u64, Address),
    Kind(u64, Symbol),
}

#[contractevent(topics = ["budget", "fund"])]
pub struct Funded {
    pub from: Address,
    pub amount: i128,
    pub balance: i128,
}

#[contractevent(topics = ["budget", "spend"])]
pub struct Spent {
    #[topic]
    pub kind: Symbol,
    pub provider: Address,
    pub amount: i128,
    pub target: Address,
    pub func: Symbol,
    pub day: u64,
    pub spent_today: i128,
    pub provider_today: i128,
    pub kind_today: i128,
    pub balance: i128,
    /// Channel id when kind == channel.
    pub channel: Option<u64>,
}

#[contractevent(topics = ["budget", "caps"])]
pub struct CapsSet {
    pub per_day: i128,
    pub per_provider_day: i128,
    pub per_kind: Map<Symbol, i128>,
}

#[contractevent(topics = ["budget", "revoke"])]
pub struct BudgetRevoked {
    pub owner: Address,
    /// Idle balance sent to the owner in this tx.
    pub returned: i128,
    /// Channels whose close_start succeeded.
    pub channels_closing: u32,
    /// Channels that were already closing or closed.
    pub channels_skipped: u32,
}

#[contractevent(topics = ["budget", "sweep"])]
pub struct Swept {
    pub owner: Address,
    pub amount: i128,
}

#[contractevent(topics = ["budget", "collect"])]
pub struct Collected {
    pub owner: Address,
    pub asset: Address,
    pub amount: i128,
}

fn this(env: &Env) -> Address {
    env.current_contract_address()
}

fn inst<T: TryFromVal<Env, Val>>(env: &Env, k: &Key) -> T {
    env.storage().instance().get(k).unwrap()
}

fn today(env: &Env) -> u64 {
    env.ledger().timestamp() / 86_400
}

fn spent(env: &Env, k: &Key) -> i128 {
    env.storage().temporary().get(k).unwrap_or(0)
}

fn add_spent(env: &Env, k: &Key, v: i128) {
    env.storage().temporary().set(k, &v);
    env.storage()
        .temporary()
        .extend_ttl(k, SPENT_TTL, SPENT_TTL);
}

fn balance(env: &Env) -> i128 {
    token::Client::new(env, &inst(env, &Key::Token)).balance(&this(env))
}

fn check_caps(caps: &Caps) -> bool {
    caps.per_day >= 0 && caps.per_provider_day >= 0 && caps.per_kind.values().iter().all(|v| v >= 0)
}

#[contract]
pub struct Budget;

#[contractimpl]
impl Budget {
    pub fn __constructor(
        env: Env,
        owner: Address,
        agent: Address,
        token: Address,
        caps: Caps,
        venues: Option<Venues>,
    ) {
        if !check_caps(&caps) || owner == agent {
            panic_with_error!(&env, Error::BadCaps);
        }
        let s = env.storage().instance();
        s.set(&Key::Paused, &false);
        s.set(&Key::Next, &0u64);
        s.set(&Key::Requests, &Vec::<Request>::new(&env));
        if let Some(v) = venues {
            s.set(&Key::Venues, &v);
            s.set(
                &Key::Rules,
                &Rules {
                    per_day: caps.per_day,
                    per_hire: caps.per_day,
                    ends: u64::MAX,
                    ask_above: caps.per_day,
                    allowed: Vec::new(&env),
                },
            );
        }
        s.set(&Key::Owner, &owner);
        s.set(&Key::Agent, &agent);
        s.set(&Key::Token, &token);
        s.set(&Key::Caps, &caps);
        s.set(&Key::Revoked, &false);
        s.set(&Key::Channels, &Vec::<ChannelRef>::new(&env));
        bump_instance(&env);
    }

    /// Anyone may add funds (usually the owner).
    pub fn fund(env: Env, from: Address, amount: i128) -> Result<(), Error> {
        from.require_auth();
        if inst::<bool>(&env, &Key::Revoked) {
            return Err(Error::Revoked);
        }
        if amount <= 0 {
            return Err(Error::BadAmount);
        }
        let token: Address = inst(&env, &Key::Token);
        token::Client::new(&env, &token).transfer(&from, &this(&env), &amount);
        bump_instance(&env);
        Funded {
            from,
            amount,
            balance: balance(&env),
        }
        .publish(&env);
        Ok(())
    }

    /// The agent spends `amount` on `target.func(args)` under the caps.
    pub fn spend(
        env: Env,
        kind: Symbol,
        provider: Address,
        amount: i128,
        target: Address,
        func: Symbol,
        args: Vec<Val>,
    ) -> Result<Val, Error> {
        let agent: Address = inst(&env, &Key::Agent);
        agent.require_auth();
        if env.storage().instance().has(&Key::Venues) {
            return Err(Error::BadTarget);
        }
        pay(env, kind, provider, amount, target, func, args)
    }

    pub fn set_caps(env: Env, caps: Caps) -> Result<(), Error> {
        let owner: Address = inst(&env, &Key::Owner);
        owner.require_auth();
        if env.storage().instance().has(&Key::Venues) {
            return Err(Error::BadTarget);
        }
        if !check_caps(&caps) {
            return Err(Error::BadCaps);
        }
        env.storage().instance().set(&Key::Caps, &caps);
        bump_instance(&env);
        CapsSet {
            per_day: caps.per_day,
            per_provider_day: caps.per_provider_day,
            per_kind: caps.per_kind,
        }
        .publish(&env);
        Ok(())
    }

    /// Owner, one tx: stop spending, send the whole balance to the owner, and
    /// start closing every channel the budget opened.
    pub fn revoke(env: Env) -> Result<i128, Error> {
        let owner: Address = inst(&env, &Key::Owner);
        owner.require_auth();
        if inst::<bool>(&env, &Key::Revoked) {
            return Err(Error::Revoked);
        }
        env.storage().instance().set(&Key::Revoked, &true);
        let token: Address = inst(&env, &Key::Token);
        let returned = balance(&env);
        if returned > 0 {
            token::Client::new(&env, &token).transfer(&this(&env), &owner, &returned);
        }
        let (mut closing, mut skipped) = (0u32, 0u32);
        let me = this(&env);
        for c in inst::<Vec<ChannelRef>>(&env, &Key::Channels).iter() {
            // the budget is the channel's payer and the direct caller: no extra auth
            let r = env.try_invoke_contract::<Val, soroban_sdk::Error>(
                &c.market,
                &Symbol::new(&env, "close_start"),
                vec![&env, me.into_val(&env), c.id.into_val(&env)],
            );
            if matches!(r, Ok(Ok(_))) {
                closing += 1;
            } else {
                skipped += 1;
            }
        }
        bump_instance(&env);
        BudgetRevoked {
            owner,
            returned,
            channels_closing: closing,
            channels_skipped: skipped,
        }
        .publish(&env);
        Ok(returned)
    }

    /// Anyone, after revoke: send what came back (refunds) to the owner.
    pub fn sweep(env: Env) -> Result<i128, Error> {
        if !inst::<bool>(&env, &Key::Revoked) {
            return Err(Error::NotRevoked);
        }
        let owner: Address = inst(&env, &Key::Owner);
        let token: Address = inst(&env, &Key::Token);
        let amount = balance(&env);
        if amount > 0 {
            token::Client::new(&env, &token).transfer(&this(&env), &owner, &amount);
        }
        bump_instance(&env);
        Swept { owner, amount }.publish(&env);
        Ok(amount)
    }

    /// The owner takes out any asset other than the budget token, at any time:
    /// swap output and yield paid back to the budget belong to the owner. The
    /// budget token itself only moves through `spend`, `revoke` and `sweep`.
    pub fn collect(env: Env, asset: Address) -> Result<i128, Error> {
        let owner: Address = inst(&env, &Key::Owner);
        owner.require_auth();
        let token: Address = inst(&env, &Key::Token);
        if asset == token || asset == this(&env) {
            return Err(Error::BadTarget);
        }
        let client = token::Client::new(&env, &asset);
        let amount = client.balance(&this(&env));
        if amount > 0 {
            client.transfer(&this(&env), &owner, &amount);
        }
        bump_instance(&env);
        Collected {
            owner,
            asset,
            amount,
        }
        .publish(&env);
        Ok(amount)
    }

    pub fn status(env: Env) -> Status {
        let day = today(&env);
        Status {
            owner: inst(&env, &Key::Owner),
            agent: inst(&env, &Key::Agent),
            token: inst(&env, &Key::Token),
            balance: balance(&env),
            rules: match Self::my_rules(env.clone()) { Some(r) => vec![&env, r], None => Vec::new(&env) },
            paused: inst(&env, &Key::Paused),
            revoked: inst(&env, &Key::Revoked),
            day,
            spent_today: spent(&env, &Key::Day(day)),
            caps: inst(&env, &Key::Caps),
            channels: inst(&env, &Key::Channels),
        }
    }

    /// Spent today with `provider`.
    pub fn spent_by(env: Env, provider: Address) -> i128 {
        spent(&env, &Key::Provider(today(&env), provider))
    }

    /// Spent today on `kind`.
    pub fn spent_on(env: Env, kind: Symbol) -> i128 {
        spent(&env, &Key::Kind(today(&env), kind))
    }

    pub fn is_revoked(env: Env) -> bool {
        inst(&env, &Key::Revoked)
    }
}

fn pay(
    env: Env,
    kind: Symbol,
    provider: Address,
    amount: i128,
    target: Address,
    func: Symbol,
    args: Vec<Val>,
) -> Result<Val, Error> {
    if inst::<bool>(&env, &Key::Paused) {
        return Err(Error::Paused);
    }
    if inst::<bool>(&env, &Key::Revoked) {
        return Err(Error::Revoked);
    }
    if amount <= 0 {
        return Err(Error::BadAmount);
    }
    let token: Address = inst(&env, &Key::Token);
    let me = this(&env);
    if target == token || target == me {
        return Err(Error::BadTarget);
    }
    let caps: Caps = inst(&env, &Key::Caps);
    let kind_cap = caps
        .per_kind
        .get(kind.clone())
        .ok_or(Error::KindNotAllowed)?;
    let day = today(&env);
    let (kd, kp, kk) = (
        Key::Day(day),
        Key::Provider(day, provider.clone()),
        Key::Kind(day, kind.clone()),
    );
    let spent_today = spent(&env, &kd) + amount;
    let provider_today = spent(&env, &kp) + amount;
    let kind_today = spent(&env, &kk) + amount;
    if spent_today > caps.per_day {
        return Err(Error::CapPerDay);
    }
    if provider_today > caps.per_provider_day {
        return Err(Error::CapPerProvider);
    }
    if kind_today > kind_cap {
        return Err(Error::CapPerKind);
    }

    let before = balance(&env);
    env.authorize_as_current_contract(vec![
        &env,
        InvokerContractAuthEntry::Contract(SubContractInvocation {
            context: ContractContext {
                contract: token.clone(),
                fn_name: symbol_short!("transfer"),
                args: (me.clone(), target.clone(), amount).into_val(&env),
            },
            sub_invocations: Vec::new(&env),
        }),
    ]);
    let res: Val = env.invoke_contract(&target, &func, args);
    let after = balance(&env);
    if before - after != amount {
        return Err(Error::NotPulled);
    }

    let mut channel = None;
    if kind == symbol_short!("channel") {
        let id = u64::try_from_val(&env, &res).map_err(|_| Error::BadReturn)?;
        let mut chans: Vec<ChannelRef> = inst(&env, &Key::Channels);
        if chans.len() >= MAX_CHANNELS {
            return Err(Error::TooManyChannels);
        }
        chans.push_back(ChannelRef {
            market: target.clone(),
            id,
        });
        env.storage().instance().set(&Key::Channels, &chans);
        channel = Some(id);
    }
    add_spent(&env, &kd, spent_today);
    add_spent(&env, &kp, provider_today);
    add_spent(&env, &kk, kind_today);
    bump_instance(&env);
    Spent {
        kind,
        provider,
        amount,
        target,
        func,
        day,
        spent_today,
        provider_today,
        kind_today,
        balance: after,
        channel,
    }
    .publish(&env);
    Ok(res)
}

#[cfg(test)]
mod test;
