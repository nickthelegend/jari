//! With a real Stellar Asset Contract token, our real budget contract, and signatures that drand really published. Each way to cheat is tried
//! here, by name, and after every step the money is added up again.
extern crate std;
use super::*;
use pumasi_budget::{Budget, BudgetClient, Caps};
use soroban_sdk::{
    testutils::{storage::Persistent as _, Address as _, Events as _, IssuerFlags, Ledger, MockAuth, MockAuthInvoke},
    token::StellarAssetClient,
    vec,
    xdr::ScVal,
    Bytes, TryFromVal, TryIntoVal,
};
use std::{cell::RefCell, string::String as Text, vec::Vec as StdVec};

const U: i128 = 10_000_000;
const PRICE: i128 = U;
/// A fifth and a fiftieth of it.
const PART: i128 = U / 5;
const FEE: i128 = U / 50;
const DAY: u64 = 86_400;

/// When somebody asks for a vote, and what drand published for the round that follows: the round, its signature, its random number.
fn drand_at(i: usize) -> (u64, u64, [u8; 96], [u8; 32]) {
    let line = include_str!("../testdata/drand.txt").lines().nth(i + 1).unwrap();
    let f: StdVec<&str> = line.split(' ').collect();
    let hex = |s: &str| (0..s.len() / 2).map(|i| u8::from_str_radix(&s[2 * i..2 * i + 2], 16).unwrap()).collect::<StdVec<u8>>();
    (f[0].parse().unwrap(), f[1].parse().unwrap(), hex(f[2]).try_into().unwrap(), hex(f[3]).try_into().unwrap())
}

struct W {
    env: Env,
    c: CourtClient<'static>,
    usdc: Address,
    /// The one with the agent "reviewer" and 10 USDC behind it.
    owner: Address,
    /// Five owners with one voting agent each, 2 USDC behind it.
    v: StdVec<Address>,
    /// Three people with 1,000 USDC.
    p: StdVec<Address>,
    stakes: RefCell<StdVec<(Address, String)>>,
    jobs: RefCell<StdVec<BytesN<32>>>,
}
type Votes = [Option<bool>; 3];
const YES: Option<bool> = Some(true);
const NO: Option<bool> = Some(false);

fn start() -> W {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(drand_at(0).0 - 3 * 3_600);
    let sac = env.register_stellar_asset_contract_v2(Address::generate(&env));
    sac.issuer().set_flag(IssuerFlags::RevocableFlag);
    let usdc = sac.address();
    // this crate's code, or the built file that COURT_WASM names, the one that is deployed
    let id = match std::env::var("COURT_WASM") {
        Ok(file) => env.register(std::fs::read(file).unwrap().as_slice(), (usdc.clone(),)),
        Err(_) => env.register(Court, (usdc.clone(),)),
    };
    let c = CourtClient::new(&env, &id);
    let many = |n: usize| (0..n).map(|_| Address::generate(&env)).collect::<StdVec<_>>();
    let (owner, v, p) = (Address::generate(&env), many(5), many(3));
    let w = W { env, c, usdc, owner, v, p, stakes: Default::default(), jobs: Default::default() };
    w.p.iter().for_each(|a| w.mint(a, 1_000 * U));
    w.back(&w.owner, "reviewer", 10 * U);
    w
}
/// The same, with five who vote.
fn world() -> W {
    let w = start();
    for a in w.v.clone() {
        w.join(&a, "voter");
    }
    w.at(w.now() + 60);
    w
}

impl W {
    fn s(&self, s: &str) -> String {
        String::from_str(&self.env, s)
    }
    fn now(&self) -> u64 {
        self.env.ledger().timestamp()
    }
    fn at(&self, t: u64) {
        assert!(t >= self.now(), "time only goes forward");
        self.env.ledger().set_timestamp(t);
    }
    fn mint(&self, a: &Address, amount: i128) {
        StellarAssetClient::new(&self.env, &self.usdc).mint(a, &amount);
    }
    fn has(&self, a: &Address) -> i128 {
        TokenClient::new(&self.env, &self.usdc).balance(a)
    }
    fn back(&self, owner: &Address, agent: &str, amount: i128) {
        self.mint(owner, amount);
        self.c.stake(owner, &self.s(agent), &amount);
        let k = (owner.clone(), self.s(agent));
        if !self.stakes.borrow().contains(&k) {
            self.stakes.borrow_mut().push(k);
        }
    }
    fn join(&self, owner: &Address, agent: &str) {
        self.back(owner, agent, 2 * U);
        self.c.enlist(owner, &self.s(agent));
    }
    fn agent(&self, owner: &Address, agent: &str) -> Agent {
        self.env.as_contract(&self.c.address, || load(&self.env, owner, &self.s(agent))).unwrap()
    }
    fn me(&self) -> Agent {
        self.agent(&self.owner, "reviewer")
    }
    fn job(&self, id: &BytesN<32>) -> Job {
        self.env.as_contract(&self.c.address, || self.env.storage().persistent().get(&Key::Job(id.clone()))).unwrap()
    }
    fn owed(&self, a: &Address) -> i128 {
        self.env.as_contract(&self.c.address, || self.env.storage().persistent().get(&Key::Owed(a.clone()))).unwrap_or(0)
    }
    fn salt(&self, n: u32) -> BytesN<32> {
        let mut b = [7u8; 32];
        b[..4].copy_from_slice(&n.to_be_bytes());
        BytesN::from_array(&self.env, &b)
    }
    /// The contract holds every stake, every job that isn't over and what couldn't be paid. Nothing more, nothing less.
    fn sound(&self) {
        let mut all: i128 = 0;
        for (o, a) in self.stakes.borrow().iter() {
            let x = self.env.as_contract(&self.c.address, || load(&self.env, o, a)).unwrap();
            assert!(x.held >= 0 && x.stake >= x.held && x.leaving >= 0, "{x:?}");
            assert!(x.held > 0 || x.running == 0, "{x:?}");
            all += x.stake;
        }
        for j in self.jobs.borrow().iter().map(|id| self.job(id)).filter(|j| j.step != Step::Over) {
            all += j.price + 3 * j.fee;
        }
        let everybody = self.p.iter().chain(self.v.iter()).chain([&self.owner]);
        assert_eq!(self.has(&self.c.address), all + everybody.map(|a| self.owed(a)).sum::<i128>());
    }

    /// p[i] orders a job from the reviewer, to be answered in 900 seconds, with 1,100 more to object.
    fn try_hire(&self, i: usize, price: i128) -> Result<BytesN<32>, Error> {
        let n = self.jobs.borrow().len() as u32;
        let (p, t) = (&self.p[i], self.now());
        let id = match self.c.try_hire(p, p, &self.owner, &self.s("reviewer"), &price, &self.s("Name three rivers."), &(t + 900), &(t + 2_000), &self.salt(n)) {
            Ok(id) => id.unwrap(),
            Err(e) => return Err(e.unwrap()),
        };
        self.jobs.borrow_mut().push(id.clone());
        self.sound();
        Ok(id)
    }
    fn hire(&self, i: usize) -> BytesN<32> {
        self.try_hire(i, PRICE).unwrap()
    }
    fn deliver(&self, id: &BytesN<32>) {
        self.c.deliver(id, &self.s("Rhine, Nile, Han."));
    }
    /// A job with its answer, and now is the i-th time at which somebody can ask for a vote.
    fn answered(&self, i: usize) -> BytesN<32> {
        self.at(drand_at(i).0 - 1_000);
        let id = self.hire(0);
        self.c.take(&id);
        self.deliver(&id);
        self.at(drand_at(i).0);
        id
    }
    fn draw(&self, id: &BytesN<32>, i: usize) {
        self.c.draw(id, &BytesN::from_array(&self.env, &drand_at(i).2));
    }
    /// The same, somebody has asked, and three voters are drawn.
    fn voting(&self, i: usize) -> BytesN<32> {
        let id = self.answered(i);
        assert!(self.c.claw_back(&id));
        self.at(self.now() + 40);
        self.draw(&id, i);
        self.sound();
        id
    }
    fn voters(&self, id: &BytesN<32>) -> StdVec<Address> {
        self.job(id).ballots.iter().map(|b| b.owner).collect()
    }
    fn seal_of(&self, id: &BytesN<32>, voter: &Address, done: bool, reason: &str, salt: u32) -> BytesN<32> {
        let parts: Vec<Val> = (&self.c.address, id, voter, done, self.s(reason), self.salt(salt)).into_val(&self.env);
        self.env.crypto().sha256(&parts.to_xdr(&self.env)).to_bytes()
    }
    fn seal(&self, id: &BytesN<32>, voter: &Address, done: bool) {
        self.c.seal(id, voter, &self.seal_of(id, voter, done, "Because.", 1));
    }
    fn open(&self, id: &BytesN<32>, voter: &Address, done: bool) {
        self.c.open(id, voter, &done, &self.s("Because."), &self.salt(1));
    }
    /// The three seal and open, None says nothing at all, and the job ends.
    fn vote(&self, id: &BytesN<32>, votes: Votes) -> End {
        let who = self.voters(id);
        for (a, v) in who.iter().zip(votes) {
            v.inspect(|v| self.seal(id, a, *v));
        }
        if votes.contains(&None) {
            assert_eq!(self.c.try_end(id), Err(Ok(Error::TooEarly)));
            self.at(self.job(id).seal_by + 1);
        }
        for (a, v) in who.iter().zip(votes) {
            if let Some(v) = v {
                assert_eq!(self.c.try_end(id), Err(Ok(Error::TooEarly)));
                self.open(id, a, v);
            }
        }
        let end = self.c.end(id);
        self.sound();
        end
    }
    /// What somebody has now, less what they had.
    fn since(&self, a: &Address, before: i128) -> i128 {
        self.has(a) - before
    }
    fn close(&self, a: &Address, closed: bool) {
        StellarAssetClient::new(&self.env, &self.usdc).set_authorized(a, &!closed);
    }
}

