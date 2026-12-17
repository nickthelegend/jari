//! Market tests against the real registry contract and Stellar Asset Contract
//! tokens. Channel commitments are signed with real ed25519 keys
//! (ed25519-dalek) over the exact byte layout in the crate docs, and checked
//! on chain by `env.crypto().ed25519_verify`.
extern crate std;
use super::*;
use ed25519_dalek::{Signer, SigningKey};
use pumasi_registry::{Registry, RegistryClient as RegClient};
use soroban_sdk::{
    testutils::{Address as _, Events as _, Ledger, MockAuth, MockAuthInvoke},
    token::{StellarAssetClient, TokenClient},
    Event, IntoVal,
};

const U: i128 = 10_000_000;
const T0: u64 = 1_800_000_000;
const DAY: u64 = 86_400;
/// Fixed market id for the test vectors (a valid contract strkey over 32 bytes of 0x50).
const VECTOR_MARKET: &str = "CBIFAUCQKBIFAUCQKBIFAUCQKBIFAUCQKBIFAUCQKBIFAUCQKBIFB6GY";

struct W {
    env: Env,
    reg: RegClient<'static>,
    m: MarketClient<'static>,
    usdc: Address,
    provider: Address,
    reseller: Address,
    payer: Address,
    sk: SigningKey,
}

fn world_at(fixed: Option<&str>) -> W {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(T0);
    let admin = Address::generate(&env);
    let reg = RegClient::new(&env, &env.register(Registry, (admin.clone(),)));
    let m_id = match fixed {
        Some(s) => {
            let a = Address::from_str(&env, s);
            env.register_at(&a, Market, (admin.clone(), reg.address.clone()))
        }
        None => env.register(Market, (admin.clone(), reg.address.clone())),
    };
    reg.set_reporter(&m_id, &true);
    let usdc = env.register_stellar_asset_contract_v2(admin.clone()).address();
    let provider = Address::generate(&env);
    let reseller = Address::generate(&env);
    let payer = Address::generate(&env);
    let n = |s: &str| String::from_str(&env, s);
    reg.register(&reseller, &3, &n("Resale desk"), &n(""), &n(""), &0, &true);
    for a in [&reseller, &payer] {
        StellarAssetClient::new(&env, &usdc).mint(a, &(1_000 * U));
    }
    W { m: MarketClient::new(&env, &m_id), reg, usdc, provider, reseller, payer, sk: SigningKey::from_bytes(&[7u8; 32]), env }
}

fn w() -> W {
    world_at(None)
}

impl W {
    fn bal(&self, a: &Address) -> i128 {
        TokenClient::new(&self.env, &self.usdc).balance(a)
    }
    fn s(&self, v: &str) -> String {
        String::from_str(&self.env, v)
    }
    fn h(&self, b: u8) -> BytesN<32> {
        BytesN::from_array(&self.env, &[b; 32])
    }
    fn pk(&self) -> BytesN<32> {
        BytesN::from_array(&self.env, &self.sk.verifying_key().to_bytes())
    }
    fn sign(&self, ch: u64, cumulative: i128, calls: u32) -> BytesN<64> {
        let msg: std::vec::Vec<u8> = self.m.commitment_message(&ch, &cumulative, &calls).iter().collect();
        BytesN::from_array(&self.env, &self.sk.sign(&msg).to_bytes())
    }
    /// Scout's plan: 100 calls / day for 5 USDC, resale at 0.04/call wholesale, 20% royalty.
    fn plan(&self, resale: bool) -> u64 {
        self.m.list_plan(&self.provider, &self.usdc, &self.s("Scout daily"), &100, &(5 * U), &DAY, &resale, &(if resale { U / 25 } else { 0 }), &2_000)
    }
    fn later(&self, secs: u64) {
        self.env.ledger().with_mut(|l| l.timestamp += secs);
    }
    fn last_event(&self) -> soroban_sdk::xdr::ContractEvent {
        self.env.events().all().filter_by_contract(&self.m.address).events().last().unwrap().clone()
    }
}

// ================================================================== plans + subs

