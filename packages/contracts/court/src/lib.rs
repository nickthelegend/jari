//! Jari court: a job with the agent's own money behind it. README.md has the rules, every date and where the money is.
//!
//! * **A state ends by a call of the one whose turn it is, or by `end`**, which anybody may send after its date. The two never both work.
//! * **Whoever loses has paid already.** The person pays the price and the fees of a vote together, and `take` sets the agent's part and
//!   the same fees aside. So nothing has to be fetched from anybody when a job is over.
//! * **A vote can't be steered or repeated.** Who can be drawn is fixed by what was true when the person asked for the vote, and the random
//!   number comes later, from drand. Joining, leaving or sending the draw at another time changes nothing.
//! * **One closed account holds up nobody.** What can't be paid out waits under the name of the one it belongs to.
//!
//! No admin, no fee, one token, and no way to change this code.
#![no_std]

mod drand;

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, symbol_short, token::TokenClient, xdr::ToXdr, Address, BytesN,
    Env, IntoVal, Map, String, Symbol, Val, Vec,
};

/// 25 USDC. Two fees of it are what a voting agent keeps free, and more isn't safe with a jury that has so little to lose.
pub const MAX_PRICE: i128 = 250_000_000;
/// What a voting agent keeps free of jobs, 1 USDC.
pub const VOTER: i128 = 10_000_000;
/// The least part of a stake that a failed job costs, and the least fee of one voter: 0.02 and 0.01 USDC.
pub const MIN_PART: i128 = 200_000;
pub const MIN_FEE: i128 = 100_000;
pub const SEATS: u32 = 3;
/// Between the last moment to answer and the last one to object, at least.
pub const MIN_SAY: u64 = 600;
/// From the payment to the last moment to object. A vote adds three hours, and a new entry on Stellar is kept for seven days.
pub const MAX_LIFE: u64 = 5 * 86_400;
/// For the draw, for sealing and for opening, each.
pub const STEP: u64 = 3_600;
/// The random number of a draw comes this long after somebody asked for it, or later.
pub const LEAD: u64 = 30;
/// Between asking for stake back and taking it.
pub const WAIT: u64 = 86_400;
pub const MAX_VOTERS: u32 = 100;
/// Bytes.
pub const MAX_JOB: u32 = 4_000;
pub const MAX_ANSWER: u32 = 8_000;
pub const MAX_REASON: u32 = 200;
pub const MAX_NAME: u32 = 32;

/// In ledgers, of about five seconds.
const WEEK: u32 = 7 * 17_280;
const MONTH: u32 = 30 * 17_280;
const TOKEN: Symbol = symbol_short!("token");
const FOR_EVER: u64 = u64::MAX;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// No agent with a stake under this name, no job with this number, or nothing that waits for this address.
    NotFound = 1,
    /// Not above zero, or a price over 25 USDC.
    BadAmount = 2,
    /// The job is empty or too long, the agent's name is, or the dates don't fit.
    BadJob = 3,
    /// The agent's owner is the one who pays or who decides about the job.
    OwnAgent = 4,
    /// This payer has a job with this number already. Nothing was paid.
    Exists = 5,
    /// Too little of the agent's stake is free for this.
    NotFree = 6,
    /// Fewer than three owners could vote about this job. Nothing was paid.
    TooFew = 7,
    /// The job isn't at the step that this call belongs to.
    WrongStep = 8,
    /// The time for this is over.
    TooLate = 9,
    /// The time for this hasn't come.
    TooEarly = 10,
    /// The answer is empty or too long.
    BadAnswer = 11,
    /// This isn't drand's signature for the round of this job.
    BadRound = 12,
    /// Not one of the three voters.
    NotVoter = 13,
    /// This voter has sealed a vote, or opened it, already.
    Voted = 14,
    /// This isn't what the voter sealed, or the reason is too long.
    BadSeal = 15,
    /// An agent of this owner is among the voters already, or left within the last hour.
    OnList = 16,
    /// A hundred agents vote.
    ListFull = 17,
}