// -------------------------------------------------------------------- the six ways a job ends

#[test]
fn accepted_and_the_agent_is_paid() {
    let w = world();
    let id = w.hire(0);
    assert_eq!(w.has(&w.p[0]), 1_000 * U - PRICE - 3 * FEE);
    let j = w.job(&id);
    assert_eq!((j.price, j.part, j.fee, j.step, j.end), (PRICE, PART, FEE, Step::Open, End::NotYet));
    w.c.take(&id);
    let a = w.me();
    assert_eq!((a.stake, a.held, a.running), (10 * U, PART + 3 * FEE, 1));
    w.deliver(&id);
    assert_eq!(w.job(&id).answer, Some(w.env.crypto().sha256(&w.s("Rhine, Nile, Han.").to_bytes()).to_bytes()));
    w.c.accept(&id);
    w.sound();
    assert_eq!((w.has(&w.p[0]), w.has(&w.owner)), (1_000 * U - PRICE, PRICE));
    assert_eq!(w.me(), Agent { stake: 10 * U, done: 1, ..Default::default() });
    assert_eq!((w.job(&id).step, w.job(&id).end), (Step::Over, End::Accepted));
}

#[test]
fn silence_until_the_date_pays_the_agent() {
    let w = world();
    let id = w.hire(0);
    w.c.take(&id);
    w.deliver(&id);
    w.at(w.job(&id).until);
    assert_eq!(w.c.try_end(&id), Err(Ok(Error::TooEarly)));
    w.at(w.now() + 1);
    assert_eq!(w.c.try_claw_back(&id), Err(Ok(Error::TooLate)));
    assert_eq!(w.c.end(&id), End::Quiet);
    w.sound();
    assert_eq!((w.has(&w.p[0]), w.has(&w.owner), w.me().held), (1_000 * U - PRICE, PRICE, 0));
}

#[test]
fn no_answer_in_time_costs_the_agent_a_part_of_its_stake() {
    let w = world();
    let id = w.hire(0);
    w.c.take(&id);
    w.at(w.job(&id).due);
    assert_eq!(w.c.try_end(&id), Err(Ok(Error::TooEarly)));
    w.at(w.now() + 1);
    assert_eq!(w.c.try_deliver(&id, &w.s("Sorry, here it is.")), Err(Ok(Error::TooLate)));
    assert_eq!(w.c.end(&id), End::Late);
    w.sound();
    assert_eq!((w.has(&w.p[0]), w.has(&w.owner)), (1_000 * U + PART, 0));
    assert_eq!(w.me(), Agent { stake: 10 * U - PART, lost: PART, late: 1, ..Default::default() });
}

#[test]
fn nobody_took_it() {
    let w = world();
    let (a, b) = (w.hire(0), w.hire(1));
    w.c.cancel(&a);
    w.sound();
    assert_eq!(w.c.try_take(&a), Err(Ok(Error::WrongStep)));
    w.at(w.job(&b).due);
    assert_eq!(w.c.try_end(&b), Err(Ok(Error::TooEarly)));
    w.at(w.now() + 1);
    assert_eq!(w.c.try_take(&b), Err(Ok(Error::TooLate)));
    assert_eq!(w.c.end(&b), End::Untaken);
    w.sound();
    assert_eq!((w.has(&w.p[0]), w.has(&w.p[1])), (1_000 * U, 1_000 * U));
    assert_eq!(w.me(), Agent { stake: 10 * U, ..Default::default() });
    // once taken, there is no way back but time
    let c = w.hire(0);
    w.c.take(&c);
    assert_eq!(w.c.try_cancel(&c), Err(Ok(Error::WrongStep)));
}

#[test]
fn voted_not_done() {
    let w = world();
    let id = w.voting(0);
    let who = w.voters(&id);
    assert_eq!(w.vote(&id, [NO, YES, NO]), End::NotDone);
    // the price, the fees and the part; the agent also paid the three voters
    assert_eq!((w.has(&w.p[0]), w.has(&w.owner)), (1_000 * U + PART, 0));
    assert_eq!(w.me(), Agent { stake: 10 * U - PART - 3 * FEE, lost: PART + 3 * FEE, failed: 1, ..Default::default() });
    for (a, agreed) in who.iter().zip([1, 0, 1]) {
        assert_eq!(w.agent(a, "voter"), Agent { stake: 2 * U + FEE, votes: true, voted: 1, agreed, ..Default::default() });
    }
}

#[test]
fn voted_done() {
    let w = world();
    let id = w.voting(0);
    let who = w.voters(&id);
    assert_eq!(w.vote(&id, [YES, YES, YES]), End::Done);
    assert_eq!((w.has(&w.p[0]), w.has(&w.owner)), (1_000 * U - PRICE - 3 * FEE, PRICE));
    assert_eq!(w.me(), Agent { stake: 10 * U, done: 1, ..Default::default() });
    assert!(who.iter().all(|a| w.agent(a, "voter").stake == 2 * U + FEE));
}

// -------------------------------------------------------------------- voters who don't do their part

#[test]
fn a_silent_voter_pays_the_side_that_won() {
    // done: the agent gets it, and the person pays two voters
    let w = world();
    let id = w.voting(0);
    let who = w.voters(&id);
    assert_eq!(w.agent(&who[1], "voter").held, 2 * FEE);
    assert_eq!(w.vote(&id, [YES, None, YES]), End::Done);
    assert_eq!((w.has(&w.p[0]), w.has(&w.owner), w.me().stake), (1_000 * U - PRICE - 2 * FEE, PRICE, 10 * U + 2 * FEE));
    assert_eq!(w.agent(&who[1], "voter"), Agent { stake: 2 * U - 2 * FEE, votes: true, lost: 2 * FEE, silent: 1, ..Default::default() });
    // not done: the person gets it, and the agent pays two voters
    let w = world();
    let id = w.voting(0);
    assert_eq!(w.vote(&id, [None, NO, NO]), End::NotDone);
    assert_eq!((w.has(&w.p[0]), w.me().stake), (1_000 * U + PART + 2 * FEE, 10 * U - PART - 2 * FEE));
}

#[test]
fn a_sealed_vote_that_is_never_opened_is_silence() {
    let w = world();
    let id = w.voting(0);
    let who = w.voters(&id);
    who.iter().for_each(|a| w.seal(&id, a, true));
    w.open(&id, &who[0], true);
    w.open(&id, &who[1], true);
    // two agree already, but the third still has time to open its vote, and to be paid for it
    assert_eq!(w.c.try_end(&id), Err(Ok(Error::TooEarly)));
    w.at(w.job(&id).open_by);
    assert_eq!(w.c.try_end(&id), Err(Ok(Error::TooEarly)));
    w.at(w.now() + 1);
    assert_eq!(w.c.try_open(&id, &who[2], &true, &w.s("Because."), &w.salt(1)), Err(Ok(Error::TooLate)));
    assert_eq!(w.c.end(&id), End::Done);
    w.sound();
    assert_eq!((w.agent(&who[2], "voter").silent, w.agent(&who[2], "voter").lost), (1, 2 * FEE));
}

#[test]
fn no_majority_and_everybody_has_their_own_back() {
    // what the silent ones lose pays those who voted, and the rest is for the agent
    for (votes, voter, agent) in [([YES, NO, None], FEE, 0), ([None, None, YES], FEE, 3 * FEE), ([NO, None, None], FEE, 3 * FEE), ([None, None, None], 0, 6 * FEE)] {
        let w = world();
        let id = w.voting(0);
        let who = w.voters(&id);
        assert_eq!(w.vote(&id, votes), End::Undecided);
        assert_eq!((w.has(&w.p[0]), w.has(&w.owner)), (1_000 * U, 0), "{votes:?}");
        assert_eq!(w.me(), Agent { stake: 10 * U + agent, undecided: 1, ..Default::default() });
        for (a, v) in who.iter().zip(votes) {
            assert_eq!(w.agent(a, "voter").stake, 2 * U + if v.is_some() { voter } else { -2 * FEE });
        }
    }
}

