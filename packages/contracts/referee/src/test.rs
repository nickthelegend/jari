//! Referee tests run against the escrow and registry binaries that are live on
//! testnet (vendor/pumasi) and a Stellar Asset Contract token.
extern crate std;
use super::*;
use soroban_sdk::{
    testutils::{Address as _, Events as _, Ledger, MockAuth, MockAuthInvoke},
    token::{StellarAssetClient, TokenClient},
    IntoVal,
};

mod registry {
    soroban_sdk::contractimport!(
        file = "../vendor/pumasi/registry.wasm",
        sha256 = "9948ca621f0b137f7dcc03b3eaa808a767018744b4b5d4e518f1a1044e338b4e"
    );
}

const U: i128 = 10_000_000;
const T0: u64 = 1_800_000_000;
const TEXT: &[u8] = b"Stellar was founded in 2014. A payment on Stellar settles in about five seconds. Fees are tiny. Every payment on Stellar is final.";

struct W {
    env: Env,
    reg: registry::Client<'static>,
    esc: escrow::Client<'static>,
    refe: RefereeClient<'static>,
    tok: Address,
    buyer: Address,
    worker: Address,
}

fn w() -> W {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(T0);
    let admin = Address::generate(&env);
    let reg_id = env.register(registry::WASM, (admin.clone(),));
    let reg = registry::Client::new(&env, &reg_id);
    let esc_id = env.register(escrow::WASM, (admin.clone(), reg_id.clone()));
    reg.set_reporter(&esc_id, &true);
    let ref_id = env.register(Referee, (esc_id.clone(),));
    let tok = env.register_stellar_asset_contract_v2(admin).address();
    let buyer = Address::generate(&env);
    let worker = Address::generate(&env);
    StellarAssetClient::new(&env, &tok).mint(&buyer, &(100 * U));
    W { reg, esc: escrow::Client::new(&env, &esc_id), refe: RefereeClient::new(&env, &ref_id), tok, buyer, worker, env }
}

impl W {
    fn b(&self, s: &[u8]) -> Bytes {
        Bytes::from_slice(&self.env, s)
    }
    fn bal(&self, a: &Address) -> i128 {
        TokenClient::new(&self.env, &self.tok).balance(a)
    }
    fn quotes(&self) -> Task {
        Task::Quotes(QuoteTask { text: self.b(TEXT), word: self.b(b"payment"), need: 2, min_len: 20 })
    }
    fn invoices(&self) -> Task {
        Task::Invoices(InvoiceTask { lines: vec![&self.env, 1250, 400, 7999, 310, 1845], payment: 3405 })
    }
    /// A quote that really is `len` bytes of TEXT at `at`.
    fn cut(&self, at: usize, len: usize) -> Quote {
        Quote { at: at as u32, text: self.b(&TEXT[at..at + len]) }
    }
    fn good(&self) -> Answer {
        Answer::Quotes(vec![&self.env, self.cut(29, 51), self.cut(96, 34)])
    }
    fn post(&self, t: &Task) -> u64 {
        self.refe.post(&self.buyer, &self.worker, &self.tok, &(5 * U), t, &(T0 + 3_600))
    }
    /// post -> hand in -> check, by a stranger
    fn run(&self, t: &Task, a: &Answer) -> Verdict {
        let id = self.post(t);
        self.refe.hand_in(&self.worker, &id, &0, a);
        self.refe.check(&id, &0)
    }
    fn verdict(&self, t: &Task, a: &Answer) -> (u32, u32, i128) {
        let v = self.refe.judge(t, a);
        assert_eq!(v.pass, v.code == code::PASS);
        (v.code, v.item, v.at)
    }
    fn hash<T: ToXdr + Clone>(&self, v: &T) -> BytesN<32> {
        sha(&self.env, v)
    }
    fn milestone(&self, check: &BytesN<32>, verifier: &Address) -> escrow::MilestoneIn {
        escrow::MilestoneIn {
            amount: U,
            kind: 1,
            check_hash: check.clone(),
            verifiers: vec![&self.env, verifier.clone()],
            threshold: 1,
            fee: 0,
        }
    }
    fn direct(&self, check: &BytesN<32>, verifier: &Address) -> u64 {
        let m = self.milestone(check, verifier);
        self.esc.open_job(&self.buyer, &self.worker, &self.tok, check, &vec![&self.env, m], &(T0 + 3_600))
    }
}