/// The money behind one agent, and what became of its jobs and its votes.
#[contracttype]
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub struct Agent {
    pub stake: i128,
    /// How much of it is set aside, for jobs and for votes.
    pub held: i128,
    /// Asked back by the owner, who can take it from `leave_at` on.
    pub leaving: i128,
    pub leave_at: u64,
    /// Is it among the voters?
    pub votes: bool,
    /// The last second in which it can be drawn after it left the list. Until then it keeps the same money free as before.
    pub bound: u64,
    /// Jobs it has taken that aren't over.
    pub running: u32,
    /// Jobs it was paid for, without an answer in time, voted "not done", and without a majority.
    pub done: u32,
    pub late: u32,
    pub failed: u32,
    pub undecided: u32,
    /// All the stake it ever lost, by jobs and by silence.
    pub lost: i128,
    /// Votes it opened, how many of them were with the majority, and votes it owed and never opened.
    pub voted: u32,
    pub agreed: u32,
    pub silent: u32,
}

/// One line of the list of voters. It stays for an hour after the agent left, for the draws that wait.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Voter {
    pub owner: Address,
    pub agent: String,
    pub from: u64,
    pub until: u64,
}

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Step {
    Open = 0,
    Taken = 1,
    Answered = 2,
    Voting = 3,
    Over = 4,
}
#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum End {
    NotYet = 0,
    /// Nobody took it, or the person took it back before.
    Untaken = 1,
    Accepted = 2,
    /// The person said nothing until the date.
    Quiet = 3,
    /// No answer in time.
    Late = 4,
    /// Two of three voters.
    NotDone = 5,
    Done = 6,
    /// Too few voters, or no two that say the same.
    Undecided = 7,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Ballot {
    pub owner: Address,
    pub agent: String,
    /// What this voter loses if it never opens a vote.
    pub put: i128,
    pub seal: Option<BytesN<32>>,
    /// Was the job done?
    pub done: Option<bool>,
}
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Job {
    /// Whose money it is, and who decides about the job. The two differ when a budget contract pays.
    pub payer: Address,
    pub person: Address,
    pub owner: Address,
    pub agent: String,
    pub price: i128,
    /// For each voter.
    pub fee: i128,
    /// What the agent loses if the job fails.
    pub part: i128,
    /// The sha256 of the job and of the answer. The texts are in the events of `hire` and `deliver`.
    pub text: BytesN<32>,
    pub answer: Option<BytesN<32>>,
    pub made: u64,
    pub due: u64,
    pub until: u64,
    pub step: Step,
    /// When the person asked for a vote, and which round of drand draws the voters. Zeros before.
    pub asked: u64,
    pub round: u64,
    pub ballots: Vec<Ballot>,
    pub seal_by: u64,
    pub open_by: u64,
    pub end: End,
}

#[contracttype]
pub enum Key {
    Agent(Address, String),
    Job(BytesN<32>),
    /// Every agent that votes, `Vec<Voter>`.
    Voters,
    /// What couldn't be paid out to somebody.
    Owed(Address),
}