#[test]
fn subscription_periods_claim_once_begun_and_cancel_refunds_the_rest() {
    let w = w();
    let plan = w.plan(false);
    let sub = w.m.subscribe(&w.payer, &plan, &3);
    assert_eq!(w.bal(&w.payer), 985 * U);
    w.m.claim_period(&w.provider, &sub, &0, &w.h(1));
    assert_eq!(
        w.last_event(),
        PeriodClaimed { id: sub, plan, period: 0, provider: w.provider.clone(), amount: 5 * U, receipt_hash: w.h(1) }.to_xdr(&w.env, &w.m.address)
    );
    assert_eq!(w.bal(&w.provider), 5 * U);
    assert_eq!(w.m.try_claim_period(&w.provider, &sub, &0, &w.h(1)), Err(Ok(Error::AlreadyClaimed)));
    assert_eq!(w.m.try_claim_period(&w.provider, &sub, &1, &w.h(2)), Err(Ok(Error::PeriodNotStarted)));
    assert_eq!(w.m.try_claim_period(&w.payer, &sub, &0, &w.h(2)), Err(Ok(Error::NotProvider)));
    w.later(DAY + DAY / 2); // inside period 1
    w.m.claim_period(&w.provider, &sub, &1, &w.h(2));
    assert_eq!(w.m.try_cancel_sub(&w.provider, &sub), Err(Ok(Error::NotSubscriber)));
    assert_eq!(w.m.cancel_sub(&w.payer, &sub), 5 * U); // period 2 never began
    assert_eq!(w.bal(&w.payer), 990 * U);
    let s = w.m.sub(&sub);
    assert_eq!((s.status, s.periods, s.refunded), (SubStatus::Cancelled, 2, 5 * U));
    assert_eq!(s.claimed.get(1), Some(w.h(2)));
    assert_eq!(w.m.try_claim_period(&w.provider, &sub, &2, &w.h(3)), Err(Ok(Error::BadPeriod)));
    assert_eq!(w.m.try_cancel_sub(&w.payer, &sub), Err(Ok(Error::NotActive)));
    assert_eq!(w.bal(&w.m.address), 0);
    assert_eq!(w.m.plan(&plan).subscribers, 1);
    assert_eq!((w.m.plan_count(), w.m.sub_count()), (1, 1));
}

#[test]
fn a_begun_but_unclaimed_period_stays_claimable_after_cancel() {
    let w = w();
    let plan = w.plan(false);
    let sub = w.m.subscribe(&w.payer, &plan, &4);
    w.later(10);
    assert_eq!(w.m.cancel_sub(&w.payer, &sub), 15 * U);
    w.m.claim_period(&w.provider, &sub, &0, &w.h(1));
    assert_eq!(w.bal(&w.provider), 5 * U);
    assert_eq!(w.bal(&w.m.address), 0);
}

#[test]
fn plan_and_subscription_refusals() {
    let w = w();
    let l = |price: i128, calls: u32, period: u64, resale: bool, wholesale: i128, bps: u32, name: &str| {
        w.m.try_list_plan(&w.provider, &w.usdc, &w.s(name), &calls, &price, &period, &resale, &wholesale, &bps)
    };
    assert_eq!(l(0, 1, 1, false, 0, 0, "x"), Err(Ok(Error::BadAmount)));
    assert_eq!(l(U, 1, 1, false, -1, 0, "x"), Err(Ok(Error::BadAmount)));
    assert_eq!(l(U, 1, 1, true, 0, 0, "x"), Err(Ok(Error::BadAmount)));
    assert_eq!(l(U, 0, 1, false, 0, 0, "x"), Err(Ok(Error::BadPlan)));
    assert_eq!(l(U, 1, 0, false, 0, 0, "x"), Err(Ok(Error::BadPlan)));
    assert_eq!(l(U, 1, 1, false, 0, 10_001, "x"), Err(Ok(Error::BadPlan)));
    assert_eq!(l(U, 1, 1, false, 0, 0, ""), Err(Ok(Error::BadPlan)));
    let plan = w.plan(false);
    assert_eq!(w.m.try_subscribe(&w.payer, &plan, &0), Err(Ok(Error::BadPeriods)));
    assert_eq!(w.m.try_subscribe(&w.payer, &plan, &53), Err(Ok(Error::BadPeriods)));
    assert_eq!(w.m.try_subscribe(&w.payer, &9, &1), Err(Ok(Error::NotFound)));
    assert_eq!(w.m.try_sub(&0), Err(Ok(Error::NotFound)));
    assert_eq!(w.m.try_channel(&0), Err(Ok(Error::NotFound)));
}