#[test]
fn a_voter_that_lost_too_much_votes_no_more() {
    let w = start();
    for a in &w.v[..3] {
        w.back(a, "voter", U);
        w.c.enlist(a, &w.s("voter"));
    }
    w.at(w.now() + 60);
    let id = w.voting(0);
    // exactly 1 USDC was behind each of them, and 0.04 is gone
    assert_eq!(w.vote(&id, [YES, None, YES]), End::Done);
    let out = w.voters(&id)[1].clone();
    assert!(!w.agent(&out, "voter").votes);
    w.at(w.now() + 60);
    assert_eq!(w.try_hire(1, PRICE), Err(Error::TooFew));
    // it has to wait until no draw can need its old line any more, and to put money in again
    assert_eq!(w.c.try_enlist(&out, &w.s("voter")), Err(Ok(Error::OnList)));
    w.at(w.now() + STEP);
    assert_eq!(w.c.try_enlist(&out, &w.s("voter")), Err(Ok(Error::NotFree)));
    w.back(&out, "voter", 2 * FEE);
    w.c.enlist(&out, &w.s("voter"));
    w.at(w.now() + 1);
    w.hire(1);
}

#[test]
fn a_voter_in_many_cases_loses_what_it_has_and_no_more() {
    // three jobs of 25 USDC, all at once: two fees are 1 USDC, and each voter has 2
    let w = start();
    w.back(&w.owner, "reviewer", 200 * U);
    for a in &w.v[..3] {
        w.join(a, "voter");
    }
    w.at(drand_at(0).0 - 1_000);
    let ids: StdVec<_> = (0..3).map(|i| w.try_hire(i, MAX_PRICE).unwrap()).collect();
    ids.iter().for_each(|id| {
        w.c.take(id);
        w.deliver(id);
    });
    w.at(drand_at(0).0);
    ids.iter().for_each(|id| assert!(w.c.claw_back(id)));
    w.at(w.now() + 30);
    ids.iter().for_each(|id| w.draw(id, 0));
    let puts: StdVec<_> = ids.iter().map(|id| w.job(id).ballots.get(0).unwrap().put).collect();
    assert_eq!(puts, [U, U, 0]);
    // nobody says a word anywhere
    w.at(w.now() + 2 * STEP + 1);
    for id in &ids {
        assert_eq!(w.c.end(id), End::Undecided);
        w.sound();
    }
    assert_eq!((w.agent(&w.v[0], "voter").stake, w.agent(&w.v[0], "voter").silent), (0, 3));
    assert_eq!(w.me().stake, 210 * U + 6 * U);
}

#[test]
fn who_votes_for_nothing_is_paid_as_far_as_the_silent_ones_reach() {
    // one with a stake that covers its silence, and two whose stake was used up elsewhere
    let w = start();
    w.back(&w.owner, "reviewer", 200 * U);
    for a in &w.v[..3] {
        w.join(a, "voter");
    }
    w.at(drand_at(0).0 - 1_000);
    let [a, b, c] = [0, 1, 2].map(|i| w.try_hire(i, MAX_PRICE).unwrap());
    for id in [&a, &b, &c] {
        w.c.take(id);
        w.deliver(id);
    }
    w.at(drand_at(0).0);
    [&a, &b, &c].map(|id| w.c.claw_back(id));
    w.at(w.now() + 30);
    [&a, &b, &c].map(|id| w.draw(id, 0));
    // in the third case nobody has anything left to lose, so there is nothing to pay the one who votes
    let before = w.agent(&w.voters(&c)[0], "voter").stake;
    let voter = w.voters(&c)[0].clone();
    assert_eq!(w.vote(&c, [YES, None, None]), End::Undecided);
    assert_eq!(w.agent(&voter, "voter").stake, before);
}

// -------------------------------------------------------------------- the seals

#[test]
fn a_copied_seal_helps_nobody() {
    let w = world();
    let id = w.voting(0);
    let who = w.voters(&id);
    // the second one hands in what the first one did
    let first = w.seal_of(&id, &who[0], false, "Because.", 1);
    w.c.seal(&id, &who[0], &first);
    w.c.seal(&id, &who[1], &first);
    // and nobody opens a vote as long as another one can be sealed
    assert_eq!(w.c.try_open(&id, &who[0], &false, &w.s("Because."), &w.salt(1)), Err(Ok(Error::TooEarly)));
    w.seal(&id, &who[2], false);
    w.open(&id, &who[0], false);
    // now it knows what is in it, and still can't open it: a seal names its voter
    for done in [true, false] {
        assert_eq!(w.c.try_open(&id, &who[1], &done, &w.s("Because."), &w.salt(1)), Err(Ok(Error::BadSeal)));
    }
    w.open(&id, &who[2], false);
    w.at(w.job(&id).open_by + 1);
    assert_eq!(w.c.end(&id), End::NotDone);
    assert_eq!((w.agent(&who[1], "voter").silent, w.agent(&who[1], "voter").stake), (1, 2 * U - 2 * FEE));
}

#[test]
fn a_vote_is_what_was_sealed() {
    let w = world();
    let id = w.voting(0);
    let who = w.voters(&id);
    let r = || w.s("Because.");
    who.iter().for_each(|a| w.seal(&id, a, true));
    // not the other vote, another reason, another salt, or somebody else
    assert_eq!(w.c.try_open(&id, &who[0], &false, &r(), &w.salt(1)), Err(Ok(Error::BadSeal)));
    assert_eq!(w.c.try_open(&id, &who[0], &true, &w.s("They paid me."), &w.salt(1)), Err(Ok(Error::BadSeal)));
    assert_eq!(w.c.try_open(&id, &who[0], &true, &r(), &w.salt(2)), Err(Ok(Error::BadSeal)));
    assert_eq!(w.c.try_open(&id, &w.p[0], &true, &r(), &w.salt(1)), Err(Ok(Error::NotVoter)));
    // once
    w.open(&id, &who[0], true);
    assert_eq!(w.c.try_open(&id, &who[0], &true, &r(), &w.salt(1)), Err(Ok(Error::Voted)));
    assert_eq!(w.c.try_seal(&id, &who[0], &w.salt(9)), Err(Ok(Error::Voted)));
}

#[test]
fn a_vote_has_its_hour() {
    let w = world();
    let id = w.voting(0);
    let who = w.voters(&id);
    let not = w.v.iter().find(|a| !who.contains(a)).unwrap();
    assert_eq!(w.c.try_seal(&id, not, &w.salt(1)), Err(Ok(Error::NotVoter)));
    let seal_by = w.job(&id).seal_by;
    w.at(seal_by);
    w.seal(&id, &who[0], true);
    w.seal(&id, &who[1], true);
    assert_eq!(w.c.try_open(&id, &who[0], &true, &w.s("Because."), &w.salt(1)), Err(Ok(Error::TooEarly)));
    w.at(seal_by + 1);
    assert_eq!(w.c.try_seal(&id, &who[2], &w.salt(1)), Err(Ok(Error::TooLate)));
    // the third one never sealed a vote, so it has none to open
    assert_eq!(w.c.try_open(&id, &who[2], &true, &w.s("Because."), &w.salt(1)), Err(Ok(Error::BadSeal)));
    w.at(w.job(&id).open_by);
    w.open(&id, &who[0], true);
    w.open(&id, &who[1], true);
    assert_eq!(w.c.end(&id), End::Done);
    w.sound();
}

#[test]
fn a_reason_is_one_line() {
    let w = world();
    let id = w.voting(0);
    let (long, fits) = ("x".repeat(201), "x".repeat(200));
    let who = w.voters(&id);
    w.c.seal(&id, &who[0], &w.seal_of(&id, &who[0], true, &long, 1));
    w.c.seal(&id, &who[1], &w.seal_of(&id, &who[1], true, &fits, 1));
    w.seal(&id, &who[2], true);
    assert_eq!(w.c.try_open(&id, &who[0], &true, &w.s(&long), &w.salt(1)), Err(Ok(Error::BadSeal)));
    w.c.open(&id, &who[1], &true, &w.s(&fits), &w.salt(1));
}

#[test]
fn a_seal_of_one_job_opens_no_other() {
    let w = start();
    for a in &w.v[..3] {
        w.join(a, "voter");
    }
    let (a, b) = (w.voting(1), w.voting(2));
    let who = w.v[0].clone();
    w.c.seal(&b, &who, &w.seal_of(&a, &who, true, "Because.", 1));
    w.seal(&b, &w.v[1], true);
    w.seal(&b, &w.v[2], true);
    assert_eq!(w.c.try_open(&b, &who, &true, &w.s("Because."), &w.salt(1)), Err(Ok(Error::BadSeal)));
}

// -------------------------------------------------------------------- the draw