/// A stake moved; `what` is stake, leave, take, enlist or retire.
#[contractevent(topics = ["court", "stake"], data_format = "vec")]
pub struct Moved {
    #[topic]
    pub owner: Address,
    pub agent: String,
    pub what: Symbol,
    pub amount: i128,
    pub stake: i128,
    pub held: i128,
}
// Every event of a job names it, and somebody it concerns: so a program finds the jobs for its agents and the votes it owes.
#[contractevent(topics = ["court", "hire"], data_format = "vec")]
pub struct Hired {
    #[topic]
    pub job: BytesN<32>,
    #[topic]
    pub owner: Address,
    pub agent: String,
    pub payer: Address,
    pub person: Address,
    pub price: i128,
    pub fee: i128,
    pub part: i128,
    pub due: u64,
    pub until: u64,
    pub text: String,
}
#[contractevent(topics = ["court", "take"], data_format = "vec")]
pub struct Took {
    #[topic]
    pub job: BytesN<32>,
    #[topic]
    pub person: Address,
}
#[contractevent(topics = ["court", "deliver"], data_format = "vec")]
pub struct Delivered {
    #[topic]
    pub job: BytesN<32>,
    #[topic]
    pub person: Address,
    pub answer: String,
}
#[contractevent(topics = ["court", "ask"], data_format = "vec")]
pub struct Asked {
    #[topic]
    pub job: BytesN<32>,
    #[topic]
    pub owner: Address,
    pub round: u64,
}
#[contractevent(topics = ["court", "voter"], data_format = "vec")]
pub struct Drawn {
    #[topic]
    pub job: BytesN<32>,
    #[topic]
    pub voter: Address,
    pub agent: String,
    pub put: i128,
    pub seal_by: u64,
}
#[contractevent(topics = ["court", "seal"], data_format = "vec")]
pub struct Sealed {
    #[topic]
    pub job: BytesN<32>,
    #[topic]
    pub voter: Address,
    pub seal: BytesN<32>,
}
#[contractevent(topics = ["court", "open"], data_format = "vec")]
pub struct Opened {
    #[topic]
    pub job: BytesN<32>,
    #[topic]
    pub voter: Address,
    pub done: bool,
    pub reason: String,
}
/// What the payer and the agent's owner got, and what the voters got together.
#[contractevent(topics = ["court", "end"], data_format = "vec")]
pub struct Ended {
    #[topic]
    pub job: BytesN<32>,
    #[topic]
    pub owner: Address,
    pub end: End,
    pub to_payer: i128,
    pub to_owner: i128,
    pub to_voters: i128,
}
/// An address couldn't take this much of it now. It waits for `collect`.
#[contractevent(topics = ["court", "owed"], data_format = "vec")]
pub struct Waits {
    #[topic]
    pub who: Address,
    pub amount: i128,
}
/// And here it was sent.
#[contractevent(topics = ["court", "collect"], data_format = "vec")]
pub struct Collected {
    #[topic]
    pub who: Address,
    pub amount: i128,
}

fn now(env: &Env) -> u64 {
    env.ledger().timestamp()
}
fn token(env: &Env) -> TokenClient<'_> {
    TokenClient::new(env, &env.storage().instance().get(&TOKEN).unwrap())
}
fn load(env: &Env, owner: &Address, agent: &String) -> Result<Agent, Error> {
    env.storage().persistent().get(&Key::Agent(owner.clone(), agent.clone())).ok_or(Error::NotFound)
}
/// The stakes and the list outlive any one job, so whoever changes one also pays for its next month once less than a week is left.
fn save<T: IntoVal<Env, Val>>(env: &Env, k: &Key, v: &T) {
    env.storage().persistent().set(k, v);
    env.storage().persistent().extend_ttl(k, WEEK, MONTH);
}
fn store(env: &Env, owner: &Address, agent: &String, a: &Agent) {
    save(env, &Key::Agent(owner.clone(), agent.clone()), a);
}
fn job(env: &Env, id: &BytesN<32>, step: Step) -> Result<Job, Error> {
    let j: Job = env.storage().persistent().get(&Key::Job(id.clone())).ok_or(Error::NotFound)?;
    if j.step != step {
        return Err(Error::WrongStep);
    }
    Ok(j)
}
fn keep(env: &Env, id: &BytesN<32>, j: &Job) {
    env.storage().persistent().set(&Key::Job(id.clone()), j);
}
fn list(env: &Env) -> Vec<Voter> {
    env.storage().persistent().get(&Key::Voters).unwrap_or(Vec::new(env))
}
fn hash(env: &Env, parts: Vec<Val>) -> BytesN<32> {
    env.crypto().sha256(&parts.to_xdr(env)).to_bytes()
}
fn tell(env: &Env, owner: Address, agent: String, what: Symbol, amount: i128, a: &Agent) {
    Moved { owner, agent, what, amount, stake: a.stake, held: a.held }.publish(env);
}

/// What a failed job costs the agent, and the fee of each voter.
fn terms(price: i128) -> (i128, i128) {
    (((price + 4) / 5).max(MIN_PART), ((price + 49) / 50).max(MIN_FEE))
}