// ============================================================ pay or refund

#[test]
fn exact_quotes_pay_the_worker_in_the_checking_transaction() {
    let w = w();
    let id = w.post(&w.quotes());
    assert_eq!(w.bal(&w.buyer), 95 * U);
    assert_eq!(w.bal(&w.esc.address), 5 * U);
    w.refe.hand_in(&w.worker, &id, &0, &w.good());
    assert_eq!(w.bal(&w.worker), 0);

    let v = w.refe.check(&id, &0);
    let report_hash = w.hash(&v);
    let last = w.env.events().all().filter_by_contract(&w.refe.address).events().last().unwrap().clone();
    use soroban_sdk::Event;
    assert_eq!(
        last,
        Checked { id, idx: 0, pass: true, code: 0, item: 0, at: 0, report_hash: report_hash.clone() }
            .to_xdr(&w.env, &w.refe.address)
    );
    assert_eq!(v, PASS);
    assert_eq!(w.bal(&w.worker), 5 * U);
    assert_eq!(w.bal(&w.esc.address), 0);

    let j = w.esc.job(&id);
    let m = j.milestones.get(0).unwrap();
    assert_eq!(m.check_hash, w.hash(&w.quotes()));
    assert_eq!(m.result_hash, Some(w.hash(&w.good())));
    assert_eq!(m.attestations.get(0).unwrap().report_hash, report_hash);
    assert_eq!(m.attestations.get(0).unwrap().verifier, w.refe.address);
    assert_eq!(w.reg.rep(&w.worker).passed, 1);
    assert_eq!(w.refe.task(&id, &0), Some(w.quotes()));
    assert_eq!(w.refe.answer(&id, &0), Some(w.good()));
    assert_eq!(w.refe.verdict(&id, &0), Some(v));
}

#[test]
fn one_changed_letter_refunds_the_buyer_in_the_checking_transaction() {
    let w = w();
    let mut said = w.b(&TEXT[29..80]);
    said.set(45, b'n'); // "five" -> "nive"
    let bad = Answer::Quotes(vec![&w.env, Quote { at: 29, text: said }, w.cut(96, 34)]);
    let v = w.run(&w.quotes(), &bad);
    assert!(!v.pass);
    assert_eq!((v.code, v.item, v.at), (code::NOT_IN_TEXT, 0, 29 + 45));
    assert_eq!(w.bal(&w.buyer), 100 * U);
    assert_eq!(w.bal(&w.worker), 0);
    assert_eq!(w.bal(&w.esc.address), 0);
    assert_eq!(w.reg.rep(&w.worker).failed, 1);
}

#[test]
fn invoices_that_add_up_pay_and_a_missing_line_refunds() {
    let w = w();
    let t = w.invoices();
    assert!(w.run(&t, &Answer::Invoices(vec![&w.env, 0, 3, 4])).pass); // 1250 + 310 + 1845
    assert_eq!(w.bal(&w.worker), 5 * U);
    let v = w.run(&t, &Answer::Invoices(vec![&w.env, 0, 4]));
    assert_eq!((v.pass, v.code, v.at), (false, code::WRONG_TOTAL, 3095));
    assert_eq!(w.bal(&w.worker), 5 * U);
    assert_eq!(w.bal(&w.buyer), 95 * U);
}

// ================================================================ the check

#[test]
fn every_quote_rule_names_what_is_wrong() {
    let w = w();
    let t = w.quotes();
    let q = |v: std::vec::Vec<Quote>| Answer::Quotes(Vec::from_iter(&w.env, v));
    assert_eq!(w.verdict(&t, &w.good()), (code::PASS, 0, 0));
    assert_eq!(w.verdict(&t, &q(std::vec![w.cut(29, 51)])), (code::TOO_FEW, 0, 1));
    assert_eq!(w.verdict(&t, &q(std::vec![w.cut(29, 51), w.cut(96, 19)])), (code::TOO_SHORT, 1, 19));
    // real text, wrong place
    let moved = Quote { at: 30, text: w.b(&TEXT[29..80]) };
    assert_eq!(w.verdict(&t, &q(std::vec![moved, w.cut(96, 34)])), (code::NOT_IN_TEXT, 0, 30));
    // real text without the word
    assert_eq!(w.verdict(&t, &q(std::vec![w.cut(0, 28), w.cut(96, 34)])), (code::NO_WORD, 0, 0));
    // the same passage twice, and two that share bytes
    assert_eq!(w.verdict(&t, &q(std::vec![w.cut(29, 51), w.cut(29, 51)])), (code::OVERLAP, 1, 29));
    assert_eq!(w.verdict(&t, &q(std::vec![w.cut(29, 30), w.cut(30, 30)])), (code::OVERLAP, 1, 30));
    // out of order counts as overlap: quotes come in text order
    assert_eq!(w.verdict(&t, &q(std::vec![w.cut(96, 34), w.cut(29, 51)])), (code::OVERLAP, 1, 29));
}

