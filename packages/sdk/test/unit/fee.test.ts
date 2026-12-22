import { describe, expect, it } from "vitest";
import { xdr } from "@stellar/stellar-sdk";
import { FEE_LIMIT, FEE_MARGIN, PumasiError, feeFor, isFeeShort } from "../../src/index.js";

const XLM = 10_000_000n;
const result = (r: xdr.InvokeHostFunctionResult) =>
  xdr.TransactionResult.fromXDR(
    new xdr.TransactionResult({
      feeCharged: 100n,
      result: xdr.TransactionResultResult.txFailed([xdr.OperationResult.opInner(xdr.OperationResultTr.invokeHostFunction(r))]),
      ext: xdr.TransactionResultExt.v0(),
    }).toXDR("base64"),
    "base64",
  );

describe("the fee a call offers", () => {
  it("adds a flat margin to the simulated fee and reports the cost without it", () => {
    expect(feeFor(13n * XLM, "spend")).toEqual({ resource: 13n * XLM + FEE_MARGIN, cost: 13n * XLM + 100n });
  });
  it("never offers more than one transaction can carry", () => {
    const f = feeFor(427n * XLM, "spend");
    expect(f.resource + 100n).toBe(FEE_LIMIT);
    expect(f.cost).toBe(427n * XLM + 100n);
  });
  it("refuses in plain words when the cost itself is over the limit", () => {
    let e: unknown;
    try {
      feeFor(431n * XLM, "open_job");
    } catch (x) {
      e = x;
    }
    expect(e).toBeInstanceOf(PumasiError);
    expect((e as PumasiError).detail.stage).toBe("fee");
    expect((e as PumasiError).message).toBe("open_job: the network asks 431 XLM to store this right now and a transaction can carry 429 at most. Nothing was sent. Try again later.");
  });
});

describe("a fee that ran short", () => {
  it("is told apart from every other failure", () => {
    expect(isFeeShort(result(xdr.InvokeHostFunctionResult.invokeHostFunctionInsufficientRefundableFee()))).toBe(true);
    expect(isFeeShort(result(xdr.InvokeHostFunctionResult.invokeHostFunctionTrapped()))).toBe(false);
    expect(isFeeShort(result(xdr.InvokeHostFunctionResult.invokeHostFunctionResourceLimitExceeded()))).toBe(false);
  });
});