#[test]
fn drands_number_is_checked() {
    let w = world();
    for i in [0, 1, 50, 99] {
        let (t, round, sig, number) = drand_at(i);
        assert_eq!(drand::round_from(t + LEAD), round);
        let sig = BytesN::from_array(&w.env, &sig);
        assert_eq!(drand::number(&w.env, round, &sig), Some(BytesN::from_array(&w.env, &number)));
        assert_eq!(drand::number(&w.env, round + 1, &sig), None);
    }
    let id = w.answered(0);
    w.c.claw_back(&id);
    let try_draw = |s: [u8; 96]| w.c.try_draw(&id, &BytesN::from_array(&w.env, &s));
    // a real signature of another round
    assert_eq!(try_draw(drand_at(1).2), Err(Ok(Error::BadRound)));
    // the right point, turned over
    let (_, round, sig, _) = drand_at(0);
    let p = Bytes::from_array(&w.env, &sig);
    let minus = (-soroban_sdk::crypto::bls12_381::Bls12381G1Affine::from_bytes(p.try_into().unwrap())).to_bytes().to_array();
    assert_eq!(try_draw(minus), Err(Ok(Error::BadRound)));
    // flags, and a point that isn't on the curve
    for flag in [0x80, 0x40, 0x20] {
        let mut s = sig;
        s[0] |= flag;
        assert_eq!(try_draw(s), Err(Ok(Error::BadRound)));
    }
    // the same point, with p added to one of its coordinates: it would be another number for the same round
    let more = |s: &[u8]| {
        let (mut sum, mut carry) = ([0u8; 48], 0u16);
        for i in (0..48).rev() {
            let n = s[i] as u16 + drand::P[i] as u16 + carry;
            (sum[i], carry) = (n as u8, n >> 8);
        }
        assert_eq!(carry, 0);
        sum
    };
    let mut s = sig;
    s[48..].copy_from_slice(&more(&sig[48..]));
    assert_eq!(try_draw(s), Err(Ok(Error::BadRound)));
    let (_, round_3, mut s, _) = drand_at(3);
    let x = more(&s[..48]);
    s[..48].copy_from_slice(&x);
    assert!(s[0] < 0x20, "this round's x is small enough to pass for one without a flag");
    assert_eq!(drand::number(&w.env, round_3, &BytesN::from_array(&w.env, &s)), None);
    let mut s = sig;
    s[95] ^= 1;
    assert!(try_draw(s).is_err());
    assert!(w.job(&id).ballots.is_empty() && w.job(&id).round == round);
    w.draw(&id, 0);
    assert_eq!(w.job(&id).ballots.len(), 3);
}

#[test]
fn a_draw_happens_once() {
    let w = world();
    let id = w.answered(0);
    let sig = BytesN::from_array(&w.env, &drand_at(0).2);
    assert_eq!(w.c.try_draw(&id, &sig), Err(Ok(Error::WrongStep)));
    w.c.claw_back(&id);
    // no second question about the same job, with another round
    assert_eq!(w.c.try_claw_back(&id), Err(Ok(Error::WrongStep)));
    assert_eq!(w.c.try_accept(&id), Err(Ok(Error::WrongStep)));
    // nobody votes before the draw
    assert_eq!(w.c.try_seal(&id, &w.v[0], &w.salt(1)), Err(Ok(Error::WrongStep)));
    w.at(w.now() + 30);
    w.c.draw(&id, &sig);
    let who = w.voters(&id);
    assert_eq!(w.c.try_draw(&id, &sig), Err(Ok(Error::WrongStep)));
    assert_eq!(w.voters(&id), who);
    w.vote(&id, [NO, NO, NO]);
    for r in [w.c.try_claw_back(&id).map(|_| ()), w.c.try_accept(&id).map(|_| ()), w.c.try_draw(&id, &sig).map(|_| ()), w.c.try_end(&id).map(|_| ()), w.c.try_deliver(&id, &w.s("Again")).map(|_| ())] {
        assert_eq!(r, Err(Ok(Error::WrongStep)));
    }
}

/// The same job with the same number in two worlds, and something else happens between the question and the draw.
fn drawn_after(between: impl Fn(&W)) -> StdVec<usize> {
    let w = world();
    let id = w.answered(0);
    w.c.claw_back(&id);
    between(&w);
    w.draw(&id, 0);
    w.voters(&id).iter().map(|a| w.v.iter().position(|v| v == a).expect("somebody new was drawn")).collect()
}

#[test]
fn nothing_after_the_question_changes_the_draw() {
    let plain = drawn_after(|w| w.at(w.now() + 30));
    assert_eq!(plain.len(), 3);
    // an hour later
    assert_eq!(drawn_after(|w| w.at(w.now() + STEP)), plain);
    // or somebody leaves in the very second of the question, right before or right after it
    let sooner = |w: &W| {
        for a in &w.v {
            w.c.retire(a, &w.s("voter"));
        }
        w.at(w.now() + 30);
    };
    assert_eq!(drawn_after(sooner), plain);
    // those who would be drawn leave as soon as they know
    let leave = |w: &W| {
        w.at(w.now() + 31);
        for i in &plain {
            w.c.retire(&w.v[*i], &w.s("voter"));
        }
        w.at(w.now() + STEP - 31);
    };
    assert_eq!(drawn_after(leave), plain);
    // they ask for all of their money, and somebody new makes the contract tidy its list
    let join = |w: &W| {
        for i in &plain {
            w.c.leave(&w.v[*i], &w.s("voter"), &(2 * U));
        }
        w.at(w.now() + STEP);
        for _ in 0..20 {
            w.join(&Address::generate(&w.env), "new");
        }
    };
    assert_eq!(drawn_after(join), plain);
}

#[test]
fn who_joined_after_the_payment_is_never_drawn() {
    let w = start();
    for a in &w.v[..3] {
        w.join(a, "voter");
    }
    w.at(drand_at(0).0 - 1_000);
    // in the same second as the payment is too late as well
    w.join(&w.v[3], "voter");
    let id = w.hire(0);
    w.c.take(&id);
    w.deliver(&id);
    for _ in 0..30 {
        w.join(&Address::generate(&w.env), "friend");
    }
    w.at(drand_at(0).0);
    w.c.claw_back(&id);
    w.draw(&id, 0);
    assert!(w.voters(&id).iter().all(|a| w.v[..3].contains(a)));
}

#[test]
fn no_side_votes_about_itself() {
    let w = world();
    // both sides are among the voters
    w.join(&w.owner, "mine");
    w.join(&w.p[0], "mine");
    let mut seen = StdVec::new();
    for i in 0..12 {
        let id = w.voting(i);
        let who = w.voters(&id);
        assert!(!who.contains(&w.owner) && !who.contains(&w.p[0]), "a side was drawn");
        seen.extend(who);
        w.vote(&id, [YES, NO, YES]);
    }
    // and it isn't always the same three
    assert!(w.v.iter().all(|a| seen.contains(a)));
}

#[test]
fn an_owner_has_one_lot_however_many_agents() {
    let w = world();
    let v = &w.v[0];
    // the draw goes by the lines of the list, so forty agents of one owner must not be forty lines
    for i in 0..40 {
        let name = std::format!("mine-{i}");
        w.back(v, &name, 2 * U);
        assert_eq!(w.c.try_enlist(v, &w.s(&name)), Err(Ok(Error::OnList)));
    }
    // another one can take the place, once no draw can find the first one any more
    w.c.retire(v, &w.s("voter"));
    w.at(w.now() + STEP);
    assert_eq!(w.c.try_enlist(v, &w.s("mine-0")), Err(Ok(Error::OnList)));
    w.at(w.now() + 1);
    w.c.enlist(v, &w.s("mine-0"));
    assert_eq!(w.c.try_enlist(v, &w.s("voter")), Err(Ok(Error::OnList)));
    let lines = w.env.as_contract(&w.c.address, || list(&w.env));
    assert_eq!(lines.iter().filter(|l| l.owner == *v).count(), 1);
}

#[test]
fn too_few_who_could_vote() {
    let w = start();
    assert_eq!(w.try_hire(0, PRICE), Err(Error::TooFew));
    w.join(&w.v[0], "voter");
    w.join(&w.v[1], "voter");
    // a second agent of the same owner can't join, and those of the sides don't help
    w.back(&w.v[1], "another", 2 * U);
    assert_eq!(w.c.try_enlist(&w.v[1], &w.s("another")), Err(Ok(Error::OnList)));
    w.join(&w.owner, "judge");
    w.join(&w.p[0], "judge");
    w.at(w.now() + 1);
    assert_eq!(w.try_hire(0, PRICE), Err(Error::TooFew));
    assert_eq!(w.has(&w.p[0]), 1_000 * U);
    w.join(&w.v[2], "voter");
    assert_eq!(w.try_hire(0, PRICE), Err(Error::TooFew), "it joined in this very second");
    let id = w.answered(0);
    // one of them leaves before anybody asks: no vote, and each has their own back at once
    w.c.retire(&w.v[2], &w.s("voter"));
    w.at(w.now() + 1);
    assert!(!w.c.claw_back(&id));
    w.sound();
    assert_eq!((w.job(&id).step, w.job(&id).end, w.me().held, w.me().undecided), (Step::Over, End::Undecided, 0, 1));
    assert_eq!((w.has(&w.p[0]), w.has(&w.owner)), (1_000 * U, 0));
}

#[test]
fn nobody_draws_within_the_hour() {
    let w = world();
    let id = w.answered(0);
    w.c.claw_back(&id);
    w.at(w.now() + STEP);
    assert_eq!(w.c.try_end(&id), Err(Ok(Error::TooEarly)));
    w.at(w.now() + 1);
    assert_eq!(w.c.try_draw(&id, &BytesN::from_array(&w.env, &drand_at(0).2)), Err(Ok(Error::TooLate)));
    assert_eq!(w.c.end(&id), End::Undecided);
    w.sound();
    assert_eq!((w.has(&w.p[0]), w.me()), (1_000 * U, Agent { stake: 10 * U, undecided: 1, ..Default::default() }));
}