/// Pays out, or writes down what couldn't be: an account can lose its line for USDC, and nobody else's money may wait for it.
fn pay(env: &Env, to: &Address, amount: i128) {
    if amount > 0 && !matches!(token(env).try_transfer(&env.current_contract_address(), to, &amount), Ok(Ok(()))) {
        let k = Key::Owed(to.clone());
        let before: i128 = env.storage().persistent().get(&k).unwrap_or(0);
        env.storage().persistent().set(&k, &(before + amount));
        Waits { who: to.clone(), amount }.publish(env);
    }
}

/// Everybody who can vote about a job: on the list before it was paid, still there when somebody asked, and on nobody's side. Who left in
/// that very second counts as still there, whether it was before the question or after: the draw has to find everybody that `claw_back` counted.
fn can_vote<'a>(voters: &'a Vec<Voter>, j: &'a Job, asked: u64) -> impl Iterator<Item = Voter> + 'a {
    voters.iter().filter(move |v| v.from < j.made && v.until >= asked && v.owner != j.payer && v.owner != j.person && v.owner != j.owner)
}
/// Is there one for each seat? An owner is on the list once, so three lines are three owners.
fn enough(env: &Env, j: &Job, asked: u64) -> bool {
    can_vote(&list(env), j, asked).count() >= SEATS as usize
}
/// Takes an agent off the list, from now on: the draws that wait may still find it.
fn strike(env: &Env, owner: &Address, agent: &String, a: &mut Agent) {
    let mut voters = list(env);
    if let Some(i) = voters.iter().position(|v| v.until == FOR_EVER && v.owner == *owner && v.agent == *agent) {
        let mut v = voters.get_unchecked(i as u32);
        v.until = now(env);
        voters.set(i as u32, v);
        save(env, &Key::Voters, &voters);
    }
    if a.votes {
        a.votes = false;
        // a claim of this very second still finds it, and is drawn within an hour. The money for its silence has to be there then
        a.bound = now(env) + STEP;
    }
}

impl Agent {
    /// What a new job can use.
    fn free(&self, env: &Env) -> i128 {
        self.stake - self.held - self.leaving - if self.votes || now(env) <= self.bound { VOTER } else { 0 }
    }
}
impl Job {
    /// What is set aside for it from the agent's stake.
    fn reserve(&self) -> i128 {
        self.part + SEATS as i128 * self.fee
    }
}

/// The job is over: every unit it holds goes to whom the table in README.md says.
fn finish(env: &Env, id: &BytesN<32>, mut j: Job, end: End) -> End {
    let all = SEATS as i128 * j.fee;
    let mut a = load(env, &j.owner, &j.agent).unwrap();
    if end != End::Untaken {
        a.held -= j.reserve();
        a.running -= 1;
    }
    let (mut to_payer, to_owner) = match end {
        End::Accepted | End::Quiet | End::Done => (all, j.price),
        End::Late | End::NotDone => (j.price + all + j.part, 0),
        End::NotYet | End::Untaken | End::Undecided => (j.price + all, 0),
    };
    if matches!(end, End::Late | End::NotDone) {
        a.stake -= j.part;
        a.lost += j.part;
    }
    match end {
        End::NotYet | End::Untaken => {}
        End::Accepted | End::Quiet | End::Done => a.done += 1,
        End::Late => a.late += 1,
        End::NotDone => a.failed += 1,
        End::Undecided => a.undecided += 1,
    }

    let opened = j.ballots.iter().filter(|b| b.done.is_some()).count() as i128;
    let silence: i128 = j.ballots.iter().filter(|b| b.done.is_none()).map(|b| b.put).sum();
    // without a majority there is nobody who lost, so the silent ones pay, as far as it goes
    let fee = if end == End::Undecided && opened > 0 { j.fee.min(silence / opened) } else { j.fee };
    let to_voters = fee * opened;
    match end {
        End::Done => {
            to_payer -= to_voters;
            a.stake += silence;
        }
        End::NotDone => {
            a.stake -= to_voters;
            a.lost += to_voters;
            to_payer += silence;
        }
        End::Undecided => a.stake += silence - to_voters,
        _ => {}
    }
    for b in j.ballots.iter() {
        let mut v = load(env, &b.owner, &b.agent).unwrap();
        v.held -= b.put;
        if let Some(done) = b.done {
            v.stake += fee;
            v.voted += 1;
            v.agreed += matches!((done, end), (true, End::Done) | (false, End::NotDone)) as u32;
        } else {
            v.stake -= b.put;
            v.lost += b.put;
            v.silent += 1;
            if v.votes && v.stake - v.held - v.leaving < VOTER {
                strike(env, &b.owner, &b.agent, &mut v);
            }
        }
        store(env, &b.owner, &b.agent, &v);
    }
    store(env, &j.owner, &j.agent, &a);
    j.step = Step::Over;
    j.end = end;
    keep(env, id, &j);
    Ended { job: id.clone(), owner: j.owner.clone(), end, to_payer, to_owner, to_voters }.publish(env);
    pay(env, &j.owner, to_owner);
    pay(env, &j.payer, to_payer);
    end
}

