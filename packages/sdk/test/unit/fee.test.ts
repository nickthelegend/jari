import { describe, expect, it, vi } from "vitest";
import { Account, FeeBumpTransaction, Keypair, Operation, SorobanDataBuilder, Transaction, TransactionBuilder, rpc, xdr } from "@stellar/stellar-sdk";
import { FEE_FLOOR, FEE_LIMIT, FEE_MARGIN, Chain, JariError, TESTNET, feeFor, hashesOf, isFeeShort, payWith } from "../../src/index.js";

const XLM = 10_000_000n;
const ran = (r: xdr.InvokeHostFunctionResult) => [xdr.OperationResult.opInner(xdr.OperationResultTr.invokeHostFunction(r))];
const result = (r: xdr.InvokeHostFunctionResult) =>
  xdr.TransactionResult.fromXDR(
    new xdr.TransactionResult({ feeCharged: 100n, result: xdr.TransactionResultResult.txFailed(ran(r)), ext: xdr.TransactionResultExt.v0() }).toXDR("base64"),
    "base64",
  );
/** The same failure as the network files it when the call went inside a fee bump. */
const bumped = (code: number) => {
  const b = Buffer.alloc(80); // fee, txFeeBumpInnerFailed, inner hash, then the inner result
  b.writeBigInt64BE(7_000_000_000n, 0);
  b.writeInt32BE(-13, 8);
  [-1, 1, 0, 24, code, 0].forEach((n, i) => b.writeInt32BE(n, 52 + 4 * i));
  return xdr.TransactionResult.fromXDR(b);
};

const payer = Keypair.random();
const plain = () =>
  new TransactionBuilder(new Account(payer.publicKey(), "7"), { fee: "100", networkPassphrase: TESTNET.passphrase })
    .addOperation(Operation.invokeContractFunction({ contract: TESTNET.xlm, function: "decimals", args: [] }))
    .setTimeout(120)
    .build();
const sim = (stroops: bigint) =>
  ({ _parsed: true, id: "1", latestLedger: 1, events: [], minResourceFee: String(stroops), transactionData: new SorobanDataBuilder(), result: { auth: [], retval: xdr.ScVal.scvVoid() } }) as unknown as rpc.Api.SimulateTransactionSuccessResponse;
const offer = (stroops: bigint) => payWith(payer, plain(), sim(stroops), Number(feeFor(stroops).resource));

describe("the fee a call offers", () => {
  it("adds five percent to the simulated fee and reports the cost without it", () => {
    expect(feeFor(13n * XLM)).toEqual({ resource: (13n * XLM * (100n + FEE_MARGIN)) / 100n, cost: 13n * XLM + 100n });
  });
  it("offers at least 0.1 XLM on top: a cheap call can cost seven times as much one ledger later", () => {
    expect(feeFor(50_000n)).toEqual({ resource: 50_000n + FEE_FLOOR, cost: 50_100n });
    expect(feeFor(50_000n).resource).toBeGreaterThan(350_000n);
    expect(feeFor(2n * XLM).resource).toBe(2n * XLM + FEE_FLOOR);
    expect(feeFor(3n * XLM).resource).toBe(3n * XLM + (3n * XLM * FEE_MARGIN) / 100n);
    expect(feeFor(50_000n, 3n * FEE_MARGIN).resource).toBe(50_000n + 3n * FEE_FLOOR); // the second try
    expect(feeFor(50_000n, -20n).resource).toBeLessThan(50_000n); // and a test that underbids on purpose really does
  });
  it("just under 429.5 XLM: a normal transaction, offering all one can carry", () => {
    for (const asked of [427n * XLM, FEE_LIMIT - 100n]) {
      expect(feeFor(asked).cost).toBe(asked + 100n);
      const t = offer(asked);
      expect(t).toBeInstanceOf(Transaction);
      expect(BigInt(t.fee)).toBe(FEE_LIMIT);
      expect(hashesOf(t)).toHaveLength(1);
    }
  });
  it("one stroop over: the same call in a fee bump, both signed, the inner one offering nothing", () => {
    const asked = FEE_LIMIT - 99n;
    const t = offer(asked) as FeeBumpTransaction;
    expect(t).toBeInstanceOf(FeeBumpTransaction);
    const inner = t.innerTransaction;
    expect([BigInt(inner.fee), BigInt(t.fee)]).toEqual([0n, (asked * (100n + FEE_MARGIN) + 99n) / 100n + 200n]);
    for (const x of [t, inner]) expect(payer.verify(x.hash(), x.signatures[0].signature)).toBe(true);
    expect([inner.sequence, JSON.stringify(inner.operations)]).toEqual([plain().sequence, JSON.stringify(plain().operations)]);
    expect(new Set(hashesOf(t)).size).toBe(2);
  });
});

describe("a fee that ran short", () => {
  it("is told apart from every other failure", () => {
    expect(isFeeShort(result(xdr.InvokeHostFunctionResult.invokeHostFunctionInsufficientRefundableFee()))).toBe(true);
    expect(isFeeShort(result(xdr.InvokeHostFunctionResult.invokeHostFunctionTrapped()))).toBe(false);
    expect(isFeeShort(result(xdr.InvokeHostFunctionResult.invokeHostFunctionResourceLimitExceeded()))).toBe(false);
  });
  it("and inside a fee bump too", () => {
    expect(isFeeShort(bumped(-5))).toBe(true);
    expect(isFeeShort(bumped(-2))).toBe(false);
  });
});

describe("a contract made a moment ago", () => {
  const failing = (stage: string, raw: string, code?: number) => {
    const chain = new Chain(TESTNET);
    const tries = vi.fn(async () => {
      if (tries.mock.calls.length < 3) throw new JariError("fund: " + raw, { stage, raw, code } as never);
      return { hash: "h" };
    });
    (chain as any).submitOnce = tries;
    return { tries, sent: chain.submit(payer, Operation.invokeContractFunction({ contract: TESTNET.xlm, function: "decimals", args: [] })) };
  };
  it("is asked for again when the node didn't have it yet, and nothing else is", async () => {
    vi.useFakeTimers();
    try {
      const late = failing("simulation", "HostError: Error(Storage, MissingValue)");
      await vi.advanceTimersByTimeAsync(12_000);
      expect(await late.sent).toEqual({ hash: "h" });
      expect(late.tries).toHaveBeenCalledTimes(3);
      const refused = failing("simulation", "HostError: Error(Contract, #7)", 7);
      await expect(refused.sent).rejects.toThrow("#7");
      expect(refused.tries).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
