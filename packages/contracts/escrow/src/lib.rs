//! Pumasi escrow. Three ways for one agent to pay another only for work that
//! checks out:
//!
//! * **Jobs**: 1-3 milestones, each with an amount and a check. TestHash,
//!   Schema and Quorum milestones are released only when `threshold` of the
//!   listed verifiers attest a pass (each verifier is paid its fee per
//!   attestation from the job). The moment a pass becomes impossible the
//!   milestone fails, the job freezes, and that milestone, every later one
//!   and all their unused verifier fees go back to the buyer in the same tx.
//!   BuyerReview milestones are released by the buyer, or by the provider
//!   `REVIEW_SECS` after delivery. After the deadline, undelivered milestones
//!   are refundable by anyone.
//! * **Tasks**: bounties with a reputation gate, free submissions then a
//!   deposit per submission, owner accept/reject, a `DISPUTE_SECS` window,
//!   and a named arbiter.
//! * **Purchases**: the buyer locks payment against `sha256(key)`; the
//!   provider is paid only by revealing `key` on chain; refund after expiry.
#![no_std]

use pumasi_common::{bump, bump_instance, field, RegistryClient};
use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token, Address, BytesN,
    Env, Vec,
};

/// BuyerReview: the provider may claim this long after delivery.
pub const REVIEW_SECS: u64 = 600;
/// Tasks: a rejected worker may dispute within this window.
pub const DISPUTE_SECS: u64 = 600;
/// Jobs: a delivered verifier milestone that nobody decided is refundable
/// this long after the job deadline.
pub const ATTEST_GRACE_SECS: u64 = 600;
pub const MAX_MILESTONES: u32 = 3;
pub const MAX_VERIFIERS: u32 = 7;
pub const MAX_WORKERS: u32 = 32;
pub const MAX_SUBMISSIONS: u32 = 32;

/// Milestone kinds.
pub const KIND_TEST_HASH: u32 = 0;
pub const KIND_SCHEMA: u32 = 1;
pub const KIND_QUORUM: u32 = 2;
pub const KIND_BUYER_REVIEW: u32 = 3;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    NotFound = 1,
    /// An amount, fee, reward or deposit is out of range (amounts > 0, fees and deposits >= 0).
    BadAmount = 2,
    /// Deadline or expiry is not in the future.
    BadDeadline = 3,

    /// A job needs 1 to 3 milestones.
    BadMilestones = 10,
    /// Milestone kind is not 0 TestHash, 1 Schema, 2 Quorum or 3 BuyerReview.
    BadKind = 11,
    /// Verifier list or threshold is invalid (see ERRORS.md).
    BadVerifiers = 12,
    BadIndex = 13,
    NotBuyer = 14,
    NotProvider = 15,
    /// The job is frozen or finished for this milestone.
    JobNotOpen = 16,
    /// Milestones are delivered in order.
    OutOfOrder = 17,
    /// Delivery or submission after the deadline.
    PastDeadline = 18,
    /// The milestone is not in the Delivered state.
    NotDelivered = 19,
    /// attest() on a BuyerReview milestone, or accept()/claim on a verifier milestone.
    WrongKind = 20,
    NotVerifier = 21,
    AlreadyAttested = 22,
    /// claim_after_review() before REVIEW_SECS have passed since delivery.
    ReviewOpen = 23,
    /// refund before the deadline / expiry.
    NotExpired = 24,
    NothingToRefund = 25,

    TaskNotOpen = 30,
    NotOwner = 31,
    /// The worker's passed count in the registry is below the task's min_passed.
    RepTooLow = 32,
    AlreadyClaimed = 33,
    /// submit() by a worker who has not claimed the task.
    NotClaimed = 34,
    TooManyWorkers = 35,
    TooManySubmissions = 36,
    /// accept/reject on a submission that is not Pending.
    SubNotPending = 37,
    /// dispute/finalize on a submission that is not Rejected.
    NotRejected = 38,
    /// dispute() after the dispute window closed.
    WindowClosed = 39,
    /// finalize_rejection() while the dispute window is still open.
    WindowOpen = 40,
    NotDisputed = 41,
    NotArbiter = 42,
    NotWorker = 43,
    /// cancel_task()/accept_submission() while a rejection is inside its dispute window or disputed.
    RejectionPending = 44,

    /// reveal/refund on a purchase that is not Locked.
    NotLocked = 50,
    /// sha256(key) != key_hash.
    BadKey = 51,
    /// reveal() after expiry.
    PurchaseExpired = 52,
}