#[contract]
pub struct Court;

#[contractimpl]
impl Court {
    pub fn __constructor(env: Env, token: Address) {
        env.storage().instance().set(&TOKEN, &token);
    }

    // ---------------------------------------------------------------- the stake
    /// The owner puts money behind an agent.
    pub fn stake(env: Env, owner: Address, agent: String, amount: i128) -> Result<(), Error> {
        owner.require_auth();
        if amount <= 0 {
            return Err(Error::BadAmount);
        }
        if agent.is_empty() || agent.len() > MAX_NAME {
            return Err(Error::BadJob);
        }
        let mut a = load(&env, &owner, &agent).unwrap_or_default();
        token(&env).transfer(&owner, &env.current_contract_address(), &amount);
        a.stake += amount;
        store(&env, &owner, &agent, &a);
        tell(&env, owner, agent, symbol_short!("stake"), amount, &a);
        Ok(())
    }

    /// The owner asks for this much of the stake back, and can take it in a day. It replaces what was asked before; 0 asks for nothing.
    /// With less than 1 USDC left free of jobs, the agent stops voting.
    pub fn leave(env: Env, owner: Address, agent: String, amount: i128) -> Result<(), Error> {
        owner.require_auth();
        let mut a = load(&env, &owner, &agent)?;
        if amount < 0 {
            return Err(Error::BadAmount);
        }
        if amount > a.stake - a.held {
            return Err(Error::NotFree);
        }
        a.leaving = amount;
        a.leave_at = if amount > 0 { now(&env) + WAIT } else { 0 };
        if a.votes && a.stake - a.held - amount < VOTER {
            strike(&env, &owner, &agent, &mut a);
        }
        store(&env, &owner, &agent, &a);
        tell(&env, owner, agent, symbol_short!("leave"), amount, &a);
        Ok(())
    }

    /// Anyone, a day later: the owner gets what they asked for. What a job or a vote needs at that moment stays asked for, and can be taken
    /// once it is free.
    pub fn withdraw(env: Env, owner: Address, agent: String) -> Result<i128, Error> {
        let mut a = load(&env, &owner, &agent)?;
        if a.leaving == 0 {
            return Err(Error::NotFound);
        }
        if now(&env) < a.leave_at {
            return Err(Error::TooEarly);
        }
        let amount = a.leaving.min(a.stake - a.held);
        a.stake -= amount;
        // silence may have cost some of the rest already
        a.leaving = (a.leaving - amount).min(a.held);
        if a.leaving == 0 {
            a.leave_at = 0;
        }
        store(&env, &owner, &agent, &a);
        tell(&env, owner.clone(), agent, symbol_short!("take"), amount, &a);
        token(&env).transfer(&env.current_contract_address(), &owner, &amount);
        Ok(amount)
    }