// ================================================================== resale

#[test]
fn wholesale_needs_an_opted_in_plan_and_a_registered_reseller() {
    let w = w();
    let closed = w.plan(false);
    let open = w.plan(true);
    assert_eq!(w.m.try_buy_wholesale(&w.reseller, &closed, &10), Err(Ok(Error::NotResellable)));
    assert_eq!(w.m.try_buy_wholesale(&w.payer, &open, &10), Err(Ok(Error::NotReseller)));
    assert_eq!(w.m.try_buy_wholesale(&w.reseller, &open, &0), Err(Ok(Error::BadAmount)));
    assert_eq!(w.m.buy_wholesale(&w.reseller, &open, &12), 12);
    assert_eq!(w.bal(&w.provider), 12 * U / 25);
    assert_eq!(w.m.buy_wholesale(&w.reseller, &open, &3), 15);
    assert_eq!(w.m.allocation(&w.reseller, &open), 15);
    assert_eq!(w.m.allocation(&w.reseller, &closed), 0);
    assert_eq!(w.m.plan(&open).wholesale_calls_sold, 15);
}

#[test]
fn resale_channel_settles_consume_wholesale_calls_and_pay_the_royalty() {
    let w = w();
    let plan = w.plan(true);
    w.m.buy_wholesale(&w.reseller, &plan, &12);
    let provider_after_wholesale = w.bal(&w.provider);
    let price = U / 10; // the reseller charges 0.10 per call
    let ch = w.m.open_channel(&w.payer, &w.reseller, &w.usdc, &(2 * U), &w.pk(), &Some(plan), &price, &120);
    let c = w.m.channel(&ch);
    assert!(c.resale);
    assert_eq!((c.provider.clone(), c.royalty_bps), (Some(w.provider.clone()), 2_000));

    // 5 calls
    w.m.settle(&w.reseller, &ch, &(5 * price), &5, &w.sign(ch, 5 * price, 5));
    assert_eq!(
        w.last_event(),
        ChannelSettled { id: ch, payee: w.reseller.clone(), cumulative: 5 * price, calls: 5, delta: 5 * price, calls_delta: 5, royalty: 5 * price / 5, to_payee: 4 * price, allocation_left: 7 }
            .to_xdr(&w.env, &w.m.address)
    );
    assert_eq!(w.bal(&w.provider) - provider_after_wholesale, price);
    // 12 calls in total: exactly the allocation
    w.m.settle(&w.reseller, &ch, &(12 * price), &12, &w.sign(ch, 12 * price, 12));
    assert_eq!(w.m.allocation(&w.reseller, &plan), 0);
    let royalties = 12 * price * 2_000 / 10_000;
    assert_eq!(w.bal(&w.provider) - provider_after_wholesale, royalties);
    assert_eq!(w.reg.rep(&w.provider).royalties, royalties);
    assert_eq!(w.m.plan(&plan).royalties_paid, royalties);
    // a 13th call has no wholesale call behind it
    assert_eq!(
        w.m.try_settle(&w.reseller, &ch, &(13 * price), &13, &w.sign(ch, 13 * price, 13)),
        Err(Ok(Error::AllocationExhausted))
    );
    // cooperative close refunds the unspent deposit
    w.m.close(&w.reseller, &ch, &(12 * price), &12, &w.sign(ch, 12 * price, 12));
    assert_eq!(w.bal(&w.payer), 1_000 * U - 12 * price);
    assert_eq!(w.bal(&w.reseller), 1_000 * U - 12 * U / 25 + 12 * price - royalties);
    assert_eq!(w.bal(&w.m.address), 0);
    assert_eq!(w.m.channel(&ch).status, ChannelStatus::Closed);
}

