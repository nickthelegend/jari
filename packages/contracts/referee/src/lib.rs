//! Pumasi referee: a verifier that holds no key.
//!
//! The escrow pays a milestone when a listed verifier attests a pass. Every
//! other Pumasi verifier is a program with a key, so the buyer trusts whoever
//! runs it. The referee is a contract: it is listed as the milestone's only
//! verifier, it reads the task and the worker's answer from its own storage,
//! runs the check itself, and calls `escrow.attest` as itself. In that same
//! transaction the escrow pays the worker or refunds the buyer. Nobody can
//! argue with it, bribe it or switch it off, and **anyone** may press
//! `check(job, idx)`: the call takes no evidence, so there is nothing to forge.
//!
//! Two kinds of work, both slow to do by hand and cheap to check:
//!
//! * `Quotes`: copy at least `need` passages out of a text, each word for word,
//!   each holding a given word, none overlapping. One changed letter fails.
//! * `Invoices`: say which invoice lines add up exactly to a payment.
//!
//! Flow: `post` (buyer: opens the escrow job and stores the task) →
//! `hand_in` (worker: stores the answer and delivers its hash) → `check`
//! (anyone). `attach` stores the task of a job opened directly on the escrow
//! (for example by a budget), if the task hashes to the milestone's
//! `check_hash`. `judge` is the check as a pure view.
#![no_std]

use pumasi_common::{bump, bump_instance};
use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, vec, xdr::ToXdr, Address,
    Bytes, BytesN, Env, IntoVal, TryFromVal, Val, Vec,
};

/// The live escrow (vendor/pumasi/escrow.wasm, the deployed bytes).
pub mod escrow {
    soroban_sdk::contractimport!(
        file = "../vendor/pumasi/escrow.wasm",
        sha256 = "8df8f857eaa7412f54823834b5d1f1eb1810d064e16d5ea0eef06f7e0ddced01"
    );
}

pub const MAX_TEXT: u32 = 4_096;
pub const MAX_WORD: u32 = 40;
pub const MAX_QUOTES: u32 = 8;
pub const MAX_QUOTE: u32 = 600;
pub const MAX_LINES: u32 = 40;

