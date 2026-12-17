import { describe, expect, it } from "vitest";
import { scValToNative } from "@stellar/stellar-sdk";
import { BudgetClient, Chain, EscrowClient, IntentsClient, MarketClient, jobTotal, spendCalls } from "../../src/index.js";

const chain = new Chain();
const BUDGET = "CCPDAQNUNKUES42MUZQHLQ2IJELQ7XRQDZZ2OGGYFZD3IKFKESMEHSN5";
const intents = new IntentsClient(chain, "CBFLLBYZFMCBB6ZZJK7ANHLPRGUWZTBJD3MU43MQLEQXNB73DUMZL45F");
const escrow = new EscrowClient(chain, "CDSW4DD3WE34LI3D2ZKC5POFAGX2T5VZZ4ZXLIPKUYCG4SVJVPGUSCZW");
const market = new MarketClient(chain, "CC4OZF6IZJTKIKI3UYONLKA72VISWXPFVXU4BFREJAZDNUMS2JCTF7F5");
const budget = new BudgetClient(chain, BUDGET);
const USDC = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";
const XLM = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
const PROV = "GDNG6RONDHNPM72NF47DI3YNUTGYJVRXEIXJIZM435OUSFM2K7ODY5OJ";
const h = "11".repeat(32);
const nat = (c: { args: any[] }) => c.args.map((a) => scValToNative(a));

describe("budget.spend argument builders (budget is the funder)", () => {
  it("swap: post_swap(budget, ...) pulling amount_in", () => {
    const c = spendCalls.postSwap(BUDGET, intents, { tokenIn: USDC, tokenOut: XLM, amountIn: 50_000_000n, signedMin: 452_364_113n, quoteHash: h, refPath: [USDC, XLM], solverBps: 3000, bidLedgers: 12, fillLedgers: 60 });
    expect(c).toMatchObject({ kind: "swap", amount: 50_000_000n, target: intents.id, func: "post_swap", provider: intents.id });
    const a = nat(c);
    expect(a[0]).toBe(BUDGET);
    expect(a.slice(1, 5)).toEqual([USDC, XLM, 50_000_000n, 452_364_113n]);
    expect(Buffer.from(a[5]).toString("hex")).toBe(h);
    expect(a.slice(6)).toEqual([[USDC, XLM], 3000, 12, 60]);
  });
  it("job: open_job(budget, ...) pulls every milestone plus verifier fees", () => {
    const ms = [
      { amount: 10n, kind: 1, checkHash: h, verifiers: ["GC7QXAQYGT46YI2E52QFMZS6S6RYMYS52WYNV33JUU3SZVZU4ARQCVUH"], threshold: 1, fee: 2n },
      { amount: 5n, kind: 3, checkHash: h, verifiers: [], threshold: 0, fee: 0n },
    ];
    expect(jobTotal(ms)).toBe(17n);
    const c = spendCalls.openJob(BUDGET, escrow, { provider: PROV, token: USDC, specHash: h, milestones: ms, deadline: 99n });
    expect(c).toMatchObject({ kind: "job", amount: 17n, provider: PROV, func: "open_job" });
    expect(nat(c)[0]).toBe(BUDGET);
  });
  it("channel, sub, task, buy put the budget first and pull the right amount", () => {
    const ch = spendCalls.openChannel(BUDGET, market, { payee: PROV, token: USDC, deposit: 7n, commitKey: h, plan: null, pricePerCall: 1n, refundWait: 120n });
    expect(ch).toMatchObject({ kind: "channel", amount: 7n, func: "open_channel" });
    expect(nat(ch)[0]).toBe(BUDGET);
    expect(nat(ch)[5]).toBeNull();
    const sub = spendCalls.subscribe(BUDGET, market, { plan: 2n, periods: 3, provider: PROV, pricePerPeriod: 4n });
    expect(sub).toMatchObject({ kind: "sub", amount: 12n, func: "subscribe" });
    expect(nat(sub)).toEqual([BUDGET, 2n, 3]);
    const t = spendCalls.postTask(BUDGET, escrow, { token: USDC, reward: 9n, specHash: h, freeSubmissions: 2, deposit: 1n, arbiter: PROV, minPassed: 0, deadline: 5n });
    expect(t).toMatchObject({ kind: "task", amount: 9n, func: "post_task" });
    expect(nat(t)[0]).toBe(BUDGET);
    const b = spendCalls.lockPurchase(BUDGET, escrow, { provider: PROV, token: USDC, amount: 3n, keyHash: h, ctHash: h, expiry: 5n });
    expect(b).toMatchObject({ kind: "buy", amount: 3n, func: "lock_purchase" });
    expect(nat(b)[0]).toBe(BUDGET);
  });
  it("spend(kind, provider, amount, target, func, args) has the contract's argument shape", () => {
    const c = spendCalls.postTask(BUDGET, escrow, { token: USDC, reward: 9n, specHash: h, freeSubmissions: 2, deposit: 1n, arbiter: PROV, minPassed: 0, deadline: 5n });
    const args = budget.spendArgs(c).map((a) => (a as any).type);
    expect(args).toEqual(["scvSymbol", "scvAddress", "scvI128", "scvAddress", "scvSymbol", "scvVec"]);
  });
});