#[test]
fn reselling_a_plan_whose_provider_did_not_opt_in_is_refused_on_chain() {
    let w = w();
    let plan = w.plan(false);
    assert_eq!(
        w.m.try_open_channel(&w.payer, &w.reseller, &w.usdc, &U, &w.pk(), &Some(plan), &(U / 10), &120),
        Err(Ok(Error::NotResellable))
    );
    // the provider itself may sell its own plan over a channel
    let ch = w.m.open_channel(&w.payer, &w.provider, &w.usdc, &U, &w.pk(), &Some(plan), &(U / 10), &120);
    assert!(!w.m.channel(&ch).resale);
    let other = w.env.register_stellar_asset_contract_v2(Address::generate(&w.env)).address();
    assert_eq!(
        w.m.try_open_channel(&w.payer, &w.provider, &other, &U, &w.pk(), &Some(plan), &(U / 10), &120),
        Err(Ok(Error::TokenMismatch))
    );
}

// ================================================================== channels

#[test]
fn channel_commitments_are_checked() {
    let w = w();
    let price = U / 10;
    let ch = w.m.open_channel(&w.payer, &w.provider, &w.usdc, &U, &w.pk(), &None, &price, &120);
    assert_eq!(w.bal(&w.payer), 999 * U);
    w.m.settle(&w.provider, &ch, &(3 * price), &3, &w.sign(ch, 3 * price, 3));
    assert_eq!(w.bal(&w.provider), 3 * price);
    // settling the same commitment again pays nothing
    w.m.settle(&w.provider, &ch, &(3 * price), &3, &w.sign(ch, 3 * price, 3));
    assert_eq!(w.bal(&w.provider), 3 * price);
    assert_eq!(w.m.try_settle(&w.provider, &ch, &(2 * price), &3, &w.sign(ch, 2 * price, 3)), Err(Ok(Error::Stale)));
    assert_eq!(w.m.try_settle(&w.provider, &ch, &(3 * price), &2, &w.sign(ch, 3 * price, 2)), Err(Ok(Error::Stale)));
    assert_eq!(w.m.try_settle(&w.provider, &ch, &(U + 1), &20, &w.sign(ch, U + 1, 20)), Err(Ok(Error::OverDeposit)));
    assert_eq!(w.m.try_settle(&w.provider, &ch, &(5 * price), &4, &w.sign(ch, 5 * price, 4)), Err(Ok(Error::OverPrice)));
    assert_eq!(w.m.try_settle(&w.payer, &ch, &(4 * price), &4, &w.sign(ch, 4 * price, 4)), Err(Ok(Error::NotPayee)));
    // a signature over other numbers, or by another key, traps in ed25519_verify
    assert!(w.m.try_settle(&w.provider, &ch, &(4 * price), &4, &w.sign(ch, 4 * price, 5)).is_err());
    let mallory = SigningKey::from_bytes(&[9u8; 32]);
    let msg: std::vec::Vec<u8> = w.m.commitment_message(&ch, &(4 * price), &4).iter().collect();
    let forged = BytesN::from_array(&w.env, &mallory.sign(&msg).to_bytes());
    assert!(w.m.try_settle(&w.provider, &ch, &(4 * price), &4, &forged).is_err());
    // a commitment for another channel id does not verify here
    let ch2 = w.m.open_channel(&w.payer, &w.provider, &w.usdc, &U, &w.pk(), &None, &price, &120);
    assert!(w.m.try_settle(&w.provider, &ch2, &(4 * price), &4, &w.sign(ch, 4 * price, 4)).is_err());
    assert_eq!(w.bal(&w.provider), 3 * price);
}

