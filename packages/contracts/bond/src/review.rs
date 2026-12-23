//! The attacks of the second reader, who read this contract before it went on testnet (SECURITY.md, "Reviewed before use"). Numbers 1, 2 and
//! 4 worked on its first version. 3, 5 and 6 are limits it still has, and its README names them.
use super::*;
use soroban_sdk::{
    auth::{Context, CustomAccountInterface},
    crypto::Hash,
    xdr,
};
extern crate std;

/// Real wasm, 201 bytes, from testdata/attacker.wat: makes "SOL" with symbol_new_from_linear_memory and calls bond.reveal with it.
fn helper(w: &W, c: &Call) -> bool {
    let id = w.env.register(include_bytes!("../testdata/attacker.wasm").as_slice(), ());
    let args: Vec<Val> = (&w.b.address, &w.owner, 0u32, c.up, &c.salt).into_val(&w.env);
    w.env.try_invoke_contract::<Val, soroban_sdk::Error>(&id, &symbol_short!("go"), args).is_ok()
}

/// 1a. Reflector is silent, so the honest way is refused. The owner used the helper, and kept the renter's money.
#[test]
fn owner_hides_a_miss() {
    let w = world();
    let sub = w.rent(0, w.hour, 1);
    let (c, end) = w.call();
    w.feed.silent(&true);
    w.at(end);
    assert_eq!(w.refuse(&c), Error::NotOpened);
    let through = helper(&w, &c);
    w.at(end + OPEN_FOR + 1);
    let _ = w.record.try_miss(&w.owner, &0);
    let paid = w.b.settle(&sub);
    assert_eq!(w.public(), (1, 1, 0), "the record says missed");
    assert!(!through);
    assert_eq!((paid, w.spent(0)), (BY_HOUR, 0));
}

/// 1b. A stranger read the salt from the pending reveal and got in first, so that the record counted a miss.
#[test]
fn stranger_spoils_an_honest_reveal() {
    let w = world();
    let (c, end) = w.call();
    w.at(end);
    assert!(helper(&w, &c));
    let honest = w.refuse(&c);
    w.at(end + OPEN_FOR + 1);
    let _ = w.record.try_miss(&w.owner, &0);
    assert_eq!(honest, Error::NoneOpen, "it is shown already");
    assert_eq!(w.public(), (1, 0, 0));
}

/// A wallet contract whose signature check posts the victim's miss while `record` is still on the call stack.
#[contract]
struct Wallet;
#[contractimpl]
impl Wallet {
    pub fn aim(env: Env, bond: Address, owner: Address) {
        env.storage().instance().set(&0, &(bond, owner));
    }
}
#[contractimpl]
impl CustomAccountInterface for Wallet {
    type Signature = Val;
    type Error = Error;
    fn __check_auth(env: Env, _p: Hash<32>, _s: Val, _c: Vec<Context>) -> Result<(), Error> {
        let (bond, owner): (Address, Address) = env.storage().instance().get(&0).unwrap();
        BondClient::new(&env, &bond).miss(&owner, &0);
        Ok(())
    }
}

/// 2. bond.sweep dropped the answer of record.miss. Called from inside record.open that answer is "re-entry", so the bond moved on and
/// `record` didn't. The next call couldn't be opened through the bond any more, and its renter was paid.
#[test]
fn a_sweep_the_record_never_heard_of() {
    let w = world();
    let (_, first_end) = w.call();
    w.at(T0 + 900);
    let sub = w.rent(0, w.hour, 1); // covers the second call only
    let (second, end) = w.call();
    w.at(first_end + OPEN_FOR + 1); // the first is missed, the second can be opened for 15 minutes more
    assert!(w.now() <= end + OPEN_FOR);

    let wallet = w.env.register(Wallet, ());
    WalletClient::new(&w.env, &wallet).aim(&w.b.address, &w.owner);
    let args: Vec<Val> = (&wallet, 0u32, &w.p[0], symbol_short!("x")).into_val(&w.env);
    let args: StdVec<xdr::ScVal> = args.iter().map(|v| xdr::ScVal::try_from_val(&w.env, &v).unwrap()).collect();
    w.env.set_auths(&[xdr::SorobanAuthorizationEntry {
        credentials: xdr::SorobanCredentials::Address(xdr::SorobanAddressCredentials {
            address: (&wallet).into(),
            nonce: 7,
            signature_expiration_ledger: w.env.ledger().sequence() + 100,
            signature: xdr::ScVal::Void,
        }),
        root_invocation: xdr::SorobanAuthorizedInvocation {
            function: xdr::SorobanAuthorizedFunction::ContractFn(xdr::InvokeContractArgs {
                contract_address: (&w.record.address).into(),
                function_name: "open".try_into().unwrap(),
                args: args.try_into().unwrap(),
            }),
            sub_invocations: Default::default(),
        },
    }]);
    let r = w.record.try_open(&wallet, &0, &w.p[0], &symbol_short!("x"));
    assert!(r.is_err());
    assert_eq!((w.agent().missed.len(), w.agent().waiting.len(), w.public()), (0, 2, (2, 0, 2)));
    w.b.reveal(&w.owner, &0, &second.coin, &second.up, &second.salt);
    assert_eq!((w.agent().missed.len(), w.agent().waiting.len(), w.public()), (1, 0, (2, 1, 0)));
    assert_eq!(w.b.settle(&sub), 0);
}

