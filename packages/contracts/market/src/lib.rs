//! Pumasi market: subscription plans, wholesale resale with an on-chain
//! provider royalty, and one-way ed25519 session channels.
//!
//! * **Plans**: a provider lists price per period, calls per period, and
//!   on-chain resale flags (`resale`, `wholesale_per_call`, `royalty_bps`).
//! * **Subscriptions**: prepaid periods; the provider claims a period only
//!   once it has begun, with a delivery receipt hash; cancelling refunds the
//!   periods not yet begun.
//! * **Wholesale**: a registered reseller buys N calls of a resale-enabled
//!   plan (paid to the provider); the allocation is tracked on chain.
//! * **Channels**: the payer deposits once and signs cumulative commitments
//!   off chain; the payee settles any time. On a resale channel every settle
//!   consumes the reseller's wholesale calls and pays the provider's royalty
//!   in the same tx. A channel reselling a plan whose provider did not opt in
//!   is refused (`NotResellable`).
//!
//! ## Commitment message (what the payer signs with ed25519)
//!
//! ```text
//! msg = b"pumasi-ch1"                                  (10 bytes, ASCII)
//!    || ScVal XDR of this market contract's Address    (Address::to_xdr; 40 bytes for a contract)
//!    || channel id     u64 big-endian                  (8 bytes)
//!    || cumulative     i128 big-endian, two's complement (16 bytes)
//!    || calls          u32 big-endian                  (4 bytes)
//! ```
//!
//! In TypeScript: `Buffer.concat([Buffer.from("pumasi-ch1"),
//! Address.fromString(marketId).toScVal().toXDR(), u64be(ch), i128be(cumulative),
//! u32be(calls)])`. `commitment_message(ch, cumulative, calls)` returns the
//! same bytes from the contract, and `market/test-vectors.json` holds fixed
//! vectors (key, message, signature) both sides assert.
#![no_std]

use pumasi_common::{bump, bump_instance, field, role, RegistryClient};
use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token, xdr::ToXdr,
    Address, Bytes, BytesN, Env, Map, String,
};

