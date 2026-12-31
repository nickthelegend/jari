/** Real payment pages from test/record-customers.ts, replayed without network access. */
import { describe, expect, it } from "vitest";
import { customerFacts, type CustomerPayment, type PaymentPage } from "../../src/index.js";
import fixture from "../fixtures/customers.json" with { type: "json" };

const { addresses: a, pages, earned } = fixture;
const histories = Object.fromEntries(Object.entries(a).map(([key, address]) => [address, pages[key as keyof typeof a]]));
const transfer = pages.child._embedded.records.find((op) => op.type === "payment")!;
const tx = transfer.transaction_hash;
const rent = { payer: earned.who, amount: BigInt(earned.amount), tx: earned.tx };
const payment = (payer: string): CustomerPayment => ({ payer, amount: 1n, tx });
const check = (owner: string, payer: string, h: Record<string, PaymentPage> = histories, wallet?: string) =>
  customerFacts({ owner, wallet, histories: h, payments: [payment(payer)], incomeComplete: true });

describe("links between a customer and an agent", () => {
  it("identifies owner and agent addresses with the payment behind each", () => {
    expect(check(a.child, a.child).details[0].evidence).toEqual([{ kind: "owner", transactions: [tx] }]);
    expect(check(a.sibling, a.child, histories, a.child).details[0].evidence).toContainEqual({ kind: "agent", transactions: [tx] });
  });
  it("finds the owner creating the customer even from the owner's page alone", () => {
    expect(check(a.parent, a.child, { [a.parent]: pages.parent })).toMatchObject({
      linked: 1, complete: true, details: [{ evidence: [{ kind: "created_by_owner", transactions: [tx] }] }],
    });
  });
  it("recognizes two accounts created together and cites their single transaction once", () => {
    expect(check(a.sibling, a.child).details[0].evidence).toEqual([{ kind: "same_creator", transactions: [tx] }]);
  });
  it("finds a direct payment in either direction without duplicating it", () => {
    for (const [owner, customer] of [[a.child, a.other], [a.other, a.child]]) {
      expect(check(owner, customer).details[0].evidence).toEqual([{ kind: "direct_payment", transactions: [tx] }]);
    }
  });
  it("marks our published renter with its earned rental transaction", () => {
    expect(customerFacts({ owner: a.parent, histories, payments: [rent], incomeComplete: true })).toMatchObject({
      customers: 1, biggest_share_pct: 100, ours: 1, linked: 0, complete: true,
      details: [{ address: a.ours, evidence: [{ kind: "ours", transactions: [earned.tx] }] }],
    });
  });
  it("does not link unrelated wallets created by Friendbot", () => {
    expect(check(a.parent, a.other)).toMatchObject({ linked: 0, complete: true, details: [{ evidence: [] }] });
  });
  it("stops after one step even when the customer's sibling has paid the owner", () => {
    expect(check(a.other, a.sibling)).toMatchObject({ complete: true, linked: 0, ours: 0 });
  });
  it("keeps a visible link on a truncated page but withholds the total", () => {
    expect(check(a.sibling, a.child, { ...histories, [a.child]: pages.incomplete })).toMatchObject({
      complete: false, linked: null, customers: 1, details: [{ complete: false, evidence: [{ kind: "same_creator" }] }],
    });
    expect(check(a.sibling, a.child, {})).toMatchObject({ complete: false, linked: null });
  });
  it("adds repeat payments before computing the largest share and ignores unpaid hires", () => {
    const payments = [payment(a.child), payment(a.child), payment(a.sibling), { payer: a.other, amount: 0n }];
    expect(customerFacts({ owner: a.parent, histories, payments, incomeComplete: true })).toMatchObject({
      customers: 2, biggest_share_pct: 66.66, linked: 2, ours: 0, complete: true,
    });
  });
  it("distinguishes no income from missing income", () => {
    const input = { owner: a.child, histories, payments: [] };
    expect(customerFacts({ ...input, incomeComplete: true })).toMatchObject({ customers: 0, biggest_share_pct: null, linked: 0, complete: true });
    expect(customerFacts({ ...input, incomeComplete: false })).toMatchObject({ customers: null, biggest_share_pct: null, linked: null, ours: null, complete: false });
  });
});

it("marks both recorded court owners and the judge wallets even without a transaction link", () => {
  const addresses = [
    "GBG76O5YTZXDSTLBZLCIPOUKWM5G4V7GLKD6J6Q3SSWJCVNWFB2PD5HO",
    "GBRX5ZHEQLNE43KSKKLNVFEB2NKN4DTARROYOFNZWMOKFOYIUG3UIDQ2",
    "GB2HUG5F3MZKGQT5GUXIME2ASCMVACO36F4SMKZZ7SJLYSBZHTZF4HRQ",
    "GCMADFSU6EHWSUSPMN5IWFI6WR6K5PBGCXM32HIA3JMZAAV3Y6U7CB75",
    "GC2YEFYF4I2OWTBKTO6WISQ3GWJKRXNBIVKZSI7WT3AEMES6F6ENDXBP",
  ];
  const report = customerFacts({ owner: a.parent, histories: {}, payments: addresses.map((payer) => ({ payer, amount: 1n })), incomeComplete: true });
  expect(report.ours).toBe(addresses.length);
  expect(report.details.every((d) => d.evidence.some((e) => e.kind === "ours"))).toBe(true);
  expect(report.complete).toBe(false);
});