#[test]
fn close_start_lets_the_payee_settle_during_the_wait_then_finalize_refunds() {
    let w = w();
    let price = U / 10;
    let ch = w.m.open_channel(&w.payer, &w.provider, &w.usdc, &(2 * U), &w.pk(), &None, &price, &120);
    w.m.top_up(&w.payer, &ch, &U);
    assert_eq!(w.m.channel(&ch).deposit, 3 * U);
    let signed_before = w.sign(ch, 7 * price, 7);
    assert_eq!(w.m.try_close_start(&w.provider, &ch), Err(Ok(Error::NotPayer)));
    assert_eq!(w.m.close_start(&w.payer, &ch), T0 + 120);
    assert_eq!(w.m.try_close_start(&w.payer, &ch), Err(Ok(Error::Closing)));
    assert_eq!(w.m.try_top_up(&w.payer, &ch, &U), Err(Ok(Error::Closing)));
    assert_eq!(w.m.try_finalize(&ch), Err(Ok(Error::TooEarly)));
    w.later(60);
    // a commitment signed before close_start still settles during the wait
    w.m.settle(&w.provider, &ch, &(7 * price), &7, &signed_before);
    assert_eq!(w.bal(&w.provider), 7 * price);
    w.later(60);
    w.m.finalize(&ch);
    assert_eq!(
        w.last_event(),
        ChannelClosed { id: ch, payer: w.payer.clone(), payee: w.provider.clone(), settled: 7 * price, calls: 7, refunded: 3 * U - 7 * price }
            .to_xdr(&w.env, &w.m.address)
    );
    assert_eq!(w.bal(&w.payer), 1_000 * U - 7 * price);
    assert_eq!(w.m.try_settle(&w.provider, &ch, &(8 * price), &8, &w.sign(ch, 8 * price, 8)), Err(Ok(Error::ChannelClosed)));
    assert_eq!(w.m.try_finalize(&ch), Err(Ok(Error::NotClosing)));
    assert_eq!(w.m.try_top_up(&w.payer, &ch, &U), Err(Ok(Error::ChannelClosed)));
    assert_eq!(w.m.try_close_start(&w.payer, &ch), Err(Ok(Error::ChannelClosed)));
}

#[test]
fn channel_open_and_top_up_refusals() {
    let w = w();
    let o = |deposit: i128, price: i128, wait: u64| w.m.try_open_channel(&w.payer, &w.provider, &w.usdc, &deposit, &w.pk(), &None, &price, &wait);
    assert_eq!(o(0, 1, 1), Err(Ok(Error::BadAmount)));
    assert_eq!(o(1, 0, 1), Err(Ok(Error::BadAmount)));
    assert_eq!(o(1, 1, MAX_REFUND_WAIT + 1), Err(Ok(Error::BadWait)));
    assert_eq!(w.m.try_open_channel(&w.payer, &w.provider, &w.usdc, &U, &w.pk(), &Some(4), &1, &1), Err(Ok(Error::NotFound)));
    let ch = w.m.open_channel(&w.payer, &w.provider, &w.usdc, &U, &w.pk(), &None, &1, &0);
    assert_eq!(w.m.try_top_up(&w.payer, &ch, &0), Err(Ok(Error::BadAmount)));
    assert_eq!(w.m.try_top_up(&w.provider, &ch, &1), Err(Ok(Error::NotPayer)));
    assert_eq!(w.m.channel_count(), 1);
}

#[test]
fn settle_needs_only_the_payee_and_close_start_only_the_payer() {
    let w = w();
    let price = U / 10;
    let ch = w.m.open_channel(&w.payer, &w.provider, &w.usdc, &U, &w.pk(), &None, &price, &120);
    let sig = w.sign(ch, 2 * price, 2);
    w.env.set_auths(&[]);
    assert!(w.m.try_settle(&w.provider, &ch, &(2 * price), &2, &sig).is_err());
    w.env.mock_auths(&[MockAuth {
        address: &w.provider,
        invoke: &MockAuthInvoke { contract: &w.m.address, fn_name: "settle", args: (&w.provider, ch, 2 * price, 2u32, sig.clone()).into_val(&w.env), sub_invokes: &[] },
    }]);
    w.m.settle(&w.provider, &ch, &(2 * price), &2, &sig);
    assert_eq!(w.env.auths().len(), 1);
    assert_eq!(w.bal(&w.provider), 2 * price);
    assert!(w.m.try_close_start(&w.payer, &ch).is_err());
    w.env.mock_auths(&[MockAuth {
        address: &w.provider,
        invoke: &MockAuthInvoke { contract: &w.m.address, fn_name: "close_start", args: (&w.payer, ch).into_val(&w.env), sub_invokes: &[] },
    }]);
    assert!(w.m.try_close_start(&w.payer, &ch).is_err());
    w.env.mock_auths(&[MockAuth {
        address: &w.payer,
        invoke: &MockAuthInvoke { contract: &w.m.address, fn_name: "close_start", args: (&w.payer, ch).into_val(&w.env), sub_invokes: &[] },
    }]);
    w.m.close_start(&w.payer, &ch);
}