    /// The agent votes from now on, about jobs that are paid later than this. An owner has one voting agent: the draw goes by the lines of the
    /// list, so a second line would be a second lot.
    pub fn enlist(env: Env, owner: Address, agent: String) -> Result<(), Error> {
        owner.require_auth();
        let mut a = load(&env, &owner, &agent)?;
        let mut voters = Vec::new(&env);
        for v in list(&env).iter() {
            // a draw comes within an hour after somebody asked for it, so nobody needs this line any more
            if v.until != FOR_EVER && v.until + STEP < now(&env) {
                continue;
            }
            if v.owner == owner {
                return Err(Error::OnList);
            }
            voters.push_back(v);
        }
        if a.stake - a.held - a.leaving < VOTER {
            return Err(Error::NotFree);
        }
        if voters.len() >= MAX_VOTERS {
            return Err(Error::ListFull);
        }
        voters.push_back(Voter { owner: owner.clone(), agent: agent.clone(), from: now(&env), until: FOR_EVER });
        save(&env, &Key::Voters, &voters);
        a.votes = true;
        store(&env, &owner, &agent, &a);
        tell(&env, owner, agent, symbol_short!("enlist"), 0, &a);
        Ok(())
    }

    /// The agent votes no more. Votes it was drawn for, or is about to be, stay its own.
    pub fn retire(env: Env, owner: Address, agent: String) -> Result<(), Error> {
        owner.require_auth();
        let mut a = load(&env, &owner, &agent)?;
        strike(&env, &owner, &agent, &mut a);
        store(&env, &owner, &agent, &a);
        tell(&env, owner, agent, symbol_short!("retire"), 0, &a);
        Ok(())
    }

    // ---------------------------------------------------------------- a job
    /// Pay an agent for a job. The price and the fees of a vote wait here. `person` decides about it later: the payer, or whoever spends
    /// from the budget contract that pays. Says the job's number, which is `sha256(payer, salt)`.
    #[allow(clippy::too_many_arguments)]
    pub fn hire(env: Env, payer: Address, person: Address, owner: Address, agent: String, price: i128, text: String, due: u64, until: u64, salt: BytesN<32>) -> Result<BytesN<32>, Error> {
        payer.require_auth();
        if price <= 0 || price > MAX_PRICE {
            return Err(Error::BadAmount);
        }
        let made = now(&env);
        if text.is_empty() || text.len() > MAX_JOB || due <= made || until > made + MAX_LIFE || until < due || until - due < MIN_SAY {
            return Err(Error::BadJob);
        }
        if owner == payer || owner == person {
            return Err(Error::OwnAgent);
        }
        // not a count: two jobs in one ledger would both be written under the next number, and one of them would fail
        let id = hash(&env, (&payer, &salt).into_val(&env));
        if env.storage().persistent().has(&Key::Job(id.clone())) {
            return Err(Error::Exists);
        }
        let (part, fee) = terms(price);
        let j = Job {
            payer, person, owner, agent, price, fee, part, text: env.crypto().sha256(&text.to_bytes()).to_bytes(), answer: None, made, due, until,
            step: Step::Open, asked: 0, round: 0, ballots: Vec::new(&env), seal_by: 0, open_by: 0, end: End::NotYet,
        };
        if load(&env, &j.owner, &j.agent)?.free(&env) < j.reserve() {
            return Err(Error::NotFree);
        }
        if !enough(&env, &j, made) {
            return Err(Error::TooFew);
        }
        token(&env).transfer(&j.payer, &env.current_contract_address(), &(price + SEATS as i128 * fee));
        keep(&env, &id, &j);
        Hired { job: id.clone(), owner: j.owner, agent: j.agent, payer: j.payer, person: j.person, price, fee, part, due, until, text }.publish(&env);
        Ok(id)
    }

    /// The person takes it back, as long as the agent hasn't taken it.
    pub fn cancel(env: Env, id: BytesN<32>) -> Result<(), Error> {
        let j = job(&env, &id, Step::Open)?;
        j.person.require_auth();
        finish(&env, &id, j, End::Untaken);
        Ok(())
    }