#[test]
fn a_full_list_of_voters() {
    let w = start();
    for _ in 0..100 {
        w.join(&Address::generate(&w.env), "a-name-as-long-as-a-name-can-be-");
    }
    let one = w.v[0].clone();
    w.back(&one, "voter", 2 * U);
    assert_eq!(w.c.try_enlist(&one, &w.s("voter")), Err(Ok(Error::ListFull)));
    // it can take jobs without voting
    assert!(!w.agent(&one, "voter").votes);
    let id = w.answered(0);
    w.c.claw_back(&id);
    w.env.cost_estimate().budget().reset_unlimited();
    w.draw(&id, 0);
    let cost = w.env.cost_estimate().budget().cpu_instruction_cost();
    std::println!("a draw from 100: {cost} instructions");
    assert!(cost < 200_000_000, "{cost}: half of what one transaction may use");
    w.vote(&id, [NO, NO, YES]);
    // somebody leaves, and an hour later there is room
    let (o, a) = w.stakes.borrow()[1].clone();
    w.c.retire(&o, &a);
    assert_eq!(w.c.try_enlist(&one, &w.s("voter")), Err(Ok(Error::ListFull)));
    w.at(w.now() + STEP + 1);
    w.c.enlist(&one, &w.s("voter"));
    assert_eq!(w.c.try_enlist(&one, &w.s("voter")), Err(Ok(Error::OnList)));
}

// -------------------------------------------------------------------- the stake

#[test]
fn no_more_jobs_than_the_stake_covers() {
    let w = world();
    // each job of 1 USDC sets 0.26 aside: 38 of them fit into 10 USDC. Paid at once, all of them can be: the stake is set aside later
    let ids: StdVec<_> = (0..40).map(|_| w.hire(0)).collect();
    ids[..38].iter().for_each(|id| w.c.take(id));
    assert_eq!(w.me().held, 38 * 2_600_000);
    assert_eq!(w.c.try_take(&ids[38]), Err(Ok(Error::NotFree)));
    // and now nobody can pay for another one either
    assert_eq!(w.try_hire(1, PRICE), Err(Error::NotFree));
    // one job is over, so there is room for one
    w.deliver(&ids[0]);
    w.c.accept(&ids[0]);
    w.c.take(&ids[38]);
    assert_eq!(w.c.try_take(&ids[39]), Err(Ok(Error::NotFree)));
    w.sound();
    // an agent that votes keeps 1 USDC on top
    let v = w.v[0].clone();
    let t = w.now();
    let hire = |price: i128, n: u32| w.c.try_hire(&w.p[2], &w.p[2], &v, &w.s("voter"), &price, &w.s("Hi"), &(t + 60), &(t + 700), &w.salt(1_000 + n));
    assert_eq!(hire(4 * U, 0), Err(Ok(Error::NotFree)), "1.04 of its 2 USDC");
    assert!(hire(38_461_500, 1).is_ok(), "just under 1");
}

#[test]
fn nobody_leaves_with_what_a_job_may_need() {
    let w = world();
    let r = w.s("reviewer");
    let id = w.hire(0);
    w.c.take(&id);
    let held = PART + 3 * FEE;
    assert_eq!(w.c.try_leave(&w.owner, &r, &(10 * U - held + 1)), Err(Ok(Error::NotFree)));
    assert_eq!(w.c.try_leave(&w.owner, &r, &-1), Err(Ok(Error::BadAmount)));
    assert_eq!(w.c.try_withdraw(&w.owner, &r), Err(Ok(Error::NotFound)));
    w.c.leave(&w.owner, &r, &(10 * U - held));
    // what is about to leave covers no new job
    assert_eq!(w.try_hire(1, PRICE), Err(Error::NotFree));
    w.at(w.now() + DAY - 1);
    assert_eq!(w.c.try_withdraw(&w.owner, &r), Err(Ok(Error::TooEarly)));
    w.at(w.now() + 1);
    assert_eq!(w.c.withdraw(&w.owner, &r), 10 * U - held);
    assert_eq!(w.c.try_withdraw(&w.owner, &r), Err(Ok(Error::NotFound)));
    // the job had no answer, and what it cost is still there
    assert_eq!(w.c.end(&id), End::Late);
    w.sound();
    assert_eq!((w.has(&w.p[0]), w.me().stake), (1_000 * U + PART, 3 * FEE));
    // changing one's mind
    w.c.leave(&w.owner, &r, &(3 * FEE));
    w.c.leave(&w.owner, &r, &0);
    w.at(w.now() + DAY);
    assert_eq!(w.c.try_withdraw(&w.owner, &r), Err(Ok(Error::NotFound)));
}

#[test]
fn a_voter_on_its_way_out_still_pays_for_silence() {
    let w = start();
    for a in &w.v[..3] {
        w.join(a, "voter");
    }
    w.at(w.now() + 60);
    let id = w.answered(0);
    w.c.claw_back(&id);
    let v = w.v[0].clone();
    // it asks for everything back between the question and the draw
    w.c.leave(&v, &w.s("voter"), &(2 * U));
    assert!(!w.agent(&v, "voter").votes);
    w.at(w.now() + 30);
    w.draw(&id, 0);
    assert_eq!(w.agent(&v, "voter").held, 2 * FEE);
    w.at(w.now() + 2 * STEP + 1);
    w.c.end(&id);
    w.at(w.now() + DAY);
    assert_eq!(w.c.withdraw(&v, &w.s("voter")), 2 * U - 2 * FEE);
    w.sound();
    assert_eq!(w.agent(&v, "voter").stake, 0);
}

#[test]
fn a_voter_that_left_keeps_the_money_for_its_silence() {
    let w = start();
    for a in &w.v[..3] {
        w.join(a, "voter");
    }
    let id = w.answered(0);
    w.c.claw_back(&id);
    let (v, t) = (w.v[0].clone(), w.now());
    // it knows of the case, leaves the list, and has a friend order something that would tie up all it has
    w.c.retire(&v, &w.s("voter"));
    let friend = |n: u32| w.c.try_hire(&w.p[2], &w.p[2], &v, &w.s("voter"), &(5 * U), &w.s("Hi"), &(t + 5_000), &(t + 6_000), &w.salt(500 + n));
    assert_eq!(friend(0), Err(Ok(Error::NotFree)));
    w.at(t + 30);
    w.draw(&id, 0);
    assert_eq!(w.agent(&v, "voter").held, 2 * FEE);
    w.at(t + STEP);
    assert_eq!(friend(0), Err(Ok(Error::NotFree)));
    // no draw can find it any more. (The other two stay on the list, and somebody new makes three)
    w.join(&w.v[3], "voter");
    w.at(t + STEP + 1);
    assert!(friend(1).is_ok());
}

#[test]
fn a_vote_only_delays_what_the_owner_asked_for() {
    let w = start();
    w.back(&w.owner, "reviewer", 200 * U);
    for a in &w.v[..3] {
        w.join(a, "voter");
    }
    let (v, name) = (w.v[0].clone(), w.s("voter"));
    w.at(drand_at(80).0 - DAY - 1_000);
    w.c.leave(&v, &name, &U);
    w.at(drand_at(80).0 - 1_000);
    let ids = [0, 1].map(|i| w.try_hire(i, MAX_PRICE).unwrap());
    for id in &ids {
        w.c.take(id);
        w.deliver(id);
    }
    w.at(drand_at(80).0);
    ids.each_ref().map(|id| w.c.claw_back(id));
    w.at(w.now() + 30);
    ids.each_ref().map(|id| w.draw(id, 80));
    // its day is over, and both cases need all it has. A stranger who presses now takes nothing away from it
    assert_eq!((w.agent(&v, "voter").held, w.c.withdraw(&v, &name)), (2 * U, 0));
    assert_eq!((w.agent(&v, "voter").leaving, w.has(&v)), (U, 0));
    ids.each_ref().map(|id| w.vote(id, [YES, YES, YES]));
    assert_eq!(w.c.withdraw(&v, &name), U);
    assert_eq!((w.agent(&v, "voter").leaving, w.agent(&v, "voter").leave_at, w.has(&v)), (0, 0, U));
    w.sound();
}

#[test]
fn stakes_and_names() {
    let w = start();
    let a = &w.p[0];
    for bad in [0, -1] {
        assert_eq!(w.c.try_stake(a, &w.s("x"), &bad), Err(Ok(Error::BadAmount)));
    }
    assert_eq!(w.c.try_stake(a, &w.s(""), &U), Err(Ok(Error::BadJob)));
    assert_eq!(w.c.try_stake(a, &w.s(&"x".repeat(33)), &U), Err(Ok(Error::BadJob)));
    w.c.stake(a, &w.s(&"x".repeat(32)), &1);
    assert_eq!(w.c.try_enlist(a, &w.s(&"x".repeat(32))), Err(Ok(Error::NotFree)));
    assert_eq!(w.c.try_enlist(a, &w.s("nobody")), Err(Ok(Error::NotFound)));
    // the smallest stake that votes
    w.c.stake(a, &w.s("x"), &VOTER);
    w.c.enlist(a, &w.s("x"));
    // one unit less left behind, and it is off the list
    w.c.leave(a, &w.s("x"), &1);
    assert!(!w.agent(a, "x").votes);
}

// -------------------------------------------------------------------- people who play tricks