#[test]
fn a_quote_past_the_end_of_the_text_fails_instead_of_trapping() {
    let w = w();
    let t = w.quotes();
    let end = TEXT.len() as u32;
    let tail = &TEXT[TEXT.len() - 25..];
    let mut long = w.b(tail);
    long.append(&w.b(b" payment"));
    for (at, text, diff) in [
        (end - 25, long, end),                   // runs off the end
        (end, w.b(&TEXT[29..80]), end),          // starts at the end
        (u32::MAX, w.b(&TEXT[29..80]), u32::MAX), // offset overflow
    ] {
        let a = Answer::Quotes(vec![&w.env, w.cut(29, 51), Quote { at, text }]);
        assert_eq!(w.verdict(&t, &a), (code::NOT_IN_TEXT, 1, diff as i128));
    }
}

#[test]
fn the_word_ignores_case_and_an_empty_word_allows_any_quote() {
    let w = w();
    let mk = |word: &[u8]| Task::Quotes(QuoteTask { text: w.b(TEXT), word: w.b(word), need: 1, min_len: 5 });
    let a = Answer::Quotes(vec![&w.env, w.cut(0, 28)]);
    assert_eq!(w.verdict(&mk(b"STELLAR"), &a).0, code::PASS);
    assert_eq!(w.verdict(&mk(b""), &a).0, code::PASS);
    assert_eq!(w.verdict(&mk(b"bitcoin"), &a).0, code::NO_WORD);
}

#[test]
fn invoice_lines_cannot_be_repeated_reordered_or_invented() {
    let w = w();
    let t = w.invoices();
    let a = |v: &[u32]| Answer::Invoices(Vec::from_slice(&w.env, v));
    assert_eq!(w.verdict(&t, &a(&[0, 3, 4])), (code::PASS, 0, 0));
    assert_eq!(w.verdict(&t, &a(&[0, 0, 4])), (code::BAD_LINE, 1, 0));
    assert_eq!(w.verdict(&t, &a(&[4, 3, 0])), (code::BAD_LINE, 1, 3));
    assert_eq!(w.verdict(&t, &a(&[0, 5])), (code::BAD_LINE, 1, 5));
    assert_eq!(w.verdict(&t, &a(&[u32::MAX, 0])), (code::BAD_LINE, 0, u32::MAX as i128));
    assert_eq!(w.verdict(&t, &a(&[0, 1, 2, 3, 4])), (code::WRONG_TOTAL, 0, 11_804));
}

#[test]
fn the_largest_task_and_answer_can_be_checked() {
    let w = w();
    let text = [b'a'; MAX_TEXT as usize];
    let t = Task::Quotes(QuoteTask { text: w.b(&text), word: w.b(b""), need: MAX_QUOTES, min_len: 500 });
    let mut qs = Vec::new(&w.env);
    for i in 0..MAX_QUOTES {
        qs.push_back(Quote { at: i * 512, text: w.b(&text[..512]) });
    }
    assert!(w.run(&t, &Answer::Quotes(qs)).pass);
    let mut lines = Vec::new(&w.env);
    let mut all = Vec::new(&w.env);
    for i in 0..MAX_LINES {
        lines.push_back(i as i128 + 1);
        all.push_back(i);
    }
    let t = Task::Invoices(InvoiceTask { lines, payment: 820 });
    assert!(w.run(&t, &Answer::Invoices(all)).pass);
}

// ================================================================== limits