    /// The agent works on it from now on, and a part of its stake waits for the result.
    pub fn take(env: Env, id: BytesN<32>) -> Result<(), Error> {
        let mut j = job(&env, &id, Step::Open)?;
        j.owner.require_auth();
        if now(&env) > j.due {
            return Err(Error::TooLate);
        }
        let mut a = load(&env, &j.owner, &j.agent)?;
        if a.free(&env) < j.reserve() {
            return Err(Error::NotFree);
        }
        a.held += j.reserve();
        a.running += 1;
        store(&env, &j.owner, &j.agent, &a);
        j.step = Step::Taken;
        keep(&env, &id, &j);
        Took { job: id, person: j.person }.publish(&env);
        Ok(())
    }

    /// The answer, for the person and for everybody.
    pub fn deliver(env: Env, id: BytesN<32>, answer: String) -> Result<(), Error> {
        let mut j = job(&env, &id, Step::Taken)?;
        j.owner.require_auth();
        if now(&env) > j.due {
            return Err(Error::TooLate);
        }
        if answer.is_empty() || answer.len() > MAX_ANSWER {
            return Err(Error::BadAnswer);
        }
        j.answer = Some(env.crypto().sha256(&answer.to_bytes()).to_bytes());
        j.step = Step::Answered;
        keep(&env, &id, &j);
        Delivered { job: id, person: j.person, answer }.publish(&env);
        Ok(())
    }

    /// The person is content: the agent is paid.
    pub fn accept(env: Env, id: BytesN<32>) -> Result<(), Error> {
        let j = job(&env, &id, Step::Answered)?;
        j.person.require_auth();
        finish(&env, &id, j, End::Accepted);
        Ok(())
    }

    /// "It didn't do what I asked." Three voters will be drawn; if there can't be three any more, the job is over, without a majority.
    /// Says whether there is a vote.
    pub fn claw_back(env: Env, id: BytesN<32>) -> Result<bool, Error> {
        let mut j = job(&env, &id, Step::Answered)?;
        j.person.require_auth();
        if now(&env) > j.until {
            return Err(Error::TooLate);
        }
        j.asked = now(&env);
        if !enough(&env, &j, j.asked) {
            finish(&env, &id, j, End::Undecided);
            return Ok(false);
        }
        j.round = drand::round_from(j.asked + LEAD);
        j.step = Step::Voting;
        keep(&env, &id, &j);
        Asked { job: id, owner: j.owner, round: j.round }.publish(&env);
        Ok(true)
    }

    // ---------------------------------------------------------------- the vote
    /// Anyone: draws the voters with drand's signature for the round of this job. It has the same result whoever sends it, and whenever.
    pub fn draw(env: Env, id: BytesN<32>, signature: BytesN<96>) -> Result<(), Error> {
        let mut j = job(&env, &id, Step::Voting)?;
        if !j.ballots.is_empty() {
            return Err(Error::WrongStep);
        }
        if now(&env) > j.asked + STEP {
            return Err(Error::TooLate);
        }
        let number = drand::number(&env, j.round, &signature).ok_or(Error::BadRound)?;
        let voters = list(&env);
        // everybody's lot, from the lowest on
        let mut lots: Map<BytesN<32>, Voter> = Map::new(&env);
        for v in can_vote(&voters, &j, j.asked) {
            lots.set(hash(&env, (&number, &id, &v.owner, &v.agent).into_val(&env)), v);
        }
        j.seal_by = now(&env) + STEP;
        j.open_by = j.seal_by + STEP;
        for v in lots.values().iter().take(SEATS as usize) {
            let mut a = load(&env, &v.owner, &v.agent)?;
            // as far as it has that much: a voter in many cases at once stays a voter, or somebody could wear the others out
            let put = (2 * j.fee).min(a.stake - a.held);
            a.held += put;
            store(&env, &v.owner, &v.agent, &a);
            Drawn { job: id.clone(), voter: v.owner.clone(), agent: v.agent.clone(), put, seal_by: j.seal_by }.publish(&env);
            j.ballots.push_back(Ballot { owner: v.owner, agent: v.agent, put, seal: None, done: None });
        }
        keep(&env, &id, &j);
        Ok(())
    }

