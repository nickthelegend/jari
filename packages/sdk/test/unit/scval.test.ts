import { describe, expect, it } from "vitest";
import { scValToNative, xdr } from "@stellar/stellar-sdk";
import { capsScVal, fromUnits, legScVal, milestoneScVal, sv, toUnits } from "../../src/index.js";

const keys = (v: xdr.ScVal) => ((v as any).map as any[]).map((e) => Buffer.from(e.key.sym.bytes ?? e.key.sym).toString());

describe("ScVal encoders", () => {
  it("structs are maps with sorted symbol keys", () => {
    const leg = legScVal({ amountIn: 5n, pairs: ["CDA3ZNR4KV2PDF7L7H2XBEOSFGUXUAAAJ2IKLNUSSOGOF33Z4YWMJPXI"] });
    expect(keys(leg)).toEqual(["amount_in", "pairs"]);
    const ms = milestoneScVal({ amount: 1n, kind: 1, checkHash: "00".repeat(32), verifiers: [], threshold: 0, fee: 0n });
    expect(keys(ms)).toEqual(["amount", "check_hash", "fee", "kind", "threshold", "verifiers"]);
    const caps = capsScVal({ perDay: 3n, perProviderDay: 2n, perKind: { swap: 1n, buy: 4n, job: 2n } });
    expect(keys(caps)).toEqual(["per_day", "per_kind", "per_provider_day"]);
    expect(Object.keys(scValToNative(caps).per_kind)).toEqual(["buy", "job", "swap"]);
  });
  it("encodes the exact Soroban types", () => {
    expect(((sv.i128(-7n)) as any).type).toBe("scvI128");
    expect(((sv.u64(7)) as any).type).toBe("scvU64");
    expect(((sv.u32(7)) as any).type).toBe("scvU32");
    expect(((sv.option(null, sv.u64)) as any).type).toBe("scvVoid");
    expect(((sv.option(3n, sv.u64)) as any).type).toBe("scvU64");
    expect(scValToNative(sv.i128("170141183460469231731687303715884105727"))).toBe(170141183460469231731687303715884105727n);
  });
  it("refuses wrong sizes and ranges", () => {
    expect(() => sv.bytes32("00")).toThrow(/32 bytes/);
    expect(() => sv.u32(-1)).toThrow(/u32/);
    expect(() => sv.u32(1.5)).toThrow(/u32/);
  });
  it("converts 7-decimal amounts both ways", () => {
    expect(toUnits("5")).toBe(50_000_000n);
    expect(toUnits("45.2364113")).toBe(452_364_113n);
    expect(fromUnits(3_857_834_575n)).toBe("385.7834575");
    expect(fromUnits(10_000_000n)).toBe("1");
    expect(() => toUnits("1.12345678")).toThrow(/decimals/);
    expect(() => toUnits("-1")).toThrow();
  });
});
