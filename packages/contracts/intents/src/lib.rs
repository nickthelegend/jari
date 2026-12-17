//! Pumasi intents: solver jobs paid only from surplus the chain measures.
//!
//! **Swap intent.** The user escrows `amount_in` and signs a floor
//! (`signed_min`, the Horizon strict-send quote at intent time, whose JSON
//! hashes to `quote_hash`) plus a reference path. Registered solvers bid a
//! `promised_out` during the bid window; the best bid wins. In `settle` the
//! contract first asks the Soroswap router for `router_get_amounts_out` on
//! the reference path, before touching any pool, and takes
//! `reference = max(quote, signed_min)`. It then executes the winner's legs
//! itself (each leg is an amount and a list of Soroswap pairs; the contract
//! transfers into each pair and calls `swap`), measures `delivered` from its
//! own balance, and requires `delivered >= reference` and
//! `delivered >= promised_out`. The surplus over the reference is split:
//! `solver_out = (delivered - reference) * solver_bps / 10_000`, the user gets
//! the rest, all in one tx with one `settled` event. A hop that is not a real
//! pair can only lower `delivered`, so it reverts the whole tx.
//!
//! **Yield intent.** The user parks a token; a registered solver picks a
//! Blend pool; the contract supplies to it. At close the contract withdraws
//! everything and pays the solver only from what beats the benchmark: the
//! principal grown by the benchmark pool's own `b_rate` change over the same
//! period. Both pools must have been deployed by the Blend pool factory set
//! with `set_blend_factory`, so a solver cannot pass a look-alike contract.
//! Up to one bToken of rounding dust stays in the pool position.
#![no_std]

use pumasi_common::{bump, bump_instance, field, role, RegistryClient};
use soroban_sdk::{
    auth::{ContractContext, InvokerContractAuthEntry, SubContractInvocation},
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype, token,
    vec, Address, BytesN, Env, IntoVal, Symbol, Vec,
};

/// Blend v2 pool client and types, from Blend's own wasm (vendor/blend).
pub mod blend {
    soroban_sdk::contractimport!(file = "../vendor/blend/lendingPoolV2.wasm");
}

/// The Soroswap router function the contract reads (vendor/soroswap/router.wasm).
/// Blend v2 pool factory: only pools it deployed are accepted for yield.
#[contractclient(name = "BlendFactoryClient")]
pub trait BlendPoolFactory {
    fn is_pool(env: Env, pool_address: Address) -> bool;
}

#[contractclient(name = "RouterClient")]
pub trait SoroswapRouter {
    fn router_get_amounts_out(env: Env, amount_in: i128, path: Vec<Address>) -> Vec<i128>;
}

/// The Soroswap pair functions the contract calls (vendor/soroswap/pair.wasm).
#[contractclient(name = "PairClient")]
pub trait SoroswapPair {
    fn token_0(env: Env) -> Address;
    fn token_1(env: Env) -> Address;
    fn get_reserves(env: Env) -> (i128, i128);
    fn swap(env: Env, amount_0_out: i128, amount_1_out: i128, to: Address);
}