/// A feed that fails with a number `record` uses itself.
#[contract]
struct BadFeed;
#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
enum FeedError {
    InvalidPricesUpdate = 8,
}
#[contractimpl]
impl BadFeed {
    pub fn price(_env: Env, _asset: (Symbol, Symbol), _timestamp: u64) -> Result<Option<jari_record::PriceData>, FeedError> {
        Err(FeedError::InvalidPricesUpdate)
    }
}

/// 3. Reflector's own error 8 comes through `record` unchanged and reads as NotEnded, "it has moved past it".
#[test]
fn a_feed_error_reads_as_opened_before() {
    let w = world();
    let sub = w.rent(0, w.hour, 1);
    let (c, end) = w.call();
    let bad = w.env.register(BadFeed, ());
    w.env.as_contract(&w.record.address, || w.env.storage().instance().set(&jari_record::FEED, &bad));
    w.at(end);
    let r = w.b.try_reveal(&w.owner, &0, &c.coin, &c.up, &c.salt);
    w.at(end + OPEN_FOR + 1);
    let _ = w.record.try_miss(&w.owner, &0);
    let paid = w.b.settle(&sub);
    assert!(r.is_ok());
    assert_eq!((w.public(), paid), ((1, 1, 0), 0));
}

/// 4. An agent that can never seal again took rent.
#[test]
fn a_worn_out_agent_is_not_for_rent() {
    let w = world();
    for _ in 0..MAX_MISSED {
        let c = w.next("SOL");
        w.b.commit(&w.owner, &0, &c.index, &w.seal(&c), &(ACCOUNT / 100), &HALF);
        w.at(w.agent().waiting.last().unwrap().end + OPEN_FOR + 1);
    }
    w.b.miss(&w.owner, &0);
    let c = w.next("SOL");
    assert_eq!(w.b.try_commit(&w.owner, &0, &c.index, &w.seal(&c), &SIZE, &HALF).unwrap_err().unwrap(), Error::WornOut);
    assert_eq!(w.refuse_rent(0, w.hour), Error::WornOut);
}

/// 5. Two calls that end together, the first one's salt is lost: the second is missed too, though its salt is there.
#[test]
fn one_lost_salt_is_two_misses() {
    let w = world();
    let (_, _) = w.call();
    w.at(T0 + 1);
    let sub = w.rent(0, w.hour, 1); // the lost one isn't covered, only the second
    let (second, end) = w.call();
    for t in [end, end + OPEN_FOR] {
        w.at(t);
        assert_eq!(w.refuse(&second), Error::BadSeal);
    }
    w.at(end + OPEN_FOR + 1);
    assert_eq!(w.refuse(&second), Error::NoneOpen);
    assert_eq!(w.b.settle(&sub), BY_HOUR);
}

/// 6. A call sealed before the rental, in the same second, counts as covered.
#[test]
fn a_call_from_before_in_the_same_second() {
    let w = world();
    let (_, end) = w.call();
    let sub = w.rent(0, w.hour, 1);
    w.at(end + OPEN_FOR + 1);
    assert_eq!(w.b.settle(&sub), BY_HOUR);
}