#[test]
fn a_task_nobody_could_pass_is_refused_before_any_money_moves() {
    let w = w();
    let q = |text: &[u8], word: &[u8], need, min_len| {
        Task::Quotes(QuoteTask { text: w.b(text), word: w.b(word), need, min_len })
    };
    let m = |l: &[i128], payment| Task::Invoices(InvoiceTask { lines: Vec::from_slice(&w.env, l), payment });
    let big = [b'x'; MAX_TEXT as usize + 1];
    for t in [
        q(b"", b"", 1, 1),
        q(&big, b"", 1, 1),
        q(TEXT, &[b'y'; 41], 1, 1),
        q(TEXT, b"", 0, 1),
        q(TEXT, b"", 9, 1),
        q(TEXT, b"", 1, 0),
        q(TEXT, b"", 1, 601),
        q(TEXT, b"", 3, 60),
        m(&[], 1),
        m(&[1, 0], 1),
        m(&[1, -1, 5], 4),
        m(&[1, 2], 0),
        m(&[1, 2], 4),
        m(&[i128::MAX, 1], 1),
        m(&[1; 41], 1),
    ] {
        let r = w.refe.try_post(&w.buyer, &w.worker, &w.tok, &U, &t, &(T0 + 60));
        assert_eq!(r, Err(Ok(Error::BadTask)), "{t:?}");
    }
    assert_eq!(w.bal(&w.buyer), 100 * U);
    assert_eq!(w.esc.job_count(), 0);
}

#[test]
fn an_answer_of_the_wrong_kind_or_size_is_refused_at_hand_in() {
    let w = w();
    let id = w.post(&w.quotes());
    let nine = Vec::from_iter(&w.env, (0..9).map(|_| w.cut(0, 5)));
    let huge = Quote { at: 0, text: w.b(&[b'x'; MAX_QUOTE as usize + 1]) };
    let empty = Quote { at: 0, text: w.b(b"") };
    for a in [
        Answer::Invoices(vec![&w.env, 0]),
        Answer::Quotes(Vec::new(&w.env)),
        Answer::Quotes(nine),
        Answer::Quotes(vec![&w.env, huge]),
        Answer::Quotes(vec![&w.env, empty]),
    ] {
        assert_eq!(w.refe.try_hand_in(&w.worker, &id, &0, &a), Err(Ok(Error::BadAnswer)));
    }
    assert_eq!(w.esc.job(&id).milestones.get(0).unwrap().result_hash, None);
    let id = w.post(&w.invoices());
    assert_eq!(w.refe.try_hand_in(&w.worker, &id, &0, &w.good()), Err(Ok(Error::BadAnswer)));
}

// ================================================================= attacks

#[test]
fn only_the_hired_worker_can_hand_in_and_only_once() {
    let w = w();
    let id = w.post(&w.quotes());
    let mallory = Address::generate(&w.env);
    assert!(w.refe.try_hand_in(&mallory, &id, &0, &w.good()).is_err());
    assert_eq!(w.refe.try_check(&id, &0), Err(Ok(Error::NoAnswer)));
    w.refe.hand_in(&w.worker, &id, &0, &w.good());
    // no second try after seeing the check's rules, not even by the worker
    assert_eq!(w.refe.try_hand_in(&w.worker, &id, &0, &w.good()), Err(Ok(Error::AlreadyFiled)));
}

#[test]
fn hand_in_and_post_need_a_signature() {
    let w = w();
    let id = w.post(&w.quotes());
    w.env.mock_auths(&[]);
    assert!(w.refe.try_hand_in(&w.worker, &id, &0, &w.good()).is_err());
    assert!(w.refe.try_post(&w.buyer, &w.worker, &w.tok, &U, &w.quotes(), &(T0 + 60)).is_err());
    // someone else's signature is not enough either
    let mallory = Address::generate(&w.env);
    w.env.mock_auths(&[MockAuth {
        address: &mallory,
        invoke: &MockAuthInvoke {
            contract: &w.refe.address,
            fn_name: "hand_in",
            args: (&w.worker, id, 0u32, w.good()).into_val(&w.env),
            sub_invokes: &[],
        },
    }]);
    assert!(w.refe.try_hand_in(&w.worker, &id, &0, &w.good()).is_err());
}

#[test]
fn anyone_can_check_with_no_signature_and_nobody_can_check_twice() {
    let w = w();
    let id = w.post(&w.quotes());
    w.refe.hand_in(&w.worker, &id, &0, &w.good());
    w.env.mock_auths(&[]);
    assert!(w.refe.check(&id, &0).pass);
    assert!(w.refe.try_check(&id, &0).is_err());
    assert_eq!(w.bal(&w.worker), 5 * U);
}