// ================================================================== test vectors

fn hex(b: &[u8]) -> std::string::String {
    b.iter().map(|x| std::format!("{:02x}", x)).collect()
}

/// Build the vectors JSON from the contract's own `commitment_message` and a
/// fixed ed25519 key, and check it byte for byte against
/// `market/test-vectors.json` (regenerate with PUMASI_WRITE_VECTORS=1).
#[test]
fn commitment_bytes_match_the_published_test_vectors() {
    let w = world_at(Some(VECTOR_MARKET));
    assert_eq!(w.m.address, Address::from_str(&w.env, VECTOR_MARKET));
    let cases: [(u64, i128, u32); 4] = [(0, 1_500_000, 3), (0, 4_000_000, 8), (1, 0, 0), (u64::MAX, i128::MAX, u32::MAX)];
    let mut items = std::vec::Vec::new();
    for (ch, cum, calls) in cases {
        let msg: std::vec::Vec<u8> = w.m.commitment_message(&ch, &cum, &calls).iter().collect();
        // layout: domain || ScVal(Address) XDR || u64 BE || i128 BE || u32 BE
        assert_eq!(&msg[..10], b"pumasi-ch1");
        assert_eq!(msg.len(), 10 + 40 + 8 + 16 + 4);
        assert_eq!(&msg[50..58], &ch.to_be_bytes());
        assert_eq!(&msg[58..74], &cum.to_be_bytes());
        assert_eq!(&msg[74..], &calls.to_be_bytes());
        let sig = w.sk.sign(&msg).to_bytes();
        items.push(std::format!(
            "    {{\n      \"channel\": \"{}\",\n      \"cumulative\": \"{}\",\n      \"calls\": {},\n      \"message_hex\": \"{}\",\n      \"signature_hex\": \"{}\"\n    }}",
            ch, cum, calls, hex(&msg), hex(&sig)
        ));
    }
    let json = std::format!(
        "{{\n  \"about\": \"Pumasi market channel commitments. msg = 'pumasi-ch1' || Address(market).toScVal().toXDR() || u64be(channel) || i128be(cumulative) || u32be(calls); sig = ed25519(secret_key, msg). channel and cumulative are decimal strings.\",\n  \"market\": \"{}\",\n  \"market_scval_xdr_hex\": \"{}\",\n  \"secret_key_hex\": \"{}\",\n  \"public_key_hex\": \"{}\",\n  \"vectors\": [\n{}\n  ]\n}}\n",
        VECTOR_MARKET,
        hex(&w.m.address.clone().to_xdr(&w.env).iter().collect::<std::vec::Vec<u8>>()),
        hex(&[7u8; 32]),
        hex(&w.sk.verifying_key().to_bytes()),
        items.join(",\n")
    );
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("test-vectors.json");
    if std::env::var("PUMASI_WRITE_VECTORS").is_ok() {
        std::fs::write(&path, &json).unwrap();
    }
    let on_disk = std::fs::read_to_string(&path).expect("market/test-vectors.json (run once with PUMASI_WRITE_VECTORS=1)");
    assert_eq!(on_disk, json, "test-vectors.json is out of date");

    // and the first two vectors settle on chain at that address
    let ch = w.m.open_channel(&w.payer, &w.provider, &w.usdc, &U, &w.pk(), &None, &500_000, &120);
    assert_eq!(ch, 0);
    for (cum, calls) in [(1_500_000i128, 3u32), (4_000_000, 8)] {
        let msg: std::vec::Vec<u8> = w.m.commitment_message(&ch, &cum, &calls).iter().collect();
        w.m.settle(&w.provider, &ch, &cum, &calls, &BytesN::from_array(&w.env, &w.sk.sign(&msg).to_bytes()));
    }
    assert_eq!(w.bal(&w.provider), 4_000_000);
}
