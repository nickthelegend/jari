import { describe, expect, it } from "vitest";
import { scValToNative } from "@stellar/stellar-sdk";
import {
  LIMITS,
  SAMPLE_MATCH,
  SAMPLE_QUOTES,
  VerdictCode as V,
  answerHash,
  answerScVal,
  candidates,
  findSubset,
  judge,
  moneyChecks,
  refereeChecks,
  sentences,
  smudge,
  solve,
  taskHash,
  taskScVal,
  toAnswer,
  toRefTask,
  toVerdict,
  utf8,
  verdictHash,
  verdictScVal,
  verdictText,
  type Job,
  type Milestone,
  type QuoteTask,
  type ReceiptCheck,
  type RefAnswer,
  type RefTask,
} from "../../src/index.js";

// The same text, cuts and expected verdicts as packages/contracts/referee/src/test.rs.
const TEXT = "Stellar was founded in 2014. A payment on Stellar settles in about five seconds. Fees are tiny. Every payment on Stellar is final.";
const task: QuoteTask = { kind: "quotes", text: TEXT, word: "payment", need: 2, minLen: 20 };
const cut = (at: number, n: number) => ({ at, text: TEXT.slice(at, at + n) });
const q = (...quotes: { at: number; text: string }[]): RefAnswer => ({ kind: "quotes", quotes });
const bills: RefTask = { kind: "invoices", lines: [1250n, 400n, 7999n, 310n, 1845n], payment: 3405n };
const inv = (...lines: number[]): RefAnswer => ({ kind: "invoices", lines });
const v = (t: RefTask, a: RefAnswer) => {
  const r = judge(t, a);
  return [r.code, r.item, Number(r.at)];
};

describe("the check, same cases as the contract's tests", () => {
  it("quotes", () => {
    expect(v(task, q(cut(29, 51), cut(96, 34)))).toEqual([V.Pass, 0, 0]);
    expect(v(task, q(cut(29, 51)))).toEqual([V.TooFew, 0, 1]);
    expect(v(task, q(cut(29, 51), cut(96, 19)))).toEqual([V.TooShort, 1, 19]);
    expect(v(task, q({ at: 30, text: TEXT.slice(29, 80) }, cut(96, 34)))).toEqual([V.NotInText, 0, 30]);
    expect(v(task, q(cut(0, 28), cut(96, 34)))).toEqual([V.NoWord, 0, 0]);
    expect(v(task, q(cut(29, 51), cut(29, 51)))).toEqual([V.Overlap, 1, 29]);
    expect(v(task, q(cut(29, 30), cut(30, 30)))).toEqual([V.Overlap, 1, 30]);
    expect(v(task, q(cut(96, 34), cut(29, 51)))).toEqual([V.Overlap, 1, 29]);
  });
  it("a quote past the end of the text", () => {
    expect(v(task, q(cut(29, 51), { at: TEXT.length - 25, text: TEXT.slice(-25) + " payment" }))).toEqual([V.NotInText, 1, TEXT.length]);
    expect(v(task, q(cut(29, 51), { at: 0xffffffff, text: TEXT.slice(29, 80) }))).toEqual([V.NotInText, 1, 0xffffffff]);
  });
  it("invoices", () => {
    expect(v(bills, inv(0, 3, 4))).toEqual([V.Pass, 0, 0]);
    expect(v(bills, inv(0, 0, 4))).toEqual([V.BadLine, 1, 0]);
    expect(v(bills, inv(4, 3, 0))).toEqual([V.BadLine, 1, 3]);
    expect(v(bills, inv(0, 5))).toEqual([V.BadLine, 1, 5]);
    expect(v(bills, inv(0, 4))).toEqual([V.WrongTotal, 0, 3095]);
  });
  it("refuses to judge an answer of the other kind", () => {
    expect(() => judge(task, inv(0))).toThrow(/other kind/);
  });
});

describe("encoding", () => {
  it("round-trips tasks, answers and verdicts, non-ASCII text included", () => {
    const t: RefTask = { ...task, text: "Préparé à Séoul: 품앗이 means trading work. " + TEXT };
    expect(toRefTask(scValToNative(taskScVal(t)))).toEqual(t);
    expect(toRefTask(scValToNative(taskScVal(bills)))).toEqual(bills);
    for (const a of [q(cut(29, 51)), inv(0, 3)]) expect(toAnswer(scValToNative(answerScVal(a)))).toEqual(a);
    const bad = judge(bills, inv(0, 4));
    expect(toVerdict(scValToNative(verdictScVal(bad)))).toEqual(bad);
  });
});