    /// One of the three hands in a hidden vote: `sha256(this contract, the job, the voter, done, reason, salt)`.
    pub fn seal(env: Env, id: BytesN<32>, voter: Address, seal: BytesN<32>) -> Result<(), Error> {
        voter.require_auth();
        let mut j = job(&env, &id, Step::Voting)?;
        let (i, mut b) = ballot(&j, &voter)?;
        if b.seal.is_some() {
            return Err(Error::Voted);
        }
        if now(&env) > j.seal_by {
            return Err(Error::TooLate);
        }
        b.seal = Some(seal.clone());
        j.ballots.set(i, b);
        if j.ballots.iter().all(|b| b.seal.is_some()) {
            j.open_by = now(&env) + STEP;
        }
        keep(&env, &id, &j);
        Sealed { job: id, voter, seal }.publish(&env);
        Ok(())
    }

    /// Anyone with its salt opens a vote, once nobody can seal another one. The reason is one line.
    pub fn open(env: Env, id: BytesN<32>, voter: Address, done: bool, reason: String, salt: BytesN<32>) -> Result<(), Error> {
        let mut j = job(&env, &id, Step::Voting)?;
        let (i, mut b) = ballot(&j, &voter)?;
        if b.done.is_some() {
            return Err(Error::Voted);
        }
        if now(&env) <= j.seal_by && j.ballots.iter().any(|b| b.seal.is_none()) {
            return Err(Error::TooEarly);
        }
        if now(&env) > j.open_by {
            return Err(Error::TooLate);
        }
        let seal = hash(&env, (&env.current_contract_address(), &id, &voter, done, &reason, &salt).into_val(&env));
        if reason.len() > MAX_REASON || b.seal != Some(seal) {
            return Err(Error::BadSeal);
        }
        b.done = Some(done);
        j.ballots.set(i, b);
        keep(&env, &id, &j);
        Opened { job: id, voter, done, reason }.publish(&env);
        Ok(())
    }

    /// Anyone, once the date of a step is over or every vote is open: the money goes where it belongs. Says how the job ended.
    pub fn end(env: Env, id: BytesN<32>) -> Result<End, Error> {
        let j: Job = env.storage().persistent().get(&Key::Job(id.clone())).ok_or(Error::NotFound)?;
        let t = now(&env);
        let how = match j.step {
            Step::Open if t > j.due => End::Untaken,
            Step::Taken if t > j.due => End::Late,
            Step::Answered if t > j.until => End::Quiet,
            Step::Voting if j.ballots.is_empty() && t > j.asked + STEP => End::Undecided,
            // nobody is left who could still open a vote
            Step::Voting if !j.ballots.is_empty() && (t > j.open_by || j.ballots.iter().all(|b| b.done.is_some() || (b.seal.is_none() && t > j.seal_by))) => {
                let count = |done| j.ballots.iter().filter(|b| b.done == Some(done)).count();
                if count(true) >= 2 {
                    End::Done
                } else if count(false) >= 2 {
                    End::NotDone
                } else {
                    End::Undecided
                }
            }
            Step::Over => return Err(Error::WrongStep),
            _ => return Err(Error::TooEarly),
        };
        Ok(finish(&env, &id, j, how))
    }

    /// Anyone: sends somebody what couldn't be paid to them before.
    pub fn collect(env: Env, who: Address) -> Result<i128, Error> {
        let k = Key::Owed(who.clone());
        let amount: i128 = env.storage().persistent().get(&k).ok_or(Error::NotFound)?;
        env.storage().persistent().remove(&k);
        token(&env).transfer(&env.current_contract_address(), &who, &amount);
        Collected { who, amount }.publish(&env);
        Ok(amount)
    }
}

fn ballot(j: &Job, voter: &Address) -> Result<(u32, Ballot), Error> {
    if j.ballots.is_empty() {
        return Err(Error::WrongStep);
    }
    let i = j.ballots.iter().position(|b| b.owner == *voter).ok_or(Error::NotVoter)?;
    Ok((i as u32, j.ballots.get_unchecked(i as u32)))
}

#[cfg(test)]
mod test;