pub const MAX_BPS: u32 = 5_000;
pub const MAX_BIDS: u32 = 50;
pub const MAX_LEGS: u32 = 4;
pub const MAX_HOPS: u32 = 3;
/// Longest bid or fill window (about a day of ledgers).
pub const MAX_WINDOW: u32 = 17_280;
/// Blend b_rate scale.
pub const SCALAR_12: i128 = 1_000_000_000_000;
const SUPPLY: u32 = 0;
const WITHDRAW: u32 = 1;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    NotFound = 1,
    /// amount_in / signed_min / amount must be > 0.
    BadAmount = 2,
    /// ref_path must start at token_in, end at token_out, have 2..=4 tokens; token_in != token_out.
    BadPath = 3,
    /// solver_bps > 5000.
    BadBps = 4,
    /// bid_ledgers and fill_ledgers must be 1..=17280.
    BadWindow = 5,
    /// The intent is not open (settled, expired or cancelled).
    NotOpen = 6,
    /// The bidder / taker is not registered as a Solver (role 1).
    NotSolver = 7,
    /// bid() after posted_ledger + bid_ledgers.
    BidWindowClosed = 8,
    /// promised_out < signed_min.
    BelowSignedMin = 9,
    /// promised_out does not beat the current best bid.
    BidTooLow = 10,
    TooManyBids = 11,
    /// settle() by anyone but the best bidder (or with no bids).
    NotWinner = 12,
    /// settle() while the bid window is still open; expire()/close_yield() too early.
    TooEarly = 13,
    /// settle() after the fill window.
    FillWindowClosed = 14,
    /// The legs' amount_in do not add up to the intent's amount_in (or a leg is empty / not positive).
    LegsMismatch = 15,
    /// A hop's pair does not hold the hop's current token, or a leg does not end at token_out, or too many legs/hops.
    BadRoute = 16,
    /// delivered < max(router quote, signed_min).
    BelowReference = 17,
    /// delivered < the winner's promised_out.
    BelowBid = 18,
    /// cancel() after a bid arrived.
    HasBids = 19,
    NotUser = 20,
    /// close_yield() by someone who is neither the user nor the solver.
    NotParty = 21,
    /// The intent is not in the state this call needs (yield: Open for take, Active for close).
    BadState = 22,
    /// set_blend_factory has not been called: yield intents are off.
    NoBlendFactory = 23,
    /// The pool was not deployed by the configured Blend pool factory.
    NotBlendPool = 24,
}

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Status {
    Open = 0,
    Settled = 1,
    Expired = 2,
    Cancelled = 3,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Bid {
    pub solver: Address,
    pub promised_out: i128,
    pub ledger: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Leg {
    pub amount_in: i128,
    /// Soroswap pairs to walk, starting from token_in.
    pub pairs: Vec<Address>,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Receipt {
    pub id: u64,
    /// Soroswap router_get_amounts_out(amount_in, ref_path).last(), read before any swap.
    pub quote: i128,
    pub signed_min: i128,
    /// max(quote, signed_min)
    pub reference: i128,
    /// token_out the contract actually received from the legs.
    pub delivered: i128,
    pub user_out: i128,
    pub solver_out: i128,
    pub ledger: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Intent {
    pub id: u64,
    pub user: Address,
    pub token_in: Address,
    pub token_out: Address,
    pub amount_in: i128,
    pub signed_min: i128,
    pub quote_hash: BytesN<32>,
    pub ref_path: Vec<Address>,
    pub solver_bps: u32,
    pub posted_ledger: u32,
    pub bid_ledgers: u32,
    pub fill_ledgers: u32,
    pub status: Status,
    /// Current best bidder (the winner once the bid window closes).
    pub winner: Option<Address>,
    pub best_out: i128,
    pub bid_count: u32,
    /// Settlement numbers (all 0 until settled; see also `receipt(id)`).
    pub quote: i128,
    pub reference: i128,
    pub delivered: i128,
    pub user_out: i128,
    pub solver_out: i128,
    pub settled_ledger: u32,
    pub created_at: u64,
}

impl Intent {
    pub fn receipt(&self) -> Option<Receipt> {
        if self.status != Status::Settled {
            return None;
        }
        Some(Receipt {
            id: self.id,
            quote: self.quote,
            signed_min: self.signed_min,
            reference: self.reference,
            delivered: self.delivered,
            user_out: self.user_out,
            solver_out: self.solver_out,
            ledger: self.settled_ledger,
        })
    }
}

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum YieldStatus {
    Open = 0,
    Active = 1,
    Closed = 2,
    Cancelled = 3,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct YieldIntent {
    pub id: u64,
    pub user: Address,
    pub token: Address,
    pub amount: i128,
    /// Blend pool whose b_rate change is the benchmark.
    pub bench_pool: Address,
    pub solver_bps: u32,
    pub min_secs: u64,
    pub status: YieldStatus,
    pub solver: Option<Address>,
    /// Blend pool the solver chose.
    pub pool: Option<Address>,
    /// bTokens this intent holds in `pool`.
    pub b_tokens: i128,
    /// Benchmark pool b_rate for `token` at take / at close.
    pub bench_rate_start: i128,
    pub bench_rate_end: i128,
    pub started_at: u64,
    pub closed_at: u64,
    pub got: i128,
    pub benchmark: i128,
    pub surplus: i128,
    pub user_out: i128,
    pub solver_out: i128,
    pub created_at: u64,
}

#[contracttype]
#[derive(Clone)]
enum Key {
    Admin,
    Registry,
    Router,
    Next,
    Intent(u64),
    Bids(u64),
    NextYield,
    Yield(u64),
    BlendFactory,
}

#[contractevent(topics = ["swap", "post"])]
pub struct SwapPosted {
    #[topic]
    pub id: u64,
    pub user: Address,
    pub token_in: Address,
    pub token_out: Address,
    pub amount_in: i128,
    pub signed_min: i128,
    pub quote_hash: BytesN<32>,
    pub ref_path: Vec<Address>,
    pub solver_bps: u32,
    pub posted_ledger: u32,
    /// Last ledger a bid is accepted.
    pub bid_until: u32,
    /// Last ledger the winner may settle.
    pub fill_until: u32,
}

#[contractevent(topics = ["swap", "bid"])]
pub struct BidPlaced {
    #[topic]
    pub id: u64,
    pub solver: Address,
    pub promised_out: i128,
    pub ledger: u32,
    pub bid_count: u32,
}

#[contractevent(topics = ["swap", "settled"])]
pub struct SwapSettled {
    #[topic]
    pub id: u64,
    pub user: Address,
    pub solver: Address,
    pub token_in: Address,
    pub token_out: Address,
    pub amount_in: i128,
    pub quote: i128,
    pub signed_min: i128,
    pub reference: i128,
    pub promised_out: i128,
    pub delivered: i128,
    pub surplus: i128,
    pub user_out: i128,
    pub solver_out: i128,
    pub solver_bps: u32,
    pub legs: u32,
    pub hops: u32,
    pub ledger: u32,
}

#[contractevent(topics = ["swap", "expire"])]
pub struct SwapExpired {
    #[topic]
    pub id: u64,
    pub user: Address,
    pub refunded: i128,
    /// The winner who did not settle in time (its default is recorded).
    pub defaulted: Option<Address>,
}

#[contractevent(topics = ["swap", "cancel"])]
pub struct SwapCancelled {
    #[topic]
    pub id: u64,
    pub user: Address,
    pub refunded: i128,
}

#[contractevent(topics = ["yield", "post"])]
pub struct YieldPosted {
    #[topic]
    pub id: u64,
    pub user: Address,
    pub token: Address,
    pub amount: i128,
    pub bench_pool: Address,
    pub solver_bps: u32,
    pub min_secs: u64,
}

#[contractevent(topics = ["yield", "take"])]
pub struct YieldTaken {
    #[topic]
    pub id: u64,
    pub solver: Address,
    pub pool: Address,
    pub amount: i128,
    pub b_tokens: i128,
    pub bench_rate_start: i128,
}

#[contractevent(topics = ["yield", "close"])]
pub struct YieldClosed {
    #[topic]
    pub id: u64,
    pub user: Address,
    pub solver: Address,
    pub pool: Address,
    pub bench_pool: Address,
    pub principal: i128,
    pub got: i128,
    pub bench_rate_start: i128,
    pub bench_rate_end: i128,
    pub benchmark: i128,
    pub surplus: i128,
    pub user_out: i128,
    pub solver_out: i128,
    pub secs: u64,
}

#[contractevent(topics = ["yield", "factory"])]
pub struct BlendFactorySet {
    pub factory: Address,
}

#[contractevent(topics = ["yield", "cancel"])]
pub struct YieldCancelled {
    #[topic]
    pub id: u64,
    pub user: Address,
    pub refunded: i128,
}

fn this(env: &Env) -> Address {
    env.current_contract_address()
}

fn balance(env: &Env, token: &Address) -> i128 {
    token::Client::new(env, token).balance(&this(env))
}

fn pay(env: &Env, token: &Address, to: &Address, amount: i128) {
    if amount > 0 {
        token::Client::new(env, token).transfer(&this(env), to, &amount);
    }
}

fn registry(env: &Env) -> RegistryClient<'_> {
    let reg: Address = env.storage().instance().get(&Key::Registry).unwrap();
    RegistryClient::new(env, &reg)
}

fn record(env: &Env, who: &Address, f: u32, amount: i128) {
    registry(env).record(&this(env), who, &f, &amount);
}

fn load(env: &Env, id: u64) -> Result<Intent, Error> {
    env.storage().persistent().get(&Key::Intent(id)).ok_or(Error::NotFound)
}

fn save(env: &Env, i: &Intent) {
    let k = Key::Intent(i.id);
    env.storage().persistent().set(&k, i);
    bump(env, &k);
    bump_instance(env);
}

fn load_yield(env: &Env, id: u64) -> Result<YieldIntent, Error> {
    env.storage().persistent().get(&Key::Yield(id)).ok_or(Error::NotFound)
}

fn save_yield(env: &Env, y: &YieldIntent) {
    let k = Key::Yield(y.id);
    env.storage().persistent().set(&k, y);
    bump(env, &k);
    bump_instance(env);
}

/// Constant-product output for `amount_in` against (r_in, r_out) with
/// Soroswap's 0.3% fee: the library formula, then lowered until the pair's
/// own K check (fee = ceil(in * 3 / 1000)) holds, so `swap` never trips it.
pub fn amount_out(amount_in: i128, r_in: i128, r_out: i128) -> i128 {
    if amount_in <= 0 || r_in <= 0 || r_out <= 0 {
        return 0;
    }
    let in_fee = amount_in * 997;
    let mut out = in_fee * r_out / (r_in * 1000 + in_fee);
    let fee = (amount_in * 3 + 999) / 1000;
    let k = r_in * r_out;
    while out > 0 && (r_in + amount_in - fee) * (r_out - out) < k {
        out -= 1;
    }
    out
}

/// Pre-authorise exactly one `token.transfer(this, to, amount)` made by a
/// contract this one calls next.
fn allow_transfer(env: &Env, token: &Address, to: &Address, amount: i128) {
    env.authorize_as_current_contract(vec![
        env,
        InvokerContractAuthEntry::Contract(SubContractInvocation {
            context: ContractContext {
                contract: token.clone(),
                fn_name: Symbol::new(env, "transfer"),
                args: (this(env), to.clone(), amount).into_val(env),
            },
            sub_invocations: Vec::new(env),
        }),
    ]);
}

/// A pool is accepted only if the configured Blend factory deployed it, so a
/// solver cannot route the user's funds into a look-alike contract.
fn check_pool(env: &Env, pool: &Address) -> Result<(), Error> {
    let f: Address = env.storage().instance().get(&Key::BlendFactory).ok_or(Error::NoBlendFactory)?;
    if !BlendFactoryClient::new(env, &f).is_pool(pool) {
        return Err(Error::NotBlendPool);
    }
    Ok(())
}

fn reserve_b_rate(env: &Env, pool: &Address, token: &Address) -> blend::Reserve {
    blend::Client::new(env, pool).get_reserve(token)
}

#[contract]
pub struct Intents;

#[contractimpl]
impl Intents {
    pub fn __constructor(env: Env, admin: Address, registry: Address, router: Address) {
        env.storage().instance().set(&Key::Admin, &admin);
        env.storage().instance().set(&Key::Registry, &registry);
        env.storage().instance().set(&Key::Router, &router);
        bump_instance(&env);
    }

    pub fn admin(env: Env) -> Address {
        env.storage().instance().get(&Key::Admin).unwrap()
    }

    pub fn registry(env: Env) -> Address {
        env.storage().instance().get(&Key::Registry).unwrap()
    }

    pub fn router(env: Env) -> Address {
        env.storage().instance().get(&Key::Router).unwrap()
    }

    /// Admin: the Blend v2 pool factory whose pools yield intents may use.
    pub fn set_blend_factory(env: Env, factory: Address) {
        let admin: Address = env.storage().instance().get(&Key::Admin).unwrap();
        admin.require_auth();
        env.storage().instance().set(&Key::BlendFactory, &factory);
        bump_instance(&env);
        BlendFactorySet { factory }.publish(&env);
    }

    pub fn blend_factory(env: Env) -> Option<Address> {
        env.storage().instance().get(&Key::BlendFactory)
    }

    // ============================================================== swap

    /// Escrow `amount_in` of `token_in` and open a swap intent.
    pub fn post_swap(
        env: Env,
        user: Address,
        token_in: Address,
        token_out: Address,
        amount_in: i128,
        signed_min: i128,
        quote_hash: BytesN<32>,
        ref_path: Vec<Address>,
        solver_bps: u32,
        bid_ledgers: u32,
        fill_ledgers: u32,
    ) -> Result<u64, Error> {
        user.require_auth();
        if amount_in <= 0 || signed_min <= 0 {
            return Err(Error::BadAmount);
        }
        let n = ref_path.len();
        if token_in == token_out
            || n < 2
            || n > MAX_HOPS + 1
            || ref_path.get(0).unwrap() != token_in
            || ref_path.get(n - 1).unwrap() != token_out
        {
            return Err(Error::BadPath);
        }
        if solver_bps > MAX_BPS {
            return Err(Error::BadBps);
        }
        if bid_ledgers == 0 || fill_ledgers == 0 || bid_ledgers > MAX_WINDOW || fill_ledgers > MAX_WINDOW
        {
            return Err(Error::BadWindow);
        }
        token::Client::new(&env, &token_in).transfer(&user, &this(&env), &amount_in);
        let id: u64 = env.storage().instance().get(&Key::Next).unwrap_or(0);
        env.storage().instance().set(&Key::Next, &(id + 1));
        let posted_ledger = env.ledger().sequence();
        let i = Intent {
            id,
            user: user.clone(),
            token_in: token_in.clone(),
            token_out: token_out.clone(),
            amount_in,
            signed_min,
            quote_hash: quote_hash.clone(),
            ref_path: ref_path.clone(),
            solver_bps,
            posted_ledger,
            bid_ledgers,
            fill_ledgers,
            status: Status::Open,
            winner: None,
            best_out: 0,
            bid_count: 0,
            quote: 0,
            reference: 0,
            delivered: 0,
            user_out: 0,
            solver_out: 0,
            settled_ledger: 0,
            created_at: env.ledger().timestamp(),
        };
        save(&env, &i);
        SwapPosted {
            id,
            user,
            token_in,
            token_out,
            amount_in,
            signed_min,
            quote_hash,
            ref_path,
            solver_bps,
            posted_ledger,
            bid_until: posted_ledger + bid_ledgers,
            fill_until: posted_ledger + bid_ledgers + fill_ledgers,
        }
        .publish(&env);
        Ok(id)
    }

    /// A registered solver bids during the bid window; it must beat the
    /// current best and be at least `signed_min`.
    pub fn bid(env: Env, solver: Address, id: u64, promised_out: i128) -> Result<(), Error> {
        solver.require_auth();
        let mut i = load(&env, id)?;
        if i.status != Status::Open {
            return Err(Error::NotOpen);
        }
        let ledger = env.ledger().sequence();
        if ledger > i.posted_ledger + i.bid_ledgers {
            return Err(Error::BidWindowClosed);
        }
        if !registry(&env).is(&solver, &role::SOLVER) {
            return Err(Error::NotSolver);
        }
        if promised_out < i.signed_min {
            return Err(Error::BelowSignedMin);
        }
        if promised_out <= i.best_out {
            return Err(Error::BidTooLow);
        }
        if i.bid_count >= MAX_BIDS {
            return Err(Error::TooManyBids);
        }
        let k = Key::Bids(id);
        let mut bids: Vec<Bid> = env.storage().persistent().get(&k).unwrap_or(Vec::new(&env));
        bids.push_back(Bid { solver: solver.clone(), promised_out, ledger });
        env.storage().persistent().set(&k, &bids);
        bump(&env, &k);
        i.winner = Some(solver.clone());
        i.best_out = promised_out;
        i.bid_count += 1;
        save(&env, &i);
        BidPlaced { id, solver, promised_out, ledger, bid_count: i.bid_count }.publish(&env);
        Ok(())
    }

    /// The winner settles inside the fill window by handing the contract
    /// its legs. See the crate docs for the exact order of operations.
    pub fn settle(env: Env, solver: Address, id: u64, legs: Vec<Leg>) -> Result<Receipt, Error> {
        solver.require_auth();
        let mut i = load(&env, id)?;
        if i.status != Status::Open {
            return Err(Error::NotOpen);
        }
        if i.winner != Some(solver.clone()) {
            return Err(Error::NotWinner);
        }
        let ledger = env.ledger().sequence();
        let bid_end = i.posted_ledger + i.bid_ledgers;
        if ledger <= bid_end {
            return Err(Error::TooEarly);
        }
        if ledger > bid_end + i.fill_ledgers {
            return Err(Error::FillWindowClosed);
        }
        if legs.len() == 0 || legs.len() > MAX_LEGS {
            return Err(Error::BadRoute);
        }
        let mut sum: i128 = 0;
        for leg in legs.iter() {
            if leg.amount_in <= 0 || leg.pairs.len() == 0 {
                return Err(Error::LegsMismatch);
            }
            if leg.pairs.len() > MAX_HOPS {
                return Err(Error::BadRoute);
            }
            sum = sum.checked_add(leg.amount_in).ok_or(Error::LegsMismatch)?;
        }
        if sum != i.amount_in {
            return Err(Error::LegsMismatch);
        }

        // (1) the router's quote on the reference path, before any pool moves
        let router: Address = env.storage().instance().get(&Key::Router).unwrap();
        let quote = RouterClient::new(&env, &router)
            .router_get_amounts_out(&i.amount_in, &i.ref_path)
            .last()
            .unwrap();
        // (2)
        let reference = if quote > i.signed_min { quote } else { i.signed_min };
        // (3)
        let before = balance(&env, &i.token_out);
        // (4) walk every leg through real pairs
        let mut hops = 0u32;
        for leg in legs.iter() {
            let mut cur = i.token_in.clone();
            let mut amt = leg.amount_in;
            let mut drained = false;
            for pair in leg.pairs.iter() {
                hops += 1;
                let p = PairClient::new(&env, &pair);
                let t0 = p.token_0();
                let t1 = p.token_1();
                let zero_in = if cur == t0 {
                    true
                } else if cur == t1 {
                    false
                } else {
                    return Err(Error::BadRoute);
                };
                let next = if zero_in { t1 } else { t0 };
                let (r0, r1) = p.get_reserves();
                let out = if zero_in { amount_out(amt, r0, r1) } else { amount_out(amt, r1, r0) };
                let got_before = balance(&env, &next);
                token::Client::new(&env, &cur).transfer(&this(&env), &pair, &amt);
                if zero_in {
                    p.swap(&0, &out, &this(&env));
                } else {
                    p.swap(&out, &0, &this(&env));
                }
                // carry what actually arrived, never what the hop claimed
                amt = balance(&env, &next) - got_before;
                cur = next;
                if amt <= 0 {
                    drained = true;
                    break;
                }
            }
            if !drained && cur != i.token_out {
                return Err(Error::BadRoute);
            }
        }
        // (5)
        let delivered = balance(&env, &i.token_out) - before;
        if delivered < reference {
            return Err(Error::BelowReference);
        }
        if delivered < i.best_out {
            return Err(Error::BelowBid);
        }
        // (6)
        let surplus = delivered - reference;
        let solver_out = surplus * i.solver_bps as i128 / 10_000;
        let user_out = delivered - solver_out;
        pay(&env, &i.token_out, &i.user, user_out);
        pay(&env, &i.token_out, &solver, solver_out);
        // (7)
        record(&env, &solver, field::WINS, 0);
        record(&env, &solver, field::SURPLUS_PAID, surplus - solver_out);
        // (8)
        let receipt = Receipt {
            id,
            quote,
            signed_min: i.signed_min,
            reference,
            delivered,
            user_out,
            solver_out,
            ledger,
        };
        i.status = Status::Settled;
        i.quote = quote;
        i.reference = reference;
        i.delivered = delivered;
        i.user_out = user_out;
        i.solver_out = solver_out;
        i.settled_ledger = ledger;
        save(&env, &i);
        SwapSettled {
            id,
            user: i.user.clone(),
            solver,
            token_in: i.token_in.clone(),
            token_out: i.token_out.clone(),
            amount_in: i.amount_in,
            quote,
            signed_min: i.signed_min,
            reference,
            promised_out: i.best_out,
            delivered,
            surplus,
            user_out,
            solver_out,
            solver_bps: i.solver_bps,
            legs: legs.len(),
            hops,
            ledger,
        }
        .publish(&env);
        Ok(receipt)
    }

    /// Anyone, after the fill window of an unsettled intent: refund the user
    /// and record a default against the winner, if there was one.
    pub fn expire(env: Env, id: u64) -> Result<(), Error> {
        let mut i = load(&env, id)?;
        if i.status != Status::Open {
            return Err(Error::NotOpen);
        }
        if env.ledger().sequence() <= i.posted_ledger + i.bid_ledgers + i.fill_ledgers {
            return Err(Error::TooEarly);
        }
        pay(&env, &i.token_in, &i.user, i.amount_in);
        if let Some(w) = &i.winner {
            record(&env, w, field::DEFAULTS, 0);
        }
        i.status = Status::Expired;
        save(&env, &i);
        SwapExpired { id, user: i.user.clone(), refunded: i.amount_in, defaulted: i.winner.clone() }
            .publish(&env);
        Ok(())
    }

    /// The user cancels an intent nobody has bid on.
    pub fn cancel(env: Env, user: Address, id: u64) -> Result<(), Error> {
        user.require_auth();
        let mut i = load(&env, id)?;
        if user != i.user {
            return Err(Error::NotUser);
        }
        if i.status != Status::Open {
            return Err(Error::NotOpen);
        }
        if i.bid_count > 0 {
            return Err(Error::HasBids);
        }
        pay(&env, &i.token_in, &user, i.amount_in);
        i.status = Status::Cancelled;
        save(&env, &i);
        SwapCancelled { id, user, refunded: i.amount_in }.publish(&env);
        Ok(())
    }

    pub fn intent(env: Env, id: u64) -> Result<Intent, Error> {
        load(&env, id)
    }

    /// The settlement receipt, once settled.
    pub fn receipt(env: Env, id: u64) -> Result<Option<Receipt>, Error> {
        Ok(load(&env, id)?.receipt())
    }

    pub fn bids(env: Env, id: u64) -> Vec<Bid> {
        env.storage().persistent().get(&Key::Bids(id)).unwrap_or(Vec::new(&env))
    }

    pub fn count(env: Env) -> u64 {
        env.storage().instance().get(&Key::Next).unwrap_or(0)
    }

    // ============================================================== yield

    /// Park `amount` of `token`; a solver will pick a Blend pool for it.
    /// `bench_pool` is the Blend pool whose b_rate change is the benchmark.
    pub fn post_yield(
        env: Env,
        user: Address,
        token: Address,
        amount: i128,
        bench_pool: Address,
        solver_bps: u32,
        min_secs: u64,
    ) -> Result<u64, Error> {
        user.require_auth();
        if amount <= 0 {
            return Err(Error::BadAmount);
        }
        if solver_bps > MAX_BPS {
            return Err(Error::BadBps);
        }
        check_pool(&env, &bench_pool)?;
        // the benchmark pool must list the token (traps if it does not)
        reserve_b_rate(&env, &bench_pool, &token);
        token::Client::new(&env, &token).transfer(&user, &this(&env), &amount);
        let id: u64 = env.storage().instance().get(&Key::NextYield).unwrap_or(0);
        env.storage().instance().set(&Key::NextYield, &(id + 1));
        let y = YieldIntent {
            id,
            user: user.clone(),
            token: token.clone(),
            amount,
            bench_pool: bench_pool.clone(),
            solver_bps,
            min_secs,
            status: YieldStatus::Open,
            solver: None,
            pool: None,
            b_tokens: 0,
            bench_rate_start: 0,
            bench_rate_end: 0,
            started_at: 0,
            closed_at: 0,
            got: 0,
            benchmark: 0,
            surplus: 0,
            user_out: 0,
            solver_out: 0,
            created_at: env.ledger().timestamp(),
        };
        save_yield(&env, &y);
        YieldPosted { id, user, token, amount, bench_pool, solver_bps, min_secs }.publish(&env);
        Ok(id)
    }

    /// A registered solver takes the intent: the contract supplies the funds
    /// to `pool` (Blend `submit`, request type 0 Supply) and records the
    /// benchmark pool's b_rate.
    pub fn take_yield(env: Env, solver: Address, id: u64, pool: Address) -> Result<(), Error> {
        solver.require_auth();
        let mut y = load_yield(&env, id)?;
        if y.status != YieldStatus::Open {
            return Err(Error::BadState);
        }
        if !registry(&env).is(&solver, &role::SOLVER) {
            return Err(Error::NotSolver);
        }
        check_pool(&env, &pool)?;
        let bench_rate_start = reserve_b_rate(&env, &y.bench_pool, &y.token).data.b_rate;
        let p = blend::Client::new(&env, &pool);
        let idx = p.get_reserve(&y.token).config.index;
        let held = |env: &Env| -> i128 {
            p.get_positions(&this(env)).supply.get(idx).unwrap_or(0)
        };
        let b_before = held(&env);
        allow_transfer(&env, &y.token, &pool, y.amount);
        p.submit(
            &this(&env),
            &this(&env),
            &this(&env),
            &vec![&env, blend::Request { address: y.token.clone(), amount: y.amount, request_type: SUPPLY }],
        );
        let b_tokens = held(&env) - b_before;
        y.status = YieldStatus::Active;
        y.solver = Some(solver.clone());
        y.pool = Some(pool.clone());
        y.b_tokens = b_tokens;
        y.bench_rate_start = bench_rate_start;
        y.started_at = env.ledger().timestamp();
        save_yield(&env, &y);
        YieldTaken { id, solver, pool, amount: y.amount, b_tokens, bench_rate_start }.publish(&env);
        Ok(())
    }

    /// The user or the solver closes after `min_secs`: withdraw this
    /// intent's position, `benchmark = principal * bench_rate_now /
    /// bench_rate_start`, `surplus = max(0, got - benchmark)`, the solver gets
    /// `surplus * bps / 10_000`, the user the rest.
    pub fn close_yield(env: Env, caller: Address, id: u64) -> Result<(), Error> {
        caller.require_auth();
        let mut y = load_yield(&env, id)?;
        if y.status != YieldStatus::Active {
            return Err(Error::BadState);
        }
        let solver = y.solver.clone().unwrap();
        if caller != y.user && caller != solver {
            return Err(Error::NotParty);
        }
        let now = env.ledger().timestamp();
        if now < y.started_at + y.min_secs {
            return Err(Error::TooEarly);
        }
        let pool = y.pool.clone().unwrap();
        let p = blend::Client::new(&env, &pool);
        let rate_now = p.get_reserve(&y.token).data.b_rate;
        // the largest amount whose bTokens (rounded up by Blend) fit this position
        let amount = y.b_tokens * rate_now / SCALAR_12;
        let before = balance(&env, &y.token);
        p.submit(
            &this(&env),
            &this(&env),
            &this(&env),
            &vec![&env, blend::Request { address: y.token.clone(), amount, request_type: WITHDRAW }],
        );
        let got = balance(&env, &y.token) - before;
        let bench_rate_end = reserve_b_rate(&env, &y.bench_pool, &y.token).data.b_rate;
        let benchmark = y.amount * bench_rate_end / y.bench_rate_start;
        let surplus = if got > benchmark { got - benchmark } else { 0 };
        let solver_out = surplus * y.solver_bps as i128 / 10_000;
        let user_out = got - solver_out;
        pay(&env, &y.token, &y.user, user_out);
        pay(&env, &y.token, &solver, solver_out);
        record(&env, &solver, field::WINS, 0);
        record(&env, &solver, field::SURPLUS_PAID, surplus - solver_out);
        y.status = YieldStatus::Closed;
        y.bench_rate_end = bench_rate_end;
        y.closed_at = now;
        y.got = got;
        y.benchmark = benchmark;
        y.surplus = surplus;
        y.user_out = user_out;
        y.solver_out = solver_out;
        save_yield(&env, &y);
        YieldClosed {
            id,
            user: y.user.clone(),
            solver,
            pool,
            bench_pool: y.bench_pool.clone(),
            principal: y.amount,
            got,
            bench_rate_start: y.bench_rate_start,
            bench_rate_end,
            benchmark,
            surplus,
            user_out,
            solver_out,
            secs: now - y.started_at,
        }
        .publish(&env);
        Ok(())
    }

    /// The user takes back a yield intent no solver has taken.
    pub fn cancel_yield(env: Env, user: Address, id: u64) -> Result<(), Error> {
        user.require_auth();
        let mut y = load_yield(&env, id)?;
        if user != y.user {
            return Err(Error::NotUser);
        }
        if y.status != YieldStatus::Open {
            return Err(Error::BadState);
        }
        pay(&env, &y.token, &user, y.amount);
        y.status = YieldStatus::Cancelled;
        save_yield(&env, &y);
        YieldCancelled { id, user, refunded: y.amount }.publish(&env);
        Ok(())
    }

    pub fn yield_intent(env: Env, id: u64) -> Result<YieldIntent, Error> {
        load_yield(&env, id)
    }

    pub fn yield_count(env: Env) -> u64 {
        env.storage().instance().get(&Key::NextYield).unwrap_or(0)
    }
}

#[cfg(test)]
mod test;
#[cfg(test)]
mod test_yield;