describe("workers", () => {
  it("byte offsets hold after multi-byte characters", () => {
    const text = "Café “Ünal” opened. A payment of 5 € was made there.\nNo payment followed! v1.5 stays one payment sentence.";
    const bytes = utf8(text);
    const s = sentences(text);
    expect(s.map((x) => x.text)).toEqual(["Café “Ünal” opened.", "A payment of 5 € was made there.", "No payment followed!", "v1.5 stays one payment sentence."]);
    for (const x of s) expect(new TextDecoder().decode(bytes.slice(x.at, x.at + utf8(x.text).length))).toBe(x.text);
  });
  it("Quill's answer passes and Smudge's fails, for both kinds", () => {
    for (const t of [task, bills]) {
      const good = solve(t);
      expect(judge(t, good).pass).toBe(true);
      const bad = smudge(t, good);
      expect(judge(t, bad).pass).toBe(false);
      expect(bad).not.toEqual(good);
    }
    // one letter, in the last quote
    const bad = smudge(task, solve(task));
    expect(judge(task, bad)).toMatchObject({ code: V.NotInText, item: 1 });
  });
  it("Smudge changes a number when the quote has one, and never to the same digit", () => {
    for (let n = 1; n <= 9; n++) {
      const t: RefTask = { ...task, text: `Notice is ${n} days.`, word: "notice", need: 1, minLen: 5 };
      const bad = smudge(t, solve(t));
      expect(judge(t, bad)).toMatchObject({ code: V.NotInText, at: 10n });
    }
  });
  it("Smudge still fails when a single invoice is the whole answer", () => {
    const one: RefTask = { kind: "invoices", lines: [500n, 700n], payment: 700n };
    expect(solve(one)).toEqual(inv(1));
    expect(judge(one, smudge(one, solve(one))).pass).toBe(false);
  });
  it("says so when a job has no answer", () => {
    expect(() => solve({ ...task, need: 3 })).toThrow(/2 sentences that mention “payment”; the job wants 3/);
    expect(() => solve({ kind: "invoices", lines: [200n, 400n], payment: 300n })).toThrow(/no set/);
  });
  it("finds a subset among 40 invoices", () => {
    const lines = Array.from({ length: LIMITS.lines }, (_, i) => BigInt(1000 + ((i * 7919) % 9000)));
    const want = [3, 9, 17, 22, 31, 38];
    const target = want.reduce((a, i) => a + lines[i], 0n);
    const got = findSubset(lines, target)!;
    expect(got.reduce((a, i) => a + lines[i], 0n)).toBe(target);
    expect([...got].sort((a, b) => a - b)).toEqual(got);
  });
  it("skips sentences over the contract's quote limit", () => {
    expect(candidates({ text: `payment ${"x".repeat(LIMITS.quote)}. A short payment.`, word: "PAYMENT", minLen: 5 }).map((c) => c.text)).toEqual(["A short payment."]);
  });
});

it("explains each verdict in one plain sentence", () => {
  expect(verdictText(judge(bills, inv(0, 4)), bills)).toBe("The invoices add up to 30.95, not 34.05.");
  expect(verdictText(judge(task, q(cut(29, 51))), task)).toBe("Only 1 quote; the job asked for 2.");
  expect(verdictText(judge(task, q(cut(29, 51), cut(96, 34))), task)).toBe("Every quote is in the text, word for word.");
});

it("the sample jobs have one honest answer each", () => {
  const q3 = solve(SAMPLE_QUOTES);
  expect(judge(SAMPLE_QUOTES, q3).pass).toBe(true);
  expect(candidates(SAMPLE_QUOTES)).toHaveLength(3);
  expect(verdictText(judge(SAMPLE_QUOTES, smudge(SAMPLE_QUOTES, q3)), SAMPLE_QUOTES)).toBe("Quote 3 is not what the text says.");
  // exactly one of the 1023 sets of invoices adds up to the payment
  let n = 0;
  for (let m = 1; m < 1 << SAMPLE_MATCH.lines.length; m++) if (SAMPLE_MATCH.lines.reduce((a, l, i) => (m & (1 << i) ? a + l : a), 0n) === SAMPLE_MATCH.payment) n++;
  expect(n).toBe(1);
  expect(solve(SAMPLE_MATCH)).toEqual({ kind: "invoices", lines: [3, 4, 7, 9] });
});

describe("receipt checks", () => {
  const REF = "CC3GGZYZ4M7R5PC6KGMPZG5W2BHD5JNFWFL4TYLYCX5TWJDJQUQILCXK";
  const make = (honest: boolean): { job: Job; answer: RefAnswer; verdict: ReturnType<typeof judge> } => {
    const answer = honest ? solve(bills) : smudge(bills, solve(bills));
    const verdict = judge(bills, answer);
    const m = { amount: 250n, kind: 0, checkHash: taskHash(bills), verifiers: [REF], threshold: 1, fee: 0n, status: honest ? "Released" : "Failed", resultHash: answerHash(answer), deliveredAt: 1n, settledAt: 2n, passes: 0, fails: 0, attestations: [{ verifier: REF, pass: verdict.pass, reportHash: verdictHash(verdict), at: 2n }] } as Milestone;
    const job = { id: 1n, buyer: "G", provider: "G2", token: "C", specHash: m.checkHash, deadline: 9n, createdAt: 0n, status: "Completed", next: 1, failedIdx: null, total: 250n, released: honest ? 250n : 0n, feesPaid: 0n, refunded: honest ? 0n : 250n, milestones: [m] } as Job;
    return { job, answer, verdict };
  };
  const bad = (cs: ReceiptCheck[]) => cs.filter((c) => !c.ok).map((c) => c.id);
  it("hold for a paid and for a refunded job", () => {
    for (const honest of [true, false]) {
      const { job, answer, verdict } = make(honest);
      expect(bad([...refereeChecks(job, 0, REF, bills, answer, verdict), ...moneyChecks(job, "XLM")])).toEqual([]);
    }
  });
  it("name what was tampered with", () => {
    const { job, answer, verdict } = make(true);
    expect(bad(refereeChecks(job, 0, REF, { ...bills, payment: 1n } as RefTask, answer, verdict))).toEqual(["task", "check", "report"]);
    expect(bad(refereeChecks(job, 0, REF, bills, { kind: "invoices", lines: [0] }, verdict))).toEqual(["answer", "check", "report"]);
    expect(bad(refereeChecks({ ...job, milestones: [{ ...job.milestones[0], verifiers: ["GSOMEONE"] }] }, 0, REF, bills, answer, verdict))).toEqual(["judge"]);
    expect(bad(moneyChecks({ ...job, released: 249n }, "XLM"))).toEqual(["released"]);
  });
});