// ------------------------------------------------------------------ jobs

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MilestoneIn {
    pub amount: i128,
    pub kind: u32,
    pub check_hash: BytesN<32>,
    pub verifiers: Vec<Address>,
    pub threshold: u32,
    /// Paid to each verifier per attestation.
    pub fee: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Attestation {
    pub verifier: Address,
    pub pass: bool,
    pub report_hash: BytesN<32>,
    pub at: u64,
}

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum MsStatus {
    Pending = 0,
    Delivered = 1,
    Released = 2,
    Failed = 3,
    Refunded = 4,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Milestone {
    pub amount: i128,
    pub kind: u32,
    pub check_hash: BytesN<32>,
    pub verifiers: Vec<Address>,
    pub threshold: u32,
    pub fee: i128,
    pub status: MsStatus,
    pub result_hash: Option<BytesN<32>>,
    pub delivered_at: u64,
    /// When it was released, failed or refunded (0 before).
    pub settled_at: u64,
    pub attestations: Vec<Attestation>,
    pub passes: u32,
    pub fails: u32,
}

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum JobStatus {
    Open = 0,
    /// A milestone failed; it and every later one were refunded.
    Frozen = 1,
    /// Every milestone released.
    Completed = 2,
    /// Finished with at least one milestone refunded after the deadline.
    Expired = 3,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Job {
    pub id: u64,
    pub buyer: Address,
    pub provider: Address,
    pub token: Address,
    pub spec_hash: BytesN<32>,
    pub deadline: u64,
    pub created_at: u64,
    pub status: JobStatus,
    /// Index of the next milestone to deliver.
    pub next: u32,
    /// Index of the milestone that failed, if any.
    pub failed_idx: Option<u32>,
    /// Pulled from the buyer at open: sum(amount) + sum(fee * verifiers).
    pub total: i128,
    /// Paid to the provider so far.
    pub released: i128,
    /// Paid to verifiers so far.
    pub fees_paid: i128,
    /// Returned to the buyer so far.
    pub refunded: i128,
    pub milestones: Vec<Milestone>,
}

// ------------------------------------------------------------------ tasks

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum SubStatus {
    Pending = 0,
    Accepted = 1,
    /// Rejected by the owner; the worker may dispute until rejected_at + DISPUTE_SECS.
    Rejected = 2,
    Disputed = 3,
    /// The arbiter ruled for the worker.
    WorkerWon = 4,
    /// The arbiter ruled for the owner; the deposit went to the owner.
    OwnerWon = 5,
    /// The window passed with no dispute; the deposit went to the owner.
    Forfeited = 6,
    /// The task closed (accepted elsewhere or cancelled); the deposit went back to the worker.
    Returned = 7,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Submission {
    pub worker: Address,
    pub result_hash: BytesN<32>,
    /// Deposit this submission paid (0 for the free ones).
    pub deposit: i128,
    pub status: SubStatus,
    pub at: u64,
    pub rejected_at: u64,
}

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum TaskStatus {
    Open = 0,
    Done = 1,
    Cancelled = 2,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Task {
    pub id: u64,
    pub owner: Address,
    pub token: Address,
    pub reward: i128,
    pub spec_hash: BytesN<32>,
    /// The first N submissions (task-wide) are free; each later one pulls `deposit`.
    pub free_submissions: u32,
    pub deposit: i128,
    pub arbiter: Address,
    pub min_passed: u32,
    pub deadline: u64,
    pub status: TaskStatus,
    pub workers: Vec<Address>,
    pub subs: Vec<Submission>,
    pub winner: Option<u32>,
    pub created_at: u64,
}

// ------------------------------------------------------------------ purchases

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum PurchaseStatus {
    Locked = 0,
    Revealed = 1,
    Refunded = 2,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Purchase {
    pub id: u64,
    pub buyer: Address,
    pub provider: Address,
    pub token: Address,
    pub amount: i128,
    pub key_hash: BytesN<32>,
    pub ct_hash: BytesN<32>,
    pub expiry: u64,
    pub status: PurchaseStatus,
    pub key: Option<BytesN<32>>,
    pub created_at: u64,
    pub settled_at: u64,
}

#[contracttype]
#[derive(Clone)]
enum Key {
    Admin,
    Registry,
    NextJob,
    Job(u64),
    NextTask,
    Task(u64),
    NextPurchase,
    Purchase(u64),
}

// ------------------------------------------------------------------ events

#[contractevent(topics = ["job", "open"])]
pub struct JobOpened {
    #[topic]
    pub id: u64,
    pub buyer: Address,
    pub provider: Address,
    pub token: Address,
    pub total: i128,
    pub milestones: u32,
    pub deadline: u64,
    pub spec_hash: BytesN<32>,
}

#[contractevent(topics = ["job", "deliver"])]
pub struct MilestoneDelivered {
    #[topic]
    pub id: u64,
    pub idx: u32,
    pub provider: Address,
    pub result_hash: BytesN<32>,
}

#[contractevent(topics = ["job", "attest"])]
pub struct MilestoneAttested {
    #[topic]
    pub id: u64,
    pub idx: u32,
    pub verifier: Address,
    pub pass: bool,
    pub report_hash: BytesN<32>,
    pub fee_paid: i128,
    pub passes: u32,
    pub fails: u32,
    pub threshold: u32,
}

/// via: 0 verifier threshold, 1 buyer accept, 2 review window passed.
#[contractevent(topics = ["job", "release"])]
pub struct MilestoneReleased {
    #[topic]
    pub id: u64,
    pub idx: u32,
    pub provider: Address,
    pub amount: i128,
    pub fees_refunded: i128,
    pub via: u32,
}

#[contractevent(topics = ["job", "fail"])]
pub struct MilestoneFailed {
    #[topic]
    pub id: u64,
    pub idx: u32,
    pub provider: Address,
    pub buyer: Address,
    /// Milestone amounts + unused fees returned to the buyer in this tx.
    pub refunded: i128,
    /// How many milestones (this one and later) were refunded.
    pub milestones_refunded: u32,
}

#[contractevent(topics = ["job", "expire"])]
pub struct JobExpiredRefund {
    #[topic]
    pub id: u64,
    pub buyer: Address,
    pub refunded: i128,
    pub milestones_refunded: u32,
}

#[contractevent(topics = ["task", "post"])]
pub struct TaskPosted {
    #[topic]
    pub id: u64,
    pub owner: Address,
    pub token: Address,
    pub reward: i128,
    pub deposit: i128,
    pub free_submissions: u32,
    pub arbiter: Address,
    pub min_passed: u32,
    pub deadline: u64,
    pub spec_hash: BytesN<32>,
}

#[contractevent(topics = ["task", "claim"])]
pub struct TaskClaimed {
    #[topic]
    pub id: u64,
    pub worker: Address,
    pub passed: u32,
}

#[contractevent(topics = ["task", "submit"])]
pub struct TaskSubmitted {
    #[topic]
    pub id: u64,
    pub sub: u32,
    pub worker: Address,
    pub result_hash: BytesN<32>,
    pub deposit: i128,
}

#[contractevent(topics = ["task", "accept"])]
pub struct SubmissionAccepted {
    #[topic]
    pub id: u64,
    pub sub: u32,
    pub worker: Address,
    pub reward: i128,
    pub deposit_returned: i128,
    /// Deposits of other pending submissions returned to their workers.
    pub other_deposits_returned: i128,
}

#[contractevent(topics = ["task", "reject"])]
pub struct SubmissionRejected {
    #[topic]
    pub id: u64,
    pub sub: u32,
    pub worker: Address,
    pub window_ends: u64,
}

#[contractevent(topics = ["task", "dispute"])]
pub struct SubmissionDisputed {
    #[topic]
    pub id: u64,
    pub sub: u32,
    pub worker: Address,
    pub arbiter: Address,
}

#[contractevent(topics = ["task", "resolve"])]
pub struct DisputeResolved {
    #[topic]
    pub id: u64,
    pub sub: u32,
    pub worker: Address,
    pub worker_wins: bool,
    pub paid_worker: i128,
    pub paid_owner: i128,
}

#[contractevent(topics = ["task", "forfeit"])]
pub struct RejectionFinalized {
    #[topic]
    pub id: u64,
    pub sub: u32,
    pub worker: Address,
    pub forfeited: i128,
}

#[contractevent(topics = ["task", "cancel"])]
pub struct TaskCancelled {
    #[topic]
    pub id: u64,
    pub owner: Address,
    pub refunded: i128,
    pub deposits_returned: i128,
}

#[contractevent(topics = ["buy", "lock"])]
pub struct PurchaseLocked {
    #[topic]
    pub id: u64,
    pub buyer: Address,
    pub provider: Address,
    pub token: Address,
    pub amount: i128,
    pub key_hash: BytesN<32>,
    pub ct_hash: BytesN<32>,
    pub expiry: u64,
}

#[contractevent(topics = ["buy", "reveal"])]
pub struct PurchaseRevealed {
    #[topic]
    pub id: u64,
    pub provider: Address,
    pub amount: i128,
    pub key: BytesN<32>,
}

#[contractevent(topics = ["buy", "refund"])]
pub struct PurchaseRefunded {
    #[topic]
    pub id: u64,
    pub buyer: Address,
    pub amount: i128,
}

// ------------------------------------------------------------------ helpers

fn now(env: &Env) -> u64 {
    env.ledger().timestamp()
}

fn pay(env: &Env, token: &Address, to: &Address, amount: i128) {
    if amount > 0 {
        token::Client::new(env, token).transfer(&env.current_contract_address(), to, &amount);
    }
}

fn pull(env: &Env, token: &Address, from: &Address, amount: i128) {
    if amount > 0 {
        token::Client::new(env, token).transfer(from, &env.current_contract_address(), &amount);
    }
}

fn record(env: &Env, who: &Address, f: u32, amount: i128) {
    let reg: Address = env.storage().instance().get(&Key::Registry).unwrap();
    RegistryClient::new(env, &reg).record(&env.current_contract_address(), who, &f, &amount);
}

fn next_id(env: &Env, key: &Key) -> u64 {
    let id: u64 = env.storage().instance().get(key).unwrap_or(0);
    env.storage().instance().set(key, &(id + 1));
    id
}

fn load_job(env: &Env, id: u64) -> Result<Job, Error> {
    env.storage().persistent().get(&Key::Job(id)).ok_or(Error::NotFound)
}

fn save_job(env: &Env, job: &Job) {
    let k = Key::Job(job.id);
    env.storage().persistent().set(&k, job);
    bump(env, &k);
    bump_instance(env);
}

fn load_task(env: &Env, id: u64) -> Result<Task, Error> {
    env.storage().persistent().get(&Key::Task(id)).ok_or(Error::NotFound)
}

fn save_task(env: &Env, t: &Task) {
    let k = Key::Task(t.id);
    env.storage().persistent().set(&k, t);
    bump(env, &k);
    bump_instance(env);
}

fn load_purchase(env: &Env, id: u64) -> Result<Purchase, Error> {
    env.storage().persistent().get(&Key::Purchase(id)).ok_or(Error::NotFound)
}

fn save_purchase(env: &Env, p: &Purchase) {
    let k = Key::Purchase(p.id);
    env.storage().persistent().set(&k, p);
    bump(env, &k);
    bump_instance(env);
}

fn unused_fees(m: &Milestone) -> i128 {
    m.fee * (m.verifiers.len() - m.attestations.len()) as i128
}

fn terminal(s: MsStatus) -> bool {
    matches!(s, MsStatus::Released | MsStatus::Failed | MsStatus::Refunded)
}

/// A milestone may still be decided if the job is open, or if the job froze
/// on a later milestone.
fn decidable(job: &Job, idx: u32) -> bool {
    match job.status {
        JobStatus::Open => true,
        JobStatus::Frozen => match job.failed_idx {
            Some(f) => idx < f,
            None => false,
        },
        _ => false,
    }
}

fn finish_if_done(job: &mut Job) {
    if job.status != JobStatus::Open {
        return;
    }
    let mut all_released = true;
    for m in job.milestones.iter() {
        if !terminal(m.status) {
            return;
        }
        if m.status != MsStatus::Released {
            all_released = false;
        }
    }
    job.status = if all_released { JobStatus::Completed } else { JobStatus::Expired };
}

fn release(env: &Env, job: &mut Job, idx: u32, mut m: Milestone, via: u32) {
    let fees_back = unused_fees(&m);
    pay(env, &job.token, &job.provider, m.amount);
    pay(env, &job.token, &job.buyer, fees_back);
    m.status = MsStatus::Released;
    m.settled_at = now(env);
    job.released += m.amount;
    job.refunded += fees_back;
    let amount = m.amount;
    job.milestones.set(idx, m);
    finish_if_done(job);
    record(env, &job.provider, field::PASSED, 0);
    MilestoneReleased {
        id: job.id,
        idx,
        provider: job.provider.clone(),
        amount,
        fees_refunded: fees_back,
        via,
    }
    .publish(env);
}

fn open_rejection(env: &Env, t: &Task) -> bool {
    let n = now(env);
    t.subs.iter().any(|s| {
        s.status == SubStatus::Disputed
            || (s.status == SubStatus::Rejected && n < s.rejected_at + DISPUTE_SECS)
    })
}

/// Return the deposits of every still-pending submission (the task closed).
fn return_pending(env: &Env, t: &mut Task, except: Option<u32>) -> i128 {
    let mut total = 0;
    for i in 0..t.subs.len() {
        if Some(i) == except {
            continue;
        }
        let mut s = t.subs.get(i).unwrap();
        if s.status == SubStatus::Pending {
            pay(env, &t.token, &s.worker, s.deposit);
            total += s.deposit;
            s.status = SubStatus::Returned;
            t.subs.set(i, s);
        }
    }
    total
}

#[contract]
pub struct Escrow;

#[contractimpl]
impl Escrow {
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

    // ============================================================== jobs

    /// Open a job and pull `sum(amount) + sum(fee * verifiers.len())` from the buyer.
    pub fn open_job(
        env: Env,
        buyer: Address,
        provider: Address,
        token: Address,
        spec_hash: BytesN<32>,
        milestones: Vec<MilestoneIn>,
        deadline: u64,
    ) -> Result<u64, Error> {
        buyer.require_auth();
        let n = milestones.len();
        if n == 0 || n > MAX_MILESTONES {
            return Err(Error::BadMilestones);
        }
        if deadline <= now(&env) {
            return Err(Error::BadDeadline);
        }
        let mut total: i128 = 0;
        let mut ms: Vec<Milestone> = Vec::new(&env);
        for m in milestones.iter() {
            if m.amount <= 0 || m.fee < 0 {
                return Err(Error::BadAmount);
            }
            if m.kind > KIND_BUYER_REVIEW {
                return Err(Error::BadKind);
            }
            let nv = m.verifiers.len();
            if m.kind == KIND_BUYER_REVIEW {
                if nv != 0 || m.threshold != 0 || m.fee != 0 {
                    return Err(Error::BadVerifiers);
                }
            } else {
                if nv == 0 || nv > MAX_VERIFIERS || m.threshold == 0 || m.threshold > nv {
                    return Err(Error::BadVerifiers);
                }
                for i in 0..nv {
                    let v = m.verifiers.get(i).unwrap();
                    if v == provider {
                        return Err(Error::BadVerifiers);
                    }
                    for j in (i + 1)..nv {
                        if m.verifiers.get(j).unwrap() == v {
                            return Err(Error::BadVerifiers);
                        }
                    }
                }
            }
            total = total
                .checked_add(m.amount)
                .and_then(|t| t.checked_add(m.fee.checked_mul(nv as i128)?))
                .ok_or(Error::BadAmount)?;
            ms.push_back(Milestone {
                amount: m.amount,
                kind: m.kind,
                check_hash: m.check_hash.clone(),
                verifiers: m.verifiers.clone(),
                threshold: m.threshold,
                fee: m.fee,
                status: MsStatus::Pending,
                result_hash: None,
                delivered_at: 0,
                settled_at: 0,
                attestations: Vec::new(&env),
                passes: 0,
                fails: 0,
            });
        }
        pull(&env, &token, &buyer, total);
        let id = next_id(&env, &Key::NextJob);
        let job = Job {
            id,
            buyer: buyer.clone(),
            provider: provider.clone(),
            token: token.clone(),
            spec_hash: spec_hash.clone(),
            deadline,
            created_at: now(&env),
            status: JobStatus::Open,
            next: 0,
            failed_idx: None,
            total,
            released: 0,
            fees_paid: 0,
            refunded: 0,
            milestones: ms,
        };
        save_job(&env, &job);
        JobOpened { id, buyer, provider, token, total, milestones: n, deadline, spec_hash }
            .publish(&env);
        Ok(id)
    }

    /// The provider delivers milestone `idx` (in order, before the deadline).
    pub fn deliver(
        env: Env,
        provider: Address,
        job: u64,
        idx: u32,
        result_hash: BytesN<32>,
    ) -> Result<(), Error> {
        provider.require_auth();
        let mut j = load_job(&env, job)?;
        if provider != j.provider {
            return Err(Error::NotProvider);
        }
        if j.status != JobStatus::Open {
            return Err(Error::JobNotOpen);
        }
        if idx >= j.milestones.len() {
            return Err(Error::BadIndex);
        }
        if idx != j.next {
            return Err(Error::OutOfOrder);
        }
        if now(&env) > j.deadline {
            return Err(Error::PastDeadline);
        }
        let mut m = j.milestones.get(idx).unwrap();
        m.status = MsStatus::Delivered;
        m.result_hash = Some(result_hash.clone());
        m.delivered_at = now(&env);
        j.milestones.set(idx, m);
        j.next = idx + 1;
        save_job(&env, &j);
        MilestoneDelivered { id: job, idx, provider, result_hash }.publish(&env);
        Ok(())
    }

    /// A listed verifier attests pass/fail once; it is paid its fee now.
    /// Reaching `threshold` passes releases the milestone. Once a pass is
    /// impossible the milestone fails and this and every later undecided
    /// milestone is refunded to the buyer (amounts plus unused fees).
    pub fn attest(
        env: Env,
        verifier: Address,
        job: u64,
        idx: u32,
        pass: bool,
        report_hash: BytesN<32>,
    ) -> Result<(), Error> {
        verifier.require_auth();
        let mut j = load_job(&env, job)?;
        if idx >= j.milestones.len() {
            return Err(Error::BadIndex);
        }
        if !decidable(&j, idx) {
            return Err(Error::JobNotOpen);
        }
        let mut m = j.milestones.get(idx).unwrap();
        if m.kind == KIND_BUYER_REVIEW {
            return Err(Error::WrongKind);
        }
        if m.status != MsStatus::Delivered {
            return Err(Error::NotDelivered);
        }
        if !m.verifiers.contains(&verifier) {
            return Err(Error::NotVerifier);
        }
        if m.attestations.iter().any(|a| a.verifier == verifier) {
            return Err(Error::AlreadyAttested);
        }
        m.attestations.push_back(Attestation {
            verifier: verifier.clone(),
            pass,
            report_hash: report_hash.clone(),
            at: now(&env),
        });
        if pass {
            m.passes += 1;
        } else {
            m.fails += 1;
        }
        pay(&env, &j.token, &verifier, m.fee);
        j.fees_paid += m.fee;
        MilestoneAttested {
            id: job,
            idx,
            verifier,
            pass,
            report_hash,
            fee_paid: m.fee,
            passes: m.passes,
            fails: m.fails,
            threshold: m.threshold,
        }
        .publish(&env);

        let nv = m.verifiers.len();
        if m.passes >= m.threshold {
            release(&env, &mut j, idx, m, 0);
        } else if m.fails > nv - m.threshold {
            // a pass is now impossible: fail this one, refund it and every later undecided one
            let mut refund = m.amount + unused_fees(&m);
            m.status = MsStatus::Failed;
            m.settled_at = now(&env);
            j.milestones.set(idx, m);
            let mut count = 1u32;
            for k in (idx + 1)..j.milestones.len() {
                let mut later = j.milestones.get(k).unwrap();
                if !terminal(later.status) {
                    refund += later.amount + unused_fees(&later);
                    later.status = MsStatus::Refunded;
                    later.settled_at = now(&env);
                    j.milestones.set(k, later);
                    count += 1;
                }
            }
            pay(&env, &j.token, &j.buyer, refund);
            j.refunded += refund;
            j.status = JobStatus::Frozen;
            j.failed_idx = Some(idx);
            record(&env, &j.provider, field::FAILED, 0);
            MilestoneFailed {
                id: job,
                idx,
                provider: j.provider.clone(),
                buyer: j.buyer.clone(),
                refunded: refund,
                milestones_refunded: count,
            }
            .publish(&env);
        } else {
            j.milestones.set(idx, m);
        }
        save_job(&env, &j);
        Ok(())
    }

    /// BuyerReview: the buyer accepts a delivered milestone.
    pub fn accept(env: Env, buyer: Address, job: u64, idx: u32) -> Result<(), Error> {
        buyer.require_auth();
        let mut j = load_job(&env, job)?;
        if buyer != j.buyer {
            return Err(Error::NotBuyer);
        }
        let m = Self::reviewable(&j, idx)?;
        release(&env, &mut j, idx, m, 1);
        save_job(&env, &j);
        Ok(())
    }

    /// BuyerReview: the provider claims REVIEW_SECS after delivery.
    pub fn claim_after_review(
        env: Env,
        provider: Address,
        job: u64,
        idx: u32,
    ) -> Result<(), Error> {
        provider.require_auth();
        let mut j = load_job(&env, job)?;
        if provider != j.provider {
            return Err(Error::NotProvider);
        }
        let m = Self::reviewable(&j, idx)?;
        if now(&env) < m.delivered_at + REVIEW_SECS {
            return Err(Error::ReviewOpen);
        }
        release(&env, &mut j, idx, m, 2);
        save_job(&env, &j);
        Ok(())
    }

    /// Anyone, after the deadline: refund undelivered milestones (and
    /// delivered verifier milestones nobody decided by deadline + ATTEST_GRACE_SECS).
    pub fn refund_expired(env: Env, job: u64) -> Result<i128, Error> {
        let mut j = load_job(&env, job)?;
        let t = now(&env);
        if t <= j.deadline {
            return Err(Error::NotExpired);
        }
        let mut refund: i128 = 0;
        let mut count = 0u32;
        for k in 0..j.milestones.len() {
            let mut m = j.milestones.get(k).unwrap();
            let stale_delivery = m.status == MsStatus::Delivered
                && m.kind != KIND_BUYER_REVIEW
                && t > j.deadline + ATTEST_GRACE_SECS;
            if m.status == MsStatus::Pending || stale_delivery {
                refund += m.amount + unused_fees(&m);
                m.status = MsStatus::Refunded;
                m.settled_at = t;
                j.milestones.set(k, m);
                count += 1;
            }
        }
        if count == 0 {
            return Err(Error::NothingToRefund);
        }
        pay(&env, &j.token, &j.buyer, refund);
        j.refunded += refund;
        finish_if_done(&mut j);
        save_job(&env, &j);
        JobExpiredRefund { id: job, buyer: j.buyer.clone(), refunded: refund, milestones_refunded: count }
            .publish(&env);
        Ok(refund)
    }

    pub fn job(env: Env, id: u64) -> Result<Job, Error> {
        load_job(&env, id)
    }

    pub fn job_count(env: Env) -> u64 {
        env.storage().instance().get(&Key::NextJob).unwrap_or(0)
    }

    // ============================================================== tasks

    /// Post a bounty and pull `reward` from the owner.
    pub fn post_task(
        env: Env,
        owner: Address,
        token: Address,
        reward: i128,
        spec_hash: BytesN<32>,
        free_submissions: u32,
        deposit: i128,
        arbiter: Address,
        min_passed: u32,
        deadline: u64,
    ) -> Result<u64, Error> {
        owner.require_auth();
        if reward <= 0 || deposit < 0 {
            return Err(Error::BadAmount);
        }
        if deadline <= now(&env) {
            return Err(Error::BadDeadline);
        }
        pull(&env, &token, &owner, reward);
        let id = next_id(&env, &Key::NextTask);
        let t = Task {
            id,
            owner: owner.clone(),
            token: token.clone(),
            reward,
            spec_hash: spec_hash.clone(),
            free_submissions,
            deposit,
            arbiter: arbiter.clone(),
            min_passed,
            deadline,
            status: TaskStatus::Open,
            workers: Vec::new(&env),
            subs: Vec::new(&env),
            winner: None,
            created_at: now(&env),
        };
        save_task(&env, &t);
        TaskPosted {
            id,
            owner,
            token,
            reward,
            deposit,
            free_submissions,
            arbiter,
            min_passed,
            deadline,
            spec_hash,
        }
        .publish(&env);
        Ok(id)
    }

    /// Claim a task; the worker needs `min_passed` passed milestones in the registry.
    pub fn claim_task(env: Env, worker: Address, task: u64) -> Result<(), Error> {
        worker.require_auth();
        let mut t = load_task(&env, task)?;
        if t.status != TaskStatus::Open {
            return Err(Error::TaskNotOpen);
        }
        if now(&env) > t.deadline {
            return Err(Error::PastDeadline);
        }
        if t.workers.contains(&worker) {
            return Err(Error::AlreadyClaimed);
        }
        if t.workers.len() >= MAX_WORKERS {
            return Err(Error::TooManyWorkers);
        }
        let reg: Address = env.storage().instance().get(&Key::Registry).unwrap();
        let passed = RegistryClient::new(&env, &reg).rep(&worker).passed;
        if passed < t.min_passed {
            return Err(Error::RepTooLow);
        }
        t.workers.push_back(worker.clone());
        save_task(&env, &t);
        TaskClaimed { id: task, worker, passed }.publish(&env);
        Ok(())
    }

    /// Submit a result. The first `free_submissions` (task-wide) are free;
    /// each later one pulls `deposit` from the worker. Returns the index.
    pub fn submit(
        env: Env,
        worker: Address,
        task: u64,
        result_hash: BytesN<32>,
    ) -> Result<u32, Error> {
        worker.require_auth();
        let mut t = load_task(&env, task)?;
        if t.status != TaskStatus::Open {
            return Err(Error::TaskNotOpen);
        }
        if now(&env) > t.deadline {
            return Err(Error::PastDeadline);
        }
        if !t.workers.contains(&worker) {
            return Err(Error::NotClaimed);
        }
        let idx = t.subs.len();
        if idx >= MAX_SUBMISSIONS {
            return Err(Error::TooManySubmissions);
        }
        let deposit = if idx >= t.free_submissions { t.deposit } else { 0 };
        pull(&env, &t.token, &worker, deposit);
        t.subs.push_back(Submission {
            worker: worker.clone(),
            result_hash: result_hash.clone(),
            deposit,
            status: SubStatus::Pending,
            at: now(&env),
            rejected_at: 0,
        });
        save_task(&env, &t);
        TaskSubmitted { id: task, sub: idx, worker, result_hash, deposit }.publish(&env);
        Ok(idx)
    }

    /// Pay the reward, return the deposit, close the task (Done). Refused
    /// while another rejection is inside its dispute window or disputed.
    pub fn accept_submission(env: Env, owner: Address, task: u64, sub: u32) -> Result<(), Error> {
        owner.require_auth();
        let mut t = load_task(&env, task)?;
        if owner != t.owner {
            return Err(Error::NotOwner);
        }
        if t.status != TaskStatus::Open {
            return Err(Error::TaskNotOpen);
        }
        let mut s = t.subs.get(sub).ok_or(Error::NotFound)?;
        if s.status != SubStatus::Pending {
            return Err(Error::SubNotPending);
        }
        if open_rejection(&env, &t) {
            return Err(Error::RejectionPending);
        }
        pay(&env, &t.token, &s.worker, t.reward + s.deposit);
        s.status = SubStatus::Accepted;
        let worker = s.worker.clone();
        let dep = s.deposit;
        t.subs.set(sub, s);
        let others = return_pending(&env, &mut t, Some(sub));
        t.status = TaskStatus::Done;
        t.winner = Some(sub);
        save_task(&env, &t);
        record(&env, &worker, field::PASSED, 0);
        SubmissionAccepted {
            id: task,
            sub,
            worker,
            reward: t.reward,
            deposit_returned: dep,
            other_deposits_returned: others,
        }
        .publish(&env);
        Ok(())
    }

    /// Reject a pending submission; opens a DISPUTE_SECS window for the worker.
    pub fn reject_submission(env: Env, owner: Address, task: u64, sub: u32) -> Result<(), Error> {
        owner.require_auth();
        let mut t = load_task(&env, task)?;
        if owner != t.owner {
            return Err(Error::NotOwner);
        }
        if t.status != TaskStatus::Open {
            return Err(Error::TaskNotOpen);
        }
        let mut s = t.subs.get(sub).ok_or(Error::NotFound)?;
        if s.status != SubStatus::Pending {
            return Err(Error::SubNotPending);
        }
        s.status = SubStatus::Rejected;
        s.rejected_at = now(&env);
        let worker = s.worker.clone();
        t.subs.set(sub, s);
        save_task(&env, &t);
        SubmissionRejected { id: task, sub, worker, window_ends: now(&env) + DISPUTE_SECS }
            .publish(&env);
        Ok(())
    }

    /// The rejected worker disputes inside the window; the arbiter decides.
    pub fn dispute(env: Env, worker: Address, task: u64, sub: u32) -> Result<(), Error> {
        worker.require_auth();
        let mut t = load_task(&env, task)?;
        let mut s = t.subs.get(sub).ok_or(Error::NotFound)?;
        if worker != s.worker {
            return Err(Error::NotWorker);
        }
        if s.status != SubStatus::Rejected {
            return Err(Error::NotRejected);
        }
        if now(&env) >= s.rejected_at + DISPUTE_SECS {
            return Err(Error::WindowClosed);
        }
        s.status = SubStatus::Disputed;
        t.subs.set(sub, s);
        save_task(&env, &t);
        SubmissionDisputed { id: task, sub, worker, arbiter: t.arbiter.clone() }.publish(&env);
        Ok(())
    }

    /// The arbiter rules. Worker wins: reward + deposit to the worker, task
    /// Done. Owner wins: the deposit goes to the owner.
    pub fn resolve(
        env: Env,
        arbiter: Address,
        task: u64,
        sub: u32,
        worker_wins: bool,
    ) -> Result<(), Error> {
        arbiter.require_auth();
        let mut t = load_task(&env, task)?;
        if arbiter != t.arbiter {
            return Err(Error::NotArbiter);
        }
        let mut s = t.subs.get(sub).ok_or(Error::NotFound)?;
        if s.status != SubStatus::Disputed {
            return Err(Error::NotDisputed);
        }
        let worker = s.worker.clone();
        let (mut paid_worker, mut paid_owner) = (0i128, 0i128);
        if worker_wins {
            paid_worker = s.deposit;
            if t.status == TaskStatus::Open {
                paid_worker += t.reward;
            }
            pay(&env, &t.token, &worker, paid_worker);
            s.status = SubStatus::WorkerWon;
            t.subs.set(sub, s);
            if t.status == TaskStatus::Open {
                return_pending(&env, &mut t, Some(sub));
                t.status = TaskStatus::Done;
                t.winner = Some(sub);
            }
            record(&env, &worker, field::PASSED, 0);
        } else {
            paid_owner = s.deposit;
            pay(&env, &t.token, &t.owner, paid_owner);
            s.status = SubStatus::OwnerWon;
            t.subs.set(sub, s);
            record(&env, &worker, field::FAILED, 0);
        }
        save_task(&env, &t);
        DisputeResolved { id: task, sub, worker, worker_wins, paid_worker, paid_owner }
            .publish(&env);
        Ok(())
    }

    /// Anyone, after the window with no dispute: the deposit goes to the owner.
    pub fn finalize_rejection(env: Env, task: u64, sub: u32) -> Result<(), Error> {
        let mut t = load_task(&env, task)?;
        let mut s = t.subs.get(sub).ok_or(Error::NotFound)?;
        if s.status != SubStatus::Rejected {
            return Err(Error::NotRejected);
        }
        if now(&env) < s.rejected_at + DISPUTE_SECS {
            return Err(Error::WindowOpen);
        }
        pay(&env, &t.token, &t.owner, s.deposit);
        s.status = SubStatus::Forfeited;
        let worker = s.worker.clone();
        let forfeited = s.deposit;
        t.subs.set(sub, s);
        save_task(&env, &t);
        record(&env, &worker, field::FAILED, 0);
        RejectionFinalized { id: task, sub, worker, forfeited }.publish(&env);
        Ok(())
    }

    /// Refund the reward and return pending deposits. Refused while any
    /// rejection is inside its dispute window or disputed.
    pub fn cancel_task(env: Env, owner: Address, task: u64) -> Result<(), Error> {
        owner.require_auth();
        let mut t = load_task(&env, task)?;
        if owner != t.owner {
            return Err(Error::NotOwner);
        }
        if t.status != TaskStatus::Open {
            return Err(Error::TaskNotOpen);
        }
        if open_rejection(&env, &t) {
            return Err(Error::RejectionPending);
        }
        pay(&env, &t.token, &owner, t.reward);
        let deposits = return_pending(&env, &mut t, None);
        t.status = TaskStatus::Cancelled;
        save_task(&env, &t);
        TaskCancelled { id: task, owner, refunded: t.reward, deposits_returned: deposits }
            .publish(&env);
        Ok(())
    }

    pub fn task(env: Env, id: u64) -> Result<Task, Error> {
        load_task(&env, id)
    }

    pub fn task_count(env: Env) -> u64 {
        env.storage().instance().get(&Key::NextTask).unwrap_or(0)
    }

    // ============================================================== purchases

    /// Lock `amount` against `key_hash = sha256(key)`; `ct_hash` names the ciphertext.
    pub fn lock_purchase(
        env: Env,
        buyer: Address,
        provider: Address,
        token: Address,
        amount: i128,
        key_hash: BytesN<32>,
        ct_hash: BytesN<32>,
        expiry: u64,
    ) -> Result<u64, Error> {
        buyer.require_auth();
        if amount <= 0 {
            return Err(Error::BadAmount);
        }
        if expiry <= now(&env) {
            return Err(Error::BadDeadline);
        }
        pull(&env, &token, &buyer, amount);
        let id = next_id(&env, &Key::NextPurchase);
        let p = Purchase {
            id,
            buyer: buyer.clone(),
            provider: provider.clone(),
            token: token.clone(),
            amount,
            key_hash: key_hash.clone(),
            ct_hash: ct_hash.clone(),
            expiry,
            status: PurchaseStatus::Locked,
            key: None,
            created_at: now(&env),
            settled_at: 0,
        };
        save_purchase(&env, &p);
        PurchaseLocked { id, buyer, provider, token, amount, key_hash, ct_hash, expiry }
            .publish(&env);
        Ok(id)
    }

    /// The provider reveals `key` (sha256(key) == key_hash) and is paid.
    pub fn reveal(env: Env, provider: Address, id: u64, key: BytesN<32>) -> Result<(), Error> {
        provider.require_auth();
        let mut p = load_purchase(&env, id)?;
        if provider != p.provider {
            return Err(Error::NotProvider);
        }
        if p.status != PurchaseStatus::Locked {
            return Err(Error::NotLocked);
        }
        if now(&env) > p.expiry {
            return Err(Error::PurchaseExpired);
        }
        let h: BytesN<32> = env.crypto().sha256(&key.clone().into()).into();
        if h != p.key_hash {
            return Err(Error::BadKey);
        }
        pay(&env, &p.token, &provider, p.amount);
        p.status = PurchaseStatus::Revealed;
        p.key = Some(key.clone());
        p.settled_at = now(&env);
        save_purchase(&env, &p);
        PurchaseRevealed { id, provider, amount: p.amount, key }.publish(&env);
        Ok(())
    }

    /// Anyone, after expiry, if the key was never revealed: refund the buyer.
    pub fn refund_purchase(env: Env, id: u64) -> Result<(), Error> {
        let mut p = load_purchase(&env, id)?;
        if p.status != PurchaseStatus::Locked {
            return Err(Error::NotLocked);
        }
        if now(&env) <= p.expiry {
            return Err(Error::NotExpired);
        }
        pay(&env, &p.token, &p.buyer, p.amount);
        p.status = PurchaseStatus::Refunded;
        p.settled_at = now(&env);
        save_purchase(&env, &p);
        PurchaseRefunded { id, buyer: p.buyer.clone(), amount: p.amount }.publish(&env);
        Ok(())
    }

    pub fn purchase(env: Env, id: u64) -> Result<Purchase, Error> {
        load_purchase(&env, id)
    }

    pub fn purchase_count(env: Env) -> u64 {
        env.storage().instance().get(&Key::NextPurchase).unwrap_or(0)
    }
}

impl Escrow {
    fn reviewable(j: &Job, idx: u32) -> Result<Milestone, Error> {
        if idx >= j.milestones.len() {
            return Err(Error::BadIndex);
        }
        if !decidable(j, idx) {
            return Err(Error::JobNotOpen);
        }
        let m = j.milestones.get(idx).unwrap();
        if m.kind != KIND_BUYER_REVIEW {
            return Err(Error::WrongKind);
        }
        if m.status != MsStatus::Delivered {
            return Err(Error::NotDelivered);
        }
        Ok(m)
    }
}

#[cfg(test)]
mod test;