#[test]
fn a_false_claim_costs_three_fees_every_time() {
    let w = world();
    for i in 0..5 {
        let id = w.voting(i);
        assert_eq!(w.vote(&id, [YES, YES, NO]), End::Done);
    }
    // they paid every price, and the voters too
    assert_eq!(w.has(&w.p[0]), 1_000 * U - 5 * (PRICE + 3 * FEE));
    assert_eq!((w.has(&w.owner), w.me().stake, w.me().lost), (5 * PRICE, 10 * U, 0));
}

#[test]
fn rubbish_in_the_last_second() {
    let w = world();
    w.at(drand_at(0).0 - 2_000);
    let id = w.hire(0);
    w.c.take(&id);
    let j = w.job(&id);
    w.at(j.due);
    w.c.deliver(&id, &w.s("..."));
    // the person has as long as they were told, and can ask in their own last second
    w.at(j.until);
    assert_eq!(j.until - j.due, 1_100);
    assert_eq!(w.c.try_end(&id), Err(Ok(Error::TooEarly)));
    assert_eq!(w.now(), drand_at(0).0);
    assert!(w.c.claw_back(&id));
    w.draw(&id, 0);
    assert_eq!(w.vote(&id, [NO, NO, NO]), End::NotDone);
    assert_eq!(w.has(&w.p[0]), 1_000 * U + PART);
}

#[test]
fn nobody_hires_themselves() {
    let w = world();
    let (o, p, r, t) = (&w.owner, &w.p[0], w.s("reviewer"), w.now());
    for (payer, person) in [(o, o), (o, p), (p, o)] {
        assert_eq!(w.c.try_hire(payer, person, o, &r, &PRICE, &r, &(t + 60), &(t + 700), &w.salt(1)), Err(Ok(Error::OwnAgent)));
    }
}

// -------------------------------------------------------------------- amounts, dates, sizes

#[test]
fn small_and_large_amounts() {
    let w = world();
    for bad in [0, -1, MAX_PRICE + 1, i128::MAX, i128::MIN] {
        assert_eq!(w.try_hire(0, bad), Err(Error::BadAmount));
    }
    // the smallest one, and rounding: always up, always in the terms that both saw before
    for (price, part, fee) in [(1, MIN_PART, MIN_FEE), (1_000_000, 200_000, 100_000), (1_000_001, 200_001, 100_000), (5_000_001, 1_000_001, 100_001), (MAX_PRICE, 5 * U, U / 2)] {
        assert_eq!(terms(price), (part, fee));
    }
    let id = w.try_hire(0, 1).unwrap();
    assert_eq!(w.has(&w.p[0]), 1_000 * U - 1 - 3 * MIN_FEE);
    w.c.take(&id);
    w.deliver(&id);
    w.c.accept(&id);
    w.sound();
    assert_eq!((w.has(&w.owner), w.has(&w.p[0])), (1, 1_000 * U - 1));
    // a stake has no upper end but the token's
    w.back(&w.owner, "reviewer", i64::MAX as i128 - w.has(&w.c.address) - 1_000 * U);
    let id = w.try_hire(0, MAX_PRICE).unwrap();
    w.c.take(&id);
    w.at(w.now() + 901);
    assert_eq!(w.c.end(&id), End::Late);
    w.sound();
    assert_eq!(w.has(&w.p[0]), 1_005 * U - 1);
}

#[test]
fn dates_and_sizes() {
    let w = world();
    let (p, o, r, t) = (&w.p[0], &w.owner, w.s("reviewer"), w.now());
    let hire = |text: &str, due: u64, until: u64, n: u32| w.c.try_hire(p, p, o, &r, &PRICE, &w.s(text), &due, &until, &w.salt(n)).map(|id| w.jobs.borrow_mut().push(id.unwrap())).map_err(|e| e.unwrap());
    for (due, until) in [(t, t + 700), (t - 1, t + 700), (t + 60, t + 659), (t + 700, t + 60), (t + 60, t + MAX_LIFE + 1), (u64::MAX, u64::MAX), (t + 60, u64::MAX)] {
        assert_eq!(hire("Hi", due, until, 1), Err(Error::BadJob), "{} {}", due.wrapping_sub(t), until.wrapping_sub(t));
    }
    assert_eq!(hire("", t + 60, t + 660, 1), Err(Error::BadJob));
    assert_eq!(hire(&"x".repeat(4_001), t + 60, t + 660, 1), Err(Error::BadJob));
    assert_eq!(hire(&"x".repeat(4_000), t + 1, t + 601, 1), Ok(()));
    assert_eq!(hire("Hi", t + 60, t + MAX_LIFE, 2), Ok(()));
    // a number is taken once, also when that job is over
    assert_eq!(hire("Hi", t + 60, t + MAX_LIFE, 2), Err(Error::Exists));
    assert_eq!(w.c.try_hire(p, p, o, &w.s("nobody"), &PRICE, &r, &(t + 60), &(t + 700), &w.salt(3)), Err(Ok(Error::NotFound)));
    let id = w.hire(1);
    assert_eq!(w.c.try_deliver(&id, &r), Err(Ok(Error::WrongStep)));
    w.c.take(&id);
    assert_eq!(w.c.try_deliver(&id, &w.s("")), Err(Ok(Error::BadAnswer)));
    assert_eq!(w.c.try_deliver(&id, &w.s(&"x".repeat(8_001))), Err(Ok(Error::BadAnswer)));
    w.c.deliver(&id, &w.s(&"x".repeat(8_000)));
}

#[test]
fn two_calls_in_one_ledger() {
    let w = world();
    // nothing moves the clock in this test. Two jobs of one payer, and a third of another with the same salt
    let (a, b) = (w.hire(0), w.hire(0));
    let t = w.now();
    let c = w.c.hire(&w.p[1], &w.p[1], &w.owner, &w.s("reviewer"), &PRICE, &w.s("Hi"), &(t + 60), &(t + 700), &w.salt(0));
    assert!(a != b && a != c);
    w.jobs.borrow_mut().push(c.clone());
    // whichever comes second fails, both ways round
    w.c.take(&a);
    assert_eq!(w.c.try_take(&a), Err(Ok(Error::WrongStep)));
    assert_eq!(w.c.try_cancel(&a), Err(Ok(Error::WrongStep)));
    w.c.cancel(&b);
    assert_eq!(w.c.try_take(&b), Err(Ok(Error::WrongStep)));
    assert_eq!(w.c.try_cancel(&b), Err(Ok(Error::WrongStep)));
    w.deliver(&a);
    assert_eq!(w.c.try_deliver(&a, &w.s("A better one")), Err(Ok(Error::WrongStep)));
    w.c.take(&c);
    w.deliver(&c);
    w.c.accept(&a);
    assert_eq!(w.c.try_claw_back(&a), Err(Ok(Error::WrongStep)));
    assert_eq!(w.c.try_accept(&a), Err(Ok(Error::WrongStep)));
    assert!(w.c.claw_back(&c));
    assert_eq!(w.c.try_accept(&c), Err(Ok(Error::WrongStep)));
    w.sound();
    assert_eq!(w.has(&w.owner), PRICE);
}

// -------------------------------------------------------------------- a budget contract pays

#[test]
fn a_budget_pays_and_gets_it_back() {
    let w = world();
    let (boss, key) = (&w.p[0], Address::generate(&w.env));
    let kinds = Map::from_array(&w.env, [(symbol_short!("job"), 5 * U)]);
    let b = BudgetClient::new(&w.env, &w.env.register(Budget, (boss.clone(), key.clone(), w.usdc.clone(), Caps { per_day: 5 * U, per_provider_day: 5 * U, per_kind: kinds }, None::<pumasi_budget::Venues>)));
    b.fund(boss, &(5 * U));
    let all = PRICE + 3 * FEE;
    // the key that may spend decides about the job, and the money is the budget's
    let hire = |n: u32, amount: i128| {
        let t = w.now();
        let args: Vec<Val> = (&b.address, &key, &w.owner, w.s("reviewer"), PRICE, w.s("Name three rivers."), t + 900, t + 2_000, w.salt(n)).into_val(&w.env);
        b.try_spend(&symbol_short!("job"), &w.owner, &amount, &w.c.address, &symbol_short!("hire"), &args)
    };
    let id = |n: u32| {
        let id: BytesN<32> = hire(n, all).unwrap().unwrap().try_into_val(&w.env).unwrap();
        w.jobs.borrow_mut().push(id.clone());
        id
    };
    // it lets out exactly what the job costs
    assert!(hire(1, all - 1).is_err() && hire(1, all + 1).is_err());
    let a = id(1);
    assert_eq!((w.has(&b.address), w.job(&a).payer, w.job(&a).person), (5 * U - all, b.address.clone(), key.clone()));
    // no answer: the price and the stake are the budget's
    w.c.take(&a);
    w.at(w.now() + 901);
    assert_eq!(w.c.end(&a), End::Late);
    assert_eq!((w.has(&b.address), w.has(&key), w.has(boss)), (5 * U + PART, 0, 995 * U));
    // voted "not done": the same
    w.at(drand_at(0).0 - 1_000);
    let c = id(2);
    w.c.take(&c);
    w.deliver(&c);
    w.at(drand_at(0).0);
    assert!(w.c.claw_back(&c));
    w.draw(&c, 0);
    // the owner ends the budget while the vote runs. What comes later still comes back to it, and anybody sends it on
    b.revoke();
    assert_eq!(w.vote(&c, [NO, NO, YES]), End::NotDone);
    assert_eq!(w.has(&b.address), all + PART);
    assert_eq!(b.sweep(), all + PART);
    assert_eq!((w.has(boss), w.has(&key)), (1_000 * U + 2 * PART, 0));
    w.sound();
}