#[test]
fn nobody_can_attest_in_the_referees_name() {
    let w = w();
    let id = w.post(&w.quotes());
    w.refe.hand_in(&w.worker, &id, &0, &w.good());
    w.env.mock_auths(&[]);
    let h = w.hash(&PASS);
    assert!(w.esc.try_attest(&w.refe.address, &id, &0, &true, &h).is_err());
    // the worker attesting for themself is refused by the escrow
    w.env.mock_all_auths();
    assert!(w.esc.try_attest(&w.worker, &id, &0, &true, &h).is_err());
    assert_eq!(w.bal(&w.worker), 0);
}

#[test]
fn attach_takes_only_the_task_the_buyer_committed_to() {
    let w = w();
    let t = w.quotes();
    let id = w.direct(&w.hash(&t), &w.refe.address);
    // an easier task than the one the escrow holds
    let easy = Task::Quotes(QuoteTask { text: w.b(TEXT), word: w.b(b""), need: 1, min_len: 1 });
    assert_eq!(w.refe.try_attach(&id, &0, &easy), Err(Ok(Error::HashMismatch)));
    assert_eq!(w.refe.try_attach(&id, &1, &t), Err(Ok(Error::NoTask)));
    assert!(w.refe.try_attach(&99, &0, &t).is_err());
    w.refe.attach(&id, &0, &t);
    assert_eq!(w.refe.try_attach(&id, &0, &t), Err(Ok(Error::AlreadyFiled)));
    w.refe.hand_in(&w.worker, &id, &0, &w.good());
    assert!(w.refe.check(&id, &0).pass);
    assert_eq!(w.bal(&w.worker), U);
}

#[test]
fn attach_refuses_a_job_that_names_another_verifier() {
    let w = w();
    let t = w.quotes();
    let id = w.direct(&w.hash(&t), &Address::generate(&w.env));
    assert_eq!(w.refe.try_attach(&id, &0, &t), Err(Ok(Error::NotReferee)));
    assert_eq!(w.refe.try_check(&id, &0), Err(Ok(Error::NoTask)));
}

#[test]
fn a_worker_who_delivered_one_hash_cannot_file_another_answer() {
    let w = w();
    let id = w.post(&w.quotes());
    w.esc.deliver(&w.worker, &id, &0, &w.hash(&w.good()));
    let other = Answer::Quotes(vec![&w.env, w.cut(29, 30), w.cut(96, 34)]);
    assert_eq!(w.refe.try_hand_in(&w.worker, &id, &0, &other), Err(Ok(Error::HashMismatch)));
    w.refe.hand_in(&w.worker, &id, &0, &w.good());
    assert!(w.refe.check(&id, &0).pass);
}

#[test]
fn a_silent_worker_costs_the_buyer_nothing_after_the_deadline() {
    let w = w();
    let id = w.post(&w.quotes());
    assert!(w.esc.try_refund_expired(&id).is_err());
    w.env.ledger().with_mut(|l| l.timestamp += 3_601);
    assert!(w.refe.try_hand_in(&w.worker, &id, &0, &w.good()).is_err());
    w.esc.refund_expired(&id);
    assert_eq!(w.bal(&w.buyer), 100 * U);
}

#[test]
fn two_jobs_never_mix_their_files() {
    let w = w();
    let a = w.post(&w.quotes());
    let b = w.post(&w.invoices());
    w.refe.hand_in(&w.worker, &a, &0, &w.good());
    assert_eq!(w.refe.try_check(&b, &0), Err(Ok(Error::NoAnswer)));
    assert_eq!((w.refe.answer(&b, &0), w.refe.verdict(&a, &0), w.refe.task(&9, &0)), (None, None, None));
    assert!(w.refe.check(&a, &0).pass);
    w.refe.hand_in(&w.worker, &b, &0, &Answer::Invoices(vec![&w.env, 1]));
    assert!(!w.refe.check(&b, &0).pass);
    assert_eq!(w.bal(&w.worker), 5 * U);
    assert_eq!(w.bal(&w.buyer), 95 * U);
    assert_eq!(w.refe.escrow(), w.esc.address);
}