pub const DOMAIN: &[u8; 10] = b"pumasi-ch1";
pub const MAX_PERIODS: u32 = 52;
/// Longest refund wait a channel may set: 30 days.
pub const MAX_REFUND_WAIT: u64 = 30 * 86_400;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    NotFound = 1,
    /// A price, deposit, amount or call count is out of range.
    BadAmount = 2,
    /// calls_per_period or period_secs is 0, royalty_bps > 10000, or the name is empty / too long.
    BadPlan = 3,
    /// periods must be 1..=52.
    BadPeriods = 4,
    NotProvider = 5,
    NotSubscriber = 6,
    /// period >= the subscription's (remaining) periods.
    BadPeriod = 7,
    PeriodNotStarted = 8,
    AlreadyClaimed = 9,
    /// The subscription was already cancelled.
    NotActive = 10,
    /// The plan's provider did not opt in to resale.
    NotResellable = 11,
    /// buy_wholesale() by an address not registered as a Reseller (role 3).
    NotReseller = 12,
    /// A plan channel must use the plan's token.
    TokenMismatch = 13,
    NotPayee = 14,
    NotPayer = 15,
    /// The channel is closed (settled and refunded).
    ChannelClosed = 16,
    /// cumulative or calls went down.
    Stale = 17,
    /// cumulative > deposit.
    OverDeposit = 18,
    /// cumulative > calls * price_per_call.
    OverPrice = 19,
    /// The reseller has fewer wholesale calls left than this settle consumes.
    AllocationExhausted = 20,
    /// top_up()/close_start() on a channel that is already closing.
    Closing = 21,
    /// finalize() on a channel that is not closing.
    NotClosing = 22,
    /// finalize() before closing_at.
    TooEarly = 23,
    /// refund_wait > 30 days.
    BadWait = 24,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Plan {
    pub id: u64,
    pub provider: Address,
    pub token: Address,
    pub name: String,
    pub calls_per_period: u32,
    pub price_per_period: i128,
    pub period_secs: u64,
    pub resale: bool,
    pub wholesale_per_call: i128,
    pub royalty_bps: u32,
    pub created_at: u64,
    /// Totals for the UI.
    pub subscribers: u32,
    pub wholesale_calls_sold: u32,
    pub royalties_paid: i128,
}

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum SubStatus {
    Active = 0,
    Cancelled = 1,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Sub {
    pub id: u64,
    pub plan: u64,
    pub subscriber: Address,
    pub provider: Address,
    pub token: Address,
    /// Periods paid for (after a cancel: the periods that had begun).
    pub periods: u32,
    pub start: u64,
    pub price_per_period: i128,
    pub period_secs: u64,
    pub status: SubStatus,
    /// period -> delivery receipt hash, for every claimed period.
    pub claimed: Map<u32, BytesN<32>>,
    pub paid: i128,
    pub refunded: i128,
    pub created_at: u64,
}

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum ChannelStatus {
    Open = 0,
    /// close_start() ran; the payee may still settle until finalize().
    Closing = 1,
    Closed = 2,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Channel {
    pub id: u64,
    pub payer: Address,
    pub payee: Address,
    pub token: Address,
    pub deposit: i128,
    /// ed25519 public key that signs commitments.
    pub commit_key: BytesN<32>,
    pub plan: Option<u64>,
    pub price_per_call: i128,
    pub refund_wait: u64,
    /// Cumulative amount paid out so far.
    pub settled: i128,
    /// Cumulative calls settled so far.
    pub calls: u32,
    pub status: ChannelStatus,
    pub closing_at: u64,
    /// true when the payee resells someone else's plan.
    pub resale: bool,
    /// The plan's provider (royalty recipient) on a resale channel.
    pub provider: Option<Address>,
    pub royalty_bps: u32,
    pub royalties_paid: i128,
    pub refunded: i128,
    pub created_at: u64,
}

#[contracttype]
#[derive(Clone)]
enum Key {
    Admin,
    Registry,
    NextPlan,
    Plan(u64),
    NextSub,
    Sub(u64),
    NextChannel,
    Channel(u64),
    Alloc(Address, u64),
}

#[contractevent(topics = ["plan", "list"])]
pub struct PlanListed {
    #[topic]
    pub id: u64,
    pub provider: Address,
    pub token: Address,
    pub name: String,
    pub calls_per_period: u32,
    pub price_per_period: i128,
    pub period_secs: u64,
    pub resale: bool,
    pub wholesale_per_call: i128,
    pub royalty_bps: u32,
}

#[contractevent(topics = ["sub", "start"])]
pub struct Subscribed {
    #[topic]
    pub id: u64,
    pub plan: u64,
    pub subscriber: Address,
    pub periods: u32,
    pub paid: i128,
    pub start: u64,
}

#[contractevent(topics = ["sub", "claim"])]
pub struct PeriodClaimed {
    #[topic]
    pub id: u64,
    pub plan: u64,
    pub period: u32,
    pub provider: Address,
    pub amount: i128,
    pub receipt_hash: BytesN<32>,
}

#[contractevent(topics = ["sub", "cancel"])]
pub struct SubCancelled {
    #[topic]
    pub id: u64,
    pub subscriber: Address,
    pub refunded: i128,
    pub periods_kept: u32,
}

#[contractevent(topics = ["resale", "buy"])]
pub struct WholesaleBought {
    #[topic]
    pub plan: u64,
    pub reseller: Address,
    pub provider: Address,
    pub calls: u32,
    pub paid: i128,
    pub allocation: u32,
}

#[contractevent(topics = ["channel", "open"])]
pub struct ChannelOpened {
    #[topic]
    pub id: u64,
    pub payer: Address,
    pub payee: Address,
    pub token: Address,
    pub deposit: i128,
    pub commit_key: BytesN<32>,
    pub plan: Option<u64>,
    pub price_per_call: i128,
    pub refund_wait: u64,
    pub resale: bool,
    pub royalty_bps: u32,
}

#[contractevent(topics = ["channel", "settle"])]
pub struct ChannelSettled {
    #[topic]
    pub id: u64,
    pub payee: Address,
    pub cumulative: i128,
    pub calls: u32,
    pub delta: i128,
    pub calls_delta: u32,
    /// Royalty paid to the plan's provider in this settle (0 on a direct channel).
    pub royalty: i128,
    pub to_payee: i128,
    /// The reseller's wholesale calls left after this settle (0 on a direct channel).
    pub allocation_left: u32,
}

#[contractevent(topics = ["channel", "topup"])]
pub struct ChannelToppedUp {
    #[topic]
    pub id: u64,
    pub amount: i128,
    pub deposit: i128,
}

#[contractevent(topics = ["channel", "closing"])]
pub struct ChannelClosing {
    #[topic]
    pub id: u64,
    pub payer: Address,
    pub closing_at: u64,
}

#[contractevent(topics = ["channel", "closed"])]
pub struct ChannelClosed {
    #[topic]
    pub id: u64,
    pub payer: Address,
    pub payee: Address,
    pub settled: i128,
    pub calls: u32,
    pub refunded: i128,
}

fn now(env: &Env) -> u64 {
    env.ledger().timestamp()
}

fn pay(env: &Env, token: &Address, to: &Address, amount: i128) {
    if amount > 0 {
        token::Client::new(env, token).transfer(&env.current_contract_address(), to, &amount);
    }
}

fn next_id(env: &Env, key: &Key) -> u64 {
    let id: u64 = env.storage().instance().get(key).unwrap_or(0);
    env.storage().instance().set(key, &(id + 1));
    id
}

fn registry(env: &Env) -> RegistryClient<'_> {
    let reg: Address = env.storage().instance().get(&Key::Registry).unwrap();
    RegistryClient::new(env, &reg)
}

fn get<T: soroban_sdk::TryFromVal<Env, soroban_sdk::Val>>(env: &Env, k: &Key) -> Result<T, Error> {
    env.storage().persistent().get(k).ok_or(Error::NotFound)
}

fn put<T: soroban_sdk::IntoVal<Env, soroban_sdk::Val>>(env: &Env, k: &Key, v: &T) {
    env.storage().persistent().set(k, v);
    bump(env, k);
    bump_instance(env);
}

fn alloc_of(env: &Env, reseller: &Address, plan: u64) -> u32 {
    env.storage().persistent().get(&Key::Alloc(reseller.clone(), plan)).unwrap_or(0)
}

/// The exact bytes a payer signs for (channel, cumulative, calls).
pub fn message(env: &Env, ch: u64, cumulative: i128, calls: u32) -> Bytes {
    let mut msg = Bytes::from_array(env, DOMAIN);
    msg.append(&env.current_contract_address().to_xdr(env));
    msg.extend_from_array(&ch.to_be_bytes());
    msg.extend_from_array(&cumulative.to_be_bytes());
    msg.extend_from_array(&calls.to_be_bytes());
    msg
}

/// Verify a commitment and pay out the increase. Shared by settle and close.
fn apply_settle(
    env: &Env,
    c: &mut Channel,
    payee: &Address,
    cumulative: i128,
    calls: u32,
    sig: &BytesN<64>,
) -> Result<(), Error> {
    if *payee != c.payee {
        return Err(Error::NotPayee);
    }
    if c.status == ChannelStatus::Closed {
        return Err(Error::ChannelClosed);
    }
    if cumulative < c.settled || calls < c.calls {
        return Err(Error::Stale);
    }
    if cumulative > c.deposit {
        return Err(Error::OverDeposit);
    }
    if cumulative > (calls as i128) * c.price_per_call {
        return Err(Error::OverPrice);
    }
    // traps (host crypto error) on a bad signature
    env.crypto().ed25519_verify(&c.commit_key, &message(env, c.id, cumulative, calls), sig);
    let delta = cumulative - c.settled;
    let calls_delta = calls - c.calls;
    let mut royalty: i128 = 0;
    let mut allocation_left: u32 = 0;
    if c.resale {
        let plan_id = c.plan.unwrap();
        let k = Key::Alloc(payee.clone(), plan_id);
        let alloc = alloc_of(env, payee, plan_id);
        if alloc < calls_delta {
            return Err(Error::AllocationExhausted);
        }
        allocation_left = alloc - calls_delta;
        env.storage().persistent().set(&k, &allocation_left);
        bump(env, &k);
        royalty = delta * c.royalty_bps as i128 / 10_000;
        let provider = c.provider.clone().unwrap();
        pay(env, &c.token, &provider, royalty);
        registry(env).record(&env.current_contract_address(), &provider, &field::ROYALTIES, &royalty);
        let pk = Key::Plan(plan_id);
        let mut plan: Plan = get(env, &pk)?;
        plan.royalties_paid += royalty;
        put(env, &pk, &plan);
        c.royalties_paid += royalty;
    }
    let to_payee = delta - royalty;
    pay(env, &c.token, payee, to_payee);
    c.settled = cumulative;
    c.calls = calls;
    ChannelSettled {
        id: c.id,
        payee: payee.clone(),
        cumulative,
        calls,
        delta,
        calls_delta,
        royalty,
        to_payee,
        allocation_left,
    }
    .publish(env);
    Ok(())
}

fn close_out(env: &Env, c: &mut Channel) {
    let rest = c.deposit - c.settled;
    pay(env, &c.token, &c.payer, rest);
    c.refunded = rest;
    c.status = ChannelStatus::Closed;
    ChannelClosed {
        id: c.id,
        payer: c.payer.clone(),
        payee: c.payee.clone(),
        settled: c.settled,
        calls: c.calls,
        refunded: rest,
    }
    .publish(env);
}

#[contract]
pub struct Market;

#[contractimpl]
impl Market {
    pub fn __constructor(env: Env, admin: Address, registry: Address) {
        env.storage().instance().set(&Key::Admin, &admin);
        env.storage().instance().set(&Key::Registry, &registry);
        bump_instance(&env);
    }

    pub fn admin(env: Env) -> Address {
        env.storage().instance().get(&Key::Admin).unwrap()
    }

    pub fn registry(env: Env) -> Address {
        env.storage().instance().get(&Key::Registry).unwrap()
    }

    // ============================================================== plans

    pub fn list_plan(
        env: Env,
        provider: Address,
        token: Address,
        name: String,
        calls_per_period: u32,
        price_per_period: i128,
        period_secs: u64,
        resale: bool,
        wholesale_per_call: i128,
        royalty_bps: u32,
    ) -> Result<u64, Error> {
        provider.require_auth();
        if price_per_period <= 0 || wholesale_per_call < 0 || (resale && wholesale_per_call == 0) {
            return Err(Error::BadAmount);
        }
        if calls_per_period == 0
            || period_secs == 0
            || royalty_bps > 10_000
            || name.len() == 0
            || name.len() > 100
        {
            return Err(Error::BadPlan);
        }
        let id = next_id(&env, &Key::NextPlan);
        let plan = Plan {
            id,
            provider: provider.clone(),
            token: token.clone(),
            name: name.clone(),
            calls_per_period,
            price_per_period,
            period_secs,
            resale,
            wholesale_per_call,
            royalty_bps,
            created_at: now(&env),
            subscribers: 0,
            wholesale_calls_sold: 0,
            royalties_paid: 0,
        };
        put(&env, &Key::Plan(id), &plan);
        PlanListed {
            id,
            provider,
            token,
            name,
            calls_per_period,
            price_per_period,
            period_secs,
            resale,
            wholesale_per_call,
            royalty_bps,
        }
        .publish(&env);
        Ok(id)
    }

    pub fn plan(env: Env, id: u64) -> Result<Plan, Error> {
        get(&env, &Key::Plan(id))
    }

    pub fn plan_count(env: Env) -> u64 {
        env.storage().instance().get(&Key::NextPlan).unwrap_or(0)
    }

    // ============================================================== subscriptions

    /// Prepay `periods` periods; period i starts at `start + i * period_secs`.
    pub fn subscribe(env: Env, subscriber: Address, plan: u64, periods: u32) -> Result<u64, Error> {
        subscriber.require_auth();
        let pk = Key::Plan(plan);
        let mut p: Plan = get(&env, &pk)?;
        if periods == 0 || periods > MAX_PERIODS {
            return Err(Error::BadPeriods);
        }
        let paid = p.price_per_period * periods as i128;
        token::Client::new(&env, &p.token).transfer(&subscriber, &env.current_contract_address(), &paid);
        let id = next_id(&env, &Key::NextSub);
        let start = now(&env);
        let s = Sub {
            id,
            plan,
            subscriber: subscriber.clone(),
            provider: p.provider.clone(),
            token: p.token.clone(),
            periods,
            start,
            price_per_period: p.price_per_period,
            period_secs: p.period_secs,
            status: SubStatus::Active,
            claimed: Map::new(&env),
            paid,
            refunded: 0,
            created_at: start,
        };
        put(&env, &Key::Sub(id), &s);
        p.subscribers += 1;
        put(&env, &pk, &p);
        Subscribed { id, plan, subscriber, periods, paid, start }.publish(&env);
        Ok(id)
    }

    /// The provider claims one begun period, once, with a delivery receipt hash.
    pub fn claim_period(
        env: Env,
        provider: Address,
        sub: u64,
        period: u32,
        receipt_hash: BytesN<32>,
    ) -> Result<(), Error> {
        provider.require_auth();
        let k = Key::Sub(sub);
        let mut s: Sub = get(&env, &k)?;
        if provider != s.provider {
            return Err(Error::NotProvider);
        }
        if period >= s.periods {
            return Err(Error::BadPeriod);
        }
        if now(&env) < s.start + period as u64 * s.period_secs {
            return Err(Error::PeriodNotStarted);
        }
        if s.claimed.contains_key(period) {
            return Err(Error::AlreadyClaimed);
        }
        pay(&env, &s.token, &provider, s.price_per_period);
        s.claimed.set(period, receipt_hash.clone());
        put(&env, &k, &s);
        PeriodClaimed { id: sub, plan: s.plan, period, provider, amount: s.price_per_period, receipt_hash }
            .publish(&env);
        Ok(())
    }

    /// Refund the periods that have not begun; begun periods stay claimable.
    pub fn cancel_sub(env: Env, subscriber: Address, sub: u64) -> Result<i128, Error> {
        subscriber.require_auth();
        let k = Key::Sub(sub);
        let mut s: Sub = get(&env, &k)?;
        if subscriber != s.subscriber {
            return Err(Error::NotSubscriber);
        }
        if s.status != SubStatus::Active {
            return Err(Error::NotActive);
        }
        let begun_u64 = (now(&env) - s.start) / s.period_secs + 1;
        let begun = if begun_u64 > s.periods as u64 { s.periods } else { begun_u64 as u32 };
        let refund = (s.periods - begun) as i128 * s.price_per_period;
        pay(&env, &s.token, &subscriber, refund);
        s.periods = begun;
        s.refunded = refund;
        s.status = SubStatus::Cancelled;
        put(&env, &k, &s);
        SubCancelled { id: sub, subscriber, refunded: refund, periods_kept: begun }.publish(&env);
        Ok(refund)
    }

    pub fn sub(env: Env, id: u64) -> Result<Sub, Error> {
        get(&env, &Key::Sub(id))
    }

    pub fn sub_count(env: Env) -> u64 {
        env.storage().instance().get(&Key::NextSub).unwrap_or(0)
    }

    // ============================================================== wholesale

    /// A registered reseller buys `calls` of a resale-enabled plan; the
    /// provider is paid `wholesale_per_call * calls` now.
    pub fn buy_wholesale(env: Env, reseller: Address, plan: u64, calls: u32) -> Result<u32, Error> {
        reseller.require_auth();
        let pk = Key::Plan(plan);
        let mut p: Plan = get(&env, &pk)?;
        if !p.resale {
            return Err(Error::NotResellable);
        }
        if !registry(&env).is(&reseller, &role::RESELLER) {
            return Err(Error::NotReseller);
        }
        if calls == 0 {
            return Err(Error::BadAmount);
        }
        let paid = p.wholesale_per_call * calls as i128;
        token::Client::new(&env, &p.token).transfer(&reseller, &p.provider, &paid);
        let k = Key::Alloc(reseller.clone(), plan);
        let allocation = alloc_of(&env, &reseller, plan) + calls;
        env.storage().persistent().set(&k, &allocation);
        bump(&env, &k);
        p.wholesale_calls_sold += calls;
        put(&env, &pk, &p);
        WholesaleBought { plan, reseller, provider: p.provider.clone(), calls, paid, allocation }
            .publish(&env);
        Ok(allocation)
    }

    pub fn allocation(env: Env, reseller: Address, plan: u64) -> u32 {
        alloc_of(&env, &reseller, plan)
    }

    // ============================================================== channels

    /// Open a one-way channel and pull `deposit` from the payer. With a plan
    /// whose provider is not the payee, the plan must allow resale and the
    /// token must be the plan's.
    pub fn open_channel(
        env: Env,
        payer: Address,
        payee: Address,
        token: Address,
        deposit: i128,
        commit_key: BytesN<32>,
        plan: Option<u64>,
        price_per_call: i128,
        refund_wait: u64,
    ) -> Result<u64, Error> {
        payer.require_auth();
        if deposit <= 0 || price_per_call <= 0 {
            return Err(Error::BadAmount);
        }
        if refund_wait > MAX_REFUND_WAIT {
            return Err(Error::BadWait);
        }
        let (mut resale, mut provider, mut royalty_bps) = (false, None, 0u32);
        if let Some(pid) = plan {
            let p: Plan = get(&env, &Key::Plan(pid))?;
            if p.token != token {
                return Err(Error::TokenMismatch);
            }
            if payee != p.provider {
                if !p.resale {
                    return Err(Error::NotResellable);
                }
                resale = true;
                royalty_bps = p.royalty_bps;
                provider = Some(p.provider.clone());
            }
        }
        token::Client::new(&env, &token).transfer(&payer, &env.current_contract_address(), &deposit);
        let id = next_id(&env, &Key::NextChannel);
        let c = Channel {
            id,
            payer: payer.clone(),
            payee: payee.clone(),
            token: token.clone(),
            deposit,
            commit_key: commit_key.clone(),
            plan,
            price_per_call,
            refund_wait,
            settled: 0,
            calls: 0,
            status: ChannelStatus::Open,
            closing_at: 0,
            resale,
            provider,
            royalty_bps,
            royalties_paid: 0,
            refunded: 0,
            created_at: now(&env),
        };
        put(&env, &Key::Channel(id), &c);
        ChannelOpened {
            id,
            payer,
            payee,
            token,
            deposit,
            commit_key,
            plan,
            price_per_call,
            refund_wait,
            resale,
            royalty_bps,
        }
        .publish(&env);
        Ok(id)
    }

    /// The payee settles a signed cumulative commitment (allowed until
    /// finalize, including while closing).
    pub fn settle(
        env: Env,
        payee: Address,
        ch: u64,
        cumulative: i128,
        calls: u32,
        sig: BytesN<64>,
    ) -> Result<(), Error> {
        payee.require_auth();
        let k = Key::Channel(ch);
        let mut c: Channel = get(&env, &k)?;
        apply_settle(&env, &mut c, &payee, cumulative, calls, &sig)?;
        put(&env, &k, &c);
        Ok(())
    }

    /// Cooperative close: settle, refund the rest to the payer, Closed.
    pub fn close(
        env: Env,
        payee: Address,
        ch: u64,
        cumulative: i128,
        calls: u32,
        sig: BytesN<64>,
    ) -> Result<(), Error> {
        payee.require_auth();
        let k = Key::Channel(ch);
        let mut c: Channel = get(&env, &k)?;
        apply_settle(&env, &mut c, &payee, cumulative, calls, &sig)?;
        close_out(&env, &mut c);
        put(&env, &k, &c);
        Ok(())
    }

    /// The payer starts the refund wait: closing_at = now + refund_wait.
    pub fn close_start(env: Env, payer: Address, ch: u64) -> Result<u64, Error> {
        payer.require_auth();
        let k = Key::Channel(ch);
        let mut c: Channel = get(&env, &k)?;
        if payer != c.payer {
            return Err(Error::NotPayer);
        }
        match c.status {
            ChannelStatus::Closed => return Err(Error::ChannelClosed),
            ChannelStatus::Closing => return Err(Error::Closing),
            ChannelStatus::Open => {}
        }
        c.status = ChannelStatus::Closing;
        c.closing_at = now(&env) + c.refund_wait;
        put(&env, &k, &c);
        ChannelClosing { id: ch, payer, closing_at: c.closing_at }.publish(&env);
        Ok(c.closing_at)
    }

    /// Anyone, after closing_at: refund what was not settled to the payer.
    pub fn finalize(env: Env, ch: u64) -> Result<(), Error> {
        let k = Key::Channel(ch);
        let mut c: Channel = get(&env, &k)?;
        if c.status != ChannelStatus::Closing {
            return Err(Error::NotClosing);
        }
        if now(&env) < c.closing_at {
            return Err(Error::TooEarly);
        }
        close_out(&env, &mut c);
        put(&env, &k, &c);
        Ok(())
    }

    pub fn top_up(env: Env, payer: Address, ch: u64, amount: i128) -> Result<(), Error> {
        payer.require_auth();
        let k = Key::Channel(ch);
        let mut c: Channel = get(&env, &k)?;
        if payer != c.payer {
            return Err(Error::NotPayer);
        }
        match c.status {
            ChannelStatus::Closed => return Err(Error::ChannelClosed),
            ChannelStatus::Closing => return Err(Error::Closing),
            ChannelStatus::Open => {}
        }
        if amount <= 0 {
            return Err(Error::BadAmount);
        }
        token::Client::new(&env, &c.token).transfer(&payer, &env.current_contract_address(), &amount);
        c.deposit += amount;
        put(&env, &k, &c);
        ChannelToppedUp { id: ch, amount, deposit: c.deposit }.publish(&env);
        Ok(())
    }

    pub fn channel(env: Env, id: u64) -> Result<Channel, Error> {
        get(&env, &Key::Channel(id))
    }

    pub fn channel_count(env: Env) -> u64 {
        env.storage().instance().get(&Key::NextChannel).unwrap_or(0)
    }

    /// The exact bytes the payer signs for (ch, cumulative, calls) on this market.
    pub fn commitment_message(env: Env, ch: u64, cumulative: i128, calls: u32) -> Bytes {
        message(&env, ch, cumulative, calls)
    }
}

#[cfg(test)]
mod test;