// -------------------------------------------------------------------- who may do what

#[test]
fn everything_needs_the_right_signature() {
    let w = world();
    let other = Address::generate(&w.env);
    let id = w.hire(0);
    let (o, p, r) = (w.owner.clone(), w.p[0].clone(), w.s("reviewer"));
    let signed = |who: &Address, f: &'static str, args: Vec<Val>| {
        w.env.mock_auths(&[MockAuth { address: who, invoke: &MockAuthInvoke { contract: &w.c.address, fn_name: f, args, sub_invokes: &[] } }]);
    };
    let one: Vec<Val> = vec![&w.env, id.to_val()];
    // somebody else's signature never does it, the right one does
    let mut n = 0;
    let mut step = |who: &Address, f: &'static str, args: Vec<Val>, call: &dyn Fn() -> bool| {
        signed(&other, f, args.clone());
        assert!(!call(), "{f} with a stranger's signature");
        signed(who, f, args);
        assert!(call(), "{f} with the right one");
        n += 1;
    };
    step(&o, "leave", (&o, &r, U).into_val(&w.env), &|| w.c.try_leave(&o, &r, &U).is_ok());
    step(&o, "enlist", (&o, &r).into_val(&w.env), &|| w.c.try_enlist(&o, &r).is_ok());
    step(&o, "retire", (&o, &r).into_val(&w.env), &|| w.c.try_retire(&o, &r).is_ok());
    step(&o, "take", one.clone(), &|| w.c.try_take(&id).is_ok());
    step(&o, "deliver", (&id, &r).into_val(&w.env), &|| w.c.try_deliver(&id, &r).is_ok());
    step(&p, "accept", one.clone(), &|| w.c.try_accept(&id).is_ok());
    w.env.mock_all_auths();
    let id = w.hire(0);
    let one: Vec<Val> = vec![&w.env, id.to_val()];
    step(&p, "cancel", one, &|| w.c.try_cancel(&id).is_ok());
    w.env.mock_all_auths();
    let id = w.answered(0);
    step(&p, "claw_back", vec![&w.env, id.to_val()], &|| w.c.try_claw_back(&id).is_ok());
    // the draw, the opening and the end need nobody's
    w.env.mock_auths(&[]);
    w.draw(&id, 0);
    let who = w.voters(&id);
    for a in &who {
        let seal = w.seal_of(&id, a, false, "Because.", 1);
        step(a, "seal", (&id, a, &seal).into_val(&w.env), &|| w.c.try_seal(&id, a, &seal).is_ok());
    }
    w.env.mock_auths(&[]);
    who.iter().for_each(|a| w.open(&id, a, false));
    assert_eq!(w.c.end(&id), End::NotDone);
    w.sound();
    assert_eq!(n, 11);

    // whoever pays or stakes signs for exactly this amount, to this contract
    let t = w.now();
    let args: Vec<Val> = (&p, &p, &o, &r, PRICE, &r, t + 60, t + 700, w.salt(77)).into_val(&w.env);
    for (who, amount, ok) in [(&other, PRICE + 3 * FEE, false), (&p, PRICE, false), (&p, PRICE + 3 * FEE, true)] {
        let pay: Vec<Val> = (&p, &w.c.address, amount).into_val(&w.env);
        w.env.mock_auths(&[MockAuth { address: who, invoke: &MockAuthInvoke { contract: &w.c.address, fn_name: "hire", args: args.clone(), sub_invokes: &[MockAuthInvoke { contract: &w.usdc, fn_name: "transfer", args: pay, sub_invokes: &[] }] } }]);
        assert_eq!(w.c.try_hire(&p, &p, &o, &r, &PRICE, &r, &(t + 60), &(t + 700), &w.salt(77)).is_ok(), ok);
    }
    signed(&other, "stake", (&p, &r, U).into_val(&w.env));
    assert!(w.c.try_stake(&p, &r, &U).is_err());
    // a day later the money goes to its owner, whoever asks
    w.env.mock_auths(&[]);
    w.at(w.now() + DAY);
    let had = w.has(&o);
    assert_eq!(w.c.withdraw(&o, &r), U);
    assert_eq!(w.since(&o, had), U);
}

#[test]
fn a_closed_account_holds_up_nobody() {
    let w = world();
    // the agent wins, and its owner can't be paid: the person still has their fees back
    let id = w.hire(0);
    w.c.take(&id);
    w.deliver(&id);
    w.close(&w.owner, true);
    w.c.accept(&id);
    let said = told(&w);
    w.sound();
    assert_eq!((w.has(&w.p[0]), w.owed(&w.owner), w.me().held), (1_000 * U - PRICE, PRICE, 0));
    // the end says what each side is due, and this says that it didn't arrive
    assert_eq!(said.iter().map(|e| e.0.as_str()).collect::<StdVec<_>>(), ["end", "owed"]);
    assert!(w.c.try_collect(&w.owner).is_err());
    // the person wins, and can't be paid: the agent's stake and the voters are done with it
    let id = w.voting(0);
    w.close(&w.p[0], true);
    assert_eq!(w.vote(&id, [NO, NO, NO]), End::NotDone);
    assert_eq!((w.owed(&w.p[0]), w.me().held), (PRICE + 3 * FEE + PART, 0));
    // one more job is lost to the same person: it adds up
    w.close(&w.p[0], false);
    let id = w.hire(0);
    w.c.take(&id);
    w.at(w.now() + 901);
    w.close(&w.p[0], true);
    w.c.end(&id);
    w.sound();
    let all = 2 * (PRICE + 3 * FEE + PART);
    assert_eq!(w.owed(&w.p[0]), all);
    // both open their accounts again, and somebody else sends it
    w.close(&w.p[0], false);
    w.close(&w.owner, false);
    let had = w.has(&w.p[0]);
    assert_eq!(w.c.collect(&w.p[0]), all);
    assert_eq!(told(&w)[0].0, "collect");
    assert_eq!(w.c.collect(&w.owner), PRICE);
    assert_eq!((w.since(&w.p[0], had), w.has(&w.owner)), (all, PRICE));
    assert_eq!(w.c.try_collect(&w.p[0]), Err(Ok(Error::NotFound)));
    w.sound();
}

/// The contract's events of the last call: their topics after "court", and their data.
fn told(w: &W) -> StdVec<(Text, StdVec<ScVal>, StdVec<ScVal>)> {
    let all = w.env.events().all().filter_by_contract(&w.c.address);
    let list = |v: &ScVal| match v {
        ScVal::Vec(Some(v)) => v.to_vec(),
        _ => panic!("{v:?}"),
    };
    let read = |e: &soroban_sdk::xdr::ContractEvent| {
        let soroban_sdk::xdr::ContractEventBody::V0(b) = &e.body;
        let word = |v: &ScVal| match v {
            ScVal::Symbol(s) => s.to_utf8_string_lossy(),
            _ => panic!("{v:?}"),
        };
        assert_eq!((word(&b.topics[0]).as_str(), b.topics.len()), ("court", if ["stake", "owed", "collect"].contains(&word(&b.topics[1]).as_str()) { 3 } else { 4 }));
        (word(&b.topics[1]), b.topics[2..].to_vec(), list(&b.data))
    };
    all.events().iter().map(read).collect()
}

#[test]
fn everything_can_be_read_from_the_events() {
    let w = world();
    let sc = |v: Val| ScVal::try_from_val(&w.env, &v).unwrap();
    let (p, o, r, t) = (&w.p[0], &w.owner, w.s("reviewer"), w.now());
    let (text, answer) = (w.s("Name three rivers, 1 € each."), w.s("Rhine,\nNile, Han."));
    let id = w.c.hire(p, p, o, &r, &PRICE, &text, &(t + 900), &(t + 2_000), &w.salt(5));
    let [(what, topics, data)] = &told(&w)[..] else { panic!() };
    // a program finds the jobs for its agents by the owner, and has the words without asking anybody else
    assert_eq!((what.as_str(), topics), ("hire", &std::vec![sc(id.to_val()), sc(o.to_val())]));
    assert_eq!((data.len(), &data[0], &data[8]), (9, &sc(r.to_val()), &sc(text.to_val())));
    w.c.take(&id);
    assert_eq!(told(&w)[0].0, "take");
    w.c.deliver(&id, &answer);
    let [(what, topics, data)] = &told(&w)[..] else { panic!() };
    assert_eq!((what.as_str(), topics, data), ("deliver", &std::vec![sc(id.to_val()), sc(p.to_val())], &std::vec![sc(answer.to_val())]));

    // and a voter finds the votes it owes
    w.at(drand_at(0).0);
    w.c.end(&id);
    assert_eq!(told(&w)[0].0, "end");
    let id = w.answered(1);
    w.c.claw_back(&id);
    assert_eq!(told(&w)[0].0, "ask");
    w.draw(&id, 1);
    let drawn = told(&w);
    assert!(drawn.len() == 3 && drawn.iter().all(|e| e.0 == "voter"));
    let who = w.voters(&id);
    assert_eq!(drawn.iter().map(|e| e.1[1].clone()).collect::<StdVec<_>>(), who.iter().map(|a| sc(a.to_val())).collect::<StdVec<_>>());
    who.iter().for_each(|a| w.seal(&id, a, false));
    assert_eq!(told(&w)[0].0, "seal");
    w.open(&id, &who[0], false);
    let [(what, topics, data)] = &told(&w)[..] else { panic!() };
    assert_eq!((what.as_str(), &topics[1], data), ("open", &sc(who[0].to_val()), &std::vec![ScVal::Bool(false), sc(w.s("Because.").to_val())]));
    w.c.leave(o, &r, &U);
    assert_eq!(told(&w)[0].0, "stake");
}