/// Verdict codes. 0 is a pass; every other code names the first thing wrong.
pub mod code {
    pub const PASS: u32 = 0;
    /// Fewer quotes than the task needs. `at` = how many there are.
    pub const TOO_FEW: u32 = 1;
    /// Quote `item` is shorter than `min_len`. `at` = its length.
    pub const TOO_SHORT: u32 = 2;
    /// Quote `item` is not in the text where it says it is. `at` = the byte
    /// offset in the text of the first difference.
    pub const NOT_IN_TEXT: u32 = 3;
    /// Quote `item` does not hold the word. `at` = where the quote starts.
    pub const NO_WORD: u32 = 4;
    /// Quote `item` starts before the previous one ends. `at` = its start.
    pub const OVERLAP: u32 = 5;
    /// Line `item` of the answer is not a line of the task, or is out of
    /// order or repeated. `at` = the line number given.
    pub const BAD_LINE: u32 = 6;
    /// The lines do not add up to the payment. `at` = their sum.
    pub const WRONG_TOTAL: u32 = 7;
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// The task is empty, too big or cannot be passed by any answer.
    BadTask = 1,
    /// The answer is empty, too big or of the other kind.
    BadAnswer = 2,
    /// No task is stored for this job milestone.
    NoTask = 3,
    /// check() before the worker handed in an answer.
    NoAnswer = 4,
    /// This milestone already has a task (attach) or an answer (hand_in).
    AlreadyFiled = 5,
    /// The task does not hash to check_hash, or the answer to result_hash.
    HashMismatch = 6,
    /// attach(): the milestone does not list this contract as a verifier.
    NotReferee = 7,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct QuoteTask {
    pub text: Bytes,
    /// Every quote must hold this word (ASCII case is ignored); empty = any quote.
    pub word: Bytes,
    pub need: u32,
    pub min_len: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct InvoiceTask {
    /// Invoice amounts, in any fixed unit, all > 0.
    pub lines: Vec<i128>,
    pub payment: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Task {
    Quotes(QuoteTask),
    Invoices(InvoiceTask),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Quote {
    /// Byte offset of the quote in the text.
    pub at: u32,
    pub text: Bytes,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Answer {
    /// In the order they appear in the text.
    Quotes(Vec<Quote>),
    /// Indices into `InvoiceTask::lines`, ascending.
    Invoices(Vec<u32>),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Verdict {
    pub pass: bool,
    pub code: u32,
    /// Which quote or answer line (0-based) the code is about.
    pub item: u32,
    /// The offset, length, count or sum the code is about.
    pub at: i128,
}

#[contracttype]
#[derive(Clone)]
enum Key {
    Escrow,
    Task(u64, u32),
    Answer(u64, u32),
    Verdict(u64, u32),
}

#[contractevent(topics = ["referee", "post"])]
pub struct Posted {
    #[topic]
    pub id: u64,
    #[topic]
    pub provider: Address,
    pub idx: u32,
    pub task_hash: BytesN<32>,
}

#[contractevent(topics = ["referee", "handin"])]
pub struct HandedIn {
    #[topic]
    pub id: u64,
    pub idx: u32,
    pub provider: Address,
    pub answer_hash: BytesN<32>,
}

#[contractevent(topics = ["referee", "check"])]
pub struct Checked {
    #[topic]
    pub id: u64,
    pub idx: u32,
    pub pass: bool,
    pub code: u32,
    pub item: u32,
    pub at: i128,
    pub report_hash: BytesN<32>,
}

fn sha<T: ToXdr>(env: &Env, v: &T) -> BytesN<32>
where
    T: Clone,
{
    env.crypto().sha256(&v.clone().to_xdr(env)).to_bytes()
}

fn escrow_id(env: &Env) -> Address {
    env.storage().instance().get(&Key::Escrow).unwrap()
}

fn load<V: TryFromVal<Env, Val>>(env: &Env, k: &Key) -> Option<V> {
    env.storage().persistent().get(k)
}

fn save<V: IntoVal<Env, Val>>(env: &Env, k: &Key, v: &V) {
    env.storage().persistent().set(k, v);
    bump(env, k);
    bump_instance(env);
}

/// A task somebody could pass, inside the size limits.
fn valid_task(t: &Task) -> Result<(), Error> {
    let ok = match t {
        Task::Quotes(q) => {
            let len = q.text.len();
            len > 0
                && len <= MAX_TEXT
                && q.word.len() <= MAX_WORD
                && q.need >= 1
                && q.need <= MAX_QUOTES
                && q.min_len >= 1
                && q.min_len <= MAX_QUOTE
                && q.need * q.min_len <= len
        }
        Task::Invoices(m) => {
            let n = m.lines.len();
            let mut sum: i128 = 0;
            for v in m.lines.iter() {
                if v <= 0 {
                    return Err(Error::BadTask);
                }
                sum = sum.checked_add(v).ok_or(Error::BadTask)?;
            }
            n > 0 && n <= MAX_LINES && m.payment > 0 && m.payment <= sum
        }
    };
    if ok {
        Ok(())
    } else {
        Err(Error::BadTask)
    }
}

/// An answer of the task's kind, inside the size limits. Whether it is right is the check's job.
fn valid_answer(t: &Task, a: &Answer) -> Result<(), Error> {
    let ok = match (t, a) {
        (Task::Quotes(_), Answer::Quotes(qs)) => {
            !qs.is_empty()
                && qs.len() <= MAX_QUOTES
                && qs.iter().all(|q| !q.text.is_empty() && q.text.len() <= MAX_QUOTE)
        }
        (Task::Invoices(_), Answer::Invoices(ls)) => !ls.is_empty() && ls.len() <= MAX_LINES,
        _ => false,
    };
    if ok {
        Ok(())
    } else {
        Err(Error::BadAnswer)
    }
}

fn read<const N: usize>(b: &Bytes, buf: &mut [u8; N]) -> usize {
    let n = b.len() as usize;
    b.copy_into_slice(&mut buf[..n]);
    n
}

fn holds(hay: &[u8], word: &[u8]) -> bool {
    word.is_empty() || hay.windows(word.len()).any(|w| w.eq_ignore_ascii_case(word))
}

fn fail(code: u32, item: u32, at: i128) -> Verdict {
    Verdict { pass: false, code, item, at }
}

const PASS: Verdict = Verdict { pass: true, code: code::PASS, item: 0, at: 0 };

fn judge_quotes(t: &QuoteTask, qs: &Vec<Quote>) -> Verdict {
    if qs.len() < t.need {
        return fail(code::TOO_FEW, 0, qs.len() as i128);
    }
    let mut w = [0u8; MAX_WORD as usize];
    let wn = read(&t.word, &mut w);
    let mut end: u32 = 0;
    for (i, q) in qs.iter().enumerate() {
        let i = i as u32;
        let len = q.text.len();
        if len < t.min_len {
            return fail(code::TOO_SHORT, i, len as i128);
        }
        let mut said = [0u8; MAX_QUOTE as usize];
        let n = read(&q.text, &mut said);
        // what the text really says there (shorter if the quote runs off the end)
        let stop = q.at.saturating_add(len).min(t.text.len());
        let mut real = [0u8; MAX_QUOTE as usize];
        let m = if q.at < stop { read(&t.text.slice(q.at..stop), &mut real) } else { 0 };
        if said[..n] != real[..m] {
            let same = said[..n].iter().zip(real[..m].iter()).take_while(|(a, b)| a == b).count();
            return fail(code::NOT_IN_TEXT, i, q.at as i128 + same as i128);
        }
        if !holds(&said[..n], &w[..wn]) {
            return fail(code::NO_WORD, i, q.at as i128);
        }
        if q.at < end {
            return fail(code::OVERLAP, i, q.at as i128);
        }
        end = q.at + len;
    }
    PASS
}

fn judge_invoices(t: &InvoiceTask, ls: &Vec<u32>) -> Verdict {
    let mut next: u32 = 0;
    let mut sum: i128 = 0;
    for (i, l) in ls.iter().enumerate() {
        if l < next || l >= t.lines.len() {
            return fail(code::BAD_LINE, i as u32, l as i128);
        }
        // cannot overflow: valid_task checked the sum of every line
        sum += t.lines.get(l).unwrap();
        next = l + 1;
    }
    if sum != t.payment {
        return fail(code::WRONG_TOTAL, 0, sum);
    }
    PASS
}

fn judge(t: &Task, a: &Answer) -> Result<Verdict, Error> {
    match (t, a) {
        (Task::Quotes(t), Answer::Quotes(a)) => Ok(judge_quotes(t, a)),
        (Task::Invoices(t), Answer::Invoices(a)) => Ok(judge_invoices(t, a)),
        _ => Err(Error::BadAnswer),
    }
}

#[contract]
pub struct Referee;

#[contractimpl]
impl Referee {
    pub fn __constructor(env: Env, escrow: Address) {
        env.storage().instance().set(&Key::Escrow, &escrow);
        bump_instance(&env);
    }

    pub fn escrow(env: Env) -> Address {
        escrow_id(&env)
    }

    /// Open a one-milestone escrow job that only this contract can decide, and
    /// store its task. Pulls `amount` of `token` from the buyer into the escrow.
    pub fn post(
        env: Env,
        buyer: Address,
        provider: Address,
        token: Address,
        amount: i128,
        task: Task,
        deadline: u64,
    ) -> Result<u64, Error> {
        buyer.require_auth();
        valid_task(&task)?;
        let task_hash = sha(&env, &task);
        let me = env.current_contract_address();
        let id = escrow::Client::new(&env, &escrow_id(&env)).open_job(
            &buyer,
            &provider,
            &token,
            &task_hash,
            &vec![
                &env,
                escrow::MilestoneIn {
                    amount,
                    kind: 0, // TestHash: check_hash commits to the test
                    check_hash: task_hash.clone(),
                    verifiers: vec![&env, me],
                    threshold: 1,
                    fee: 0,
                },
            ],
            &deadline,
        );
        save(&env, &Key::Task(id, 0), &task);
        Posted { id, provider, idx: 0, task_hash }.publish(&env);
        Ok(id)
    }

    /// Store the task of a job somebody opened directly on the escrow. Anyone
    /// may: the task must hash to the milestone's `check_hash`.
    pub fn attach(env: Env, job: u64, idx: u32, task: Task) -> Result<(), Error> {
        valid_task(&task)?;
        if env.storage().persistent().has(&Key::Task(job, idx)) {
            return Err(Error::AlreadyFiled);
        }
        let j = escrow::Client::new(&env, &escrow_id(&env)).job(&job);
        let m = j.milestones.get(idx).ok_or(Error::NoTask)?;
        if !m.verifiers.contains(env.current_contract_address()) {
            return Err(Error::NotReferee);
        }
        let task_hash = sha(&env, &task);
        if m.check_hash != task_hash {
            return Err(Error::HashMismatch);
        }
        save(&env, &Key::Task(job, idx), &task);
        Posted { id: job, provider: j.provider, idx, task_hash }.publish(&env);
        Ok(())
    }

    /// The worker hands in the answer: it is stored here for anyone to read,
    /// and its hash is delivered to the escrow in the same transaction (unless
    /// the worker already delivered that hash).
    pub fn hand_in(
        env: Env,
        provider: Address,
        job: u64,
        idx: u32,
        answer: Answer,
    ) -> Result<(), Error> {
        provider.require_auth();
        let task: Task = load(&env, &Key::Task(job, idx)).ok_or(Error::NoTask)?;
        if env.storage().persistent().has(&Key::Answer(job, idx)) {
            return Err(Error::AlreadyFiled);
        }
        valid_answer(&task, &answer)?;
        let answer_hash = sha(&env, &answer);
        let esc = escrow::Client::new(&env, &escrow_id(&env));
        let j = esc.job(&job);
        let m = j.milestones.get(idx).ok_or(Error::NoTask)?;
        match m.result_hash {
            // delivered before: only the answer that was delivered may be filed
            Some(h) if h != answer_hash => return Err(Error::HashMismatch),
            Some(_) => {}
            None => esc.deliver(&provider, &job, &idx, &answer_hash),
        }
        save(&env, &Key::Answer(job, idx), &answer);
        HandedIn { id: job, idx, provider: j.provider, answer_hash }.publish(&env);
        Ok(())
    }

    /// Anyone: run the check. On a pass the escrow pays the worker, on a fail
    /// it refunds the buyer, in this transaction. A second call is refused by
    /// the escrow.
    pub fn check(env: Env, job: u64, idx: u32) -> Result<Verdict, Error> {
        let task: Task = load(&env, &Key::Task(job, idx)).ok_or(Error::NoTask)?;
        let answer: Answer = load(&env, &Key::Answer(job, idx)).ok_or(Error::NoAnswer)?;
        let v = judge(&task, &answer)?;
        let report_hash = sha(&env, &v);
        escrow::Client::new(&env, &escrow_id(&env)).attest(
            &env.current_contract_address(),
            &job,
            &idx,
            &v.pass,
            &report_hash,
        );
        save(&env, &Key::Verdict(job, idx), &v);
        Checked { id: job, idx, pass: v.pass, code: v.code, item: v.item, at: v.at, report_hash }
            .publish(&env);
        Ok(v)
    }

    /// The check itself, as a view: what would this answer get?
    pub fn judge(_env: Env, task: Task, answer: Answer) -> Result<Verdict, Error> {
        valid_task(&task)?;
        valid_answer(&task, &answer)?;
        judge(&task, &answer)
    }

    pub fn task(env: Env, job: u64, idx: u32) -> Option<Task> {
        load(&env, &Key::Task(job, idx))
    }

    pub fn answer(env: Env, job: u64, idx: u32) -> Option<Answer> {
        load(&env, &Key::Answer(job, idx))
    }

    pub fn verdict(env: Env, job: u64, idx: u32) -> Option<Verdict> {
        load(&env, &Key::Verdict(job, idx))
    }
}

#[cfg(test)]
mod test;