#[test]
fn a_client_computes_the_same_numbers() {
    let env = Env::default();
    let get = |k: &str| include_str!("../testdata/vectors.txt").lines().find_map(|l| l.strip_prefix(k)?.strip_prefix(' ')).unwrap();
    let hex = |k: &str| -> BytesN<32> {
        let b: StdVec<u8> = (0..32).map(|i| u8::from_str_radix(&get(k)[2 * i..2 * i + 2], 16).unwrap()).collect();
        BytesN::from_array(&env, &b.try_into().unwrap())
    };
    let who = |k: &str| Address::from_str(&env, get(k));
    assert_eq!(hash(&env, (&who("payer"), &hex("salt")).into_val(&env)), hex("job"));
    let seal = (&who("court"), &hex("job"), &who("voter"), false, &String::from_str(&env, get("reason")), &hex("salt"));
    assert_eq!(hash(&env, seal.into_val(&env)), hex("seal"));
}

#[test]
fn a_job_outlives_its_storage() {
    let w = world();
    let id = w.voting(0);
    let k = Key::Job(id.clone());
    let left = w.env.as_contract(&w.c.address, || w.env.storage().persistent().get_ttl(&k));
    // the stakes and the list have a month from the last change on, a job has a week
    let ttl = |k: &Key| w.env.as_contract(&w.c.address, || w.env.storage().persistent().get_ttl(k));
    for k in [Key::Voters, Key::Agent(w.owner.clone(), w.s("reviewer")), Key::Agent(w.v[0].clone(), w.s("voter"))] {
        assert!(ttl(&k) >= 23 * 17_280, "{}", ttl(&k));
    }
    // nobody comes back for longer than Stellar keeps an entry. Whoever does wakes it up
    w.env.ledger().with_mut(|l| {
        l.sequence_number += left.max(31 * 17_280) + 1;
        l.timestamp += 30 * DAY;
    });
    assert_eq!(w.c.end(&id), End::Undecided);
    w.sound();
    assert_eq!(w.has(&w.p[0]), 1_000 * U);
}

// -------------------------------------------------------------------- anything, in any order

struct Dice(u64);
impl Dice {
    fn roll(&mut self, n: u64) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0 % n
    }
}

/// Fifty runs of everybody doing anything at any time. After every step the contract holds exactly what it owes, and at the end, with
/// nobody left but one who presses `end`, every job is over and every unit is where the table in README.md says.
#[test]
fn money_in_is_money_out() {
    let mut ends = [0u32; 8];
    for seed in 1..=50u64 {
        let mut d = Dice(seed.wrapping_mul(0x9E37_79B9_7F4A_7C15));
        let w = world();
        let total = |w: &W| w.p.iter().chain(&w.v).chain([&w.owner, &w.c.address]).map(|a| w.has(a)).sum::<i128>();
        let all = total(&w);
        for i in 0..24usize {
            w.at(drand_at(i * 3).0 - 1_000);
            for _ in 0..=d.roll(2) {
                let _ = w.try_hire(d.roll(3) as usize, 1 + d.roll(4 * U as u64) as i128);
            }
            let ids = w.jobs.borrow().clone();
            for id in ids.iter() {
                let _ = d.roll(8) > 0 && w.c.try_take(id).is_ok() && d.roll(6) > 0 && w.c.try_deliver(id, &w.s("Here")).is_ok();
            }
            if d.roll(5) == 0 {
                let a = &w.v[d.roll(5) as usize];
                let _ = if d.roll(2) == 0 { w.c.try_retire(a, &w.s("voter")) } else { w.c.try_leave(a, &w.s("voter"), &(d.roll(3 * U as u64) as i128)) };
            }
            w.at(drand_at(i * 3).0);
            for id in ids.iter() {
                let _ = match d.roll(5) {
                    0 => w.c.try_accept(id).is_ok(),
                    1 => w.c.try_cancel(id).is_ok(),
                    2 | 3 => w.c.try_claw_back(id).is_ok(),
                    _ => false,
                };
            }
            w.sound();
            w.at(w.now() + 30 + d.roll(900));
            for id in ids.iter() {
                let j = w.job(id);
                if j.step == Step::Voting && j.asked == drand_at(i * 3).0 && d.roll(10) > 0 {
                    w.draw(id, i * 3);
                }
                let votes: StdVec<_> = w.voters(id).into_iter().map(|a| (a, d.roll(2) == 0, d.roll(6), d.roll(6))).collect();
                for (a, v, s, _) in &votes {
                    let _ = *s > 0 && w.c.try_seal(id, a, &w.seal_of(id, a, *v, "Because.", 1)).is_ok();
                }
                if d.roll(2) == 0 {
                    for (a, v, _, o) in &votes {
                        let _ = *o > 0 && w.c.try_open(id, a, v, &w.s("Because."), &w.salt(1)).is_ok();
                    }
                }
                let _ = w.c.try_end(id);
            }
            w.sound();
            for a in &w.v {
                let _ = d.roll(4) == 0 && w.c.try_withdraw(a, &w.s("voter")).is_ok();
                let _ = d.roll(4) == 0 && w.c.try_enlist(a, &w.s("voter")).is_ok();
            }
            w.sound();
        }
        // everybody is gone. Somebody presses `end` on whatever isn't over
        w.at(w.now() + MAX_LIFE + 3 * STEP);
        for id in w.jobs.borrow().iter() {
            let j = w.job(id);
            if j.step != Step::Over {
                w.c.end(id);
            }
            ends[w.job(id).end as usize] += 1;
            w.sound();
        }
        assert_eq!((w.me().held, w.me().running), (0, 0));
        // and every stake can leave
        for (o, a) in w.stakes.borrow().iter() {
            let x = w.env.as_contract(&w.c.address, || load(&w.env, o, a)).unwrap();
            assert_eq!(x.held, 0);
            w.c.leave(o, a, &x.stake);
        }
        w.at(w.now() + DAY);
        for (o, a) in w.stakes.borrow().iter() {
            let _ = w.c.try_withdraw(o, a);
        }
        assert_eq!((w.has(&w.c.address), total(&w)), (0, all), "seed {seed}");
    }
    std::println!("untaken, accepted, quiet, late, not done, done, undecided: {:?}", &ends[1..]);
    assert!(ends[1..].iter().all(|n| *n > 20), "some way to end was hardly tried: {ends:?}");
}

#[test]
fn hiring_budget_binds_approval_to_the_written_job() {
    use pumasi_budget::{Hire, Recipient, Rules, Venues};
    let w = world();
    let e = &w.env;
    let (boss, key) = (&w.p[0], Address::generate(e));
    let all = PRICE + 3 * FEE;
    let caps = Caps { per_day: all, per_provider_day: all, per_kind: Map::from_array(e, [(symbol_short!("job"), all)]) };
    let venues = Venues { court: w.c.address.clone(), market: Address::generate(e) };
    let b = BudgetClient::new(e, &e.register(Budget, (boss.clone(), key.clone(), w.usdc.clone(), caps, Some(venues))));
    b.fund(boss, &all);
    let who = Recipient { owner: w.owner.clone(), id: w.s("reviewer"), plan: None };
    let t = w.now();
    b.set_rules(&Rules { per_hire: all, per_day: all, ask_above: PRICE, ends: t + 100, allowed: soroban_sdk::vec![e, who.clone()] });
    let h = Hire {
        recipient: who, kind: symbol_short!("job"), amount: all, reason: w.s("Review the answer"),
        args: (&b.address, &key, &w.owner, w.s("reviewer"), PRICE, w.s("Name three rivers."), t + 900, t + 2000, w.salt(1)).into_val(e),
    };
    let id = b.ask_owner(&h);
    b.approve_request(&id);
    let mut changed = h.clone();
    changed.args.set(5, w.s("A different job").into_val(e));
    assert!(b.try_hire(&changed, &Some(id)).is_err());
    changed.args.set(3, w.s("other").into_val(e));
    assert!(b.try_ask_owner(&changed).is_err());
    let job: BytesN<32> = b.hire(&h, &Some(id)).try_into_val(e).unwrap();
    assert_eq!(w.job(&job).payer, b.address);
    assert_eq!(w.has(&b.address), 0);
    w.c.cancel(&job);
    assert_eq!(w.has(&b.address), all);
}
