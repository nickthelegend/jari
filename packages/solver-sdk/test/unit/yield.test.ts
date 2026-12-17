/** Blend v2 rate curve used to rank yield pools (values as TestnetV2's USDC reserve reports them). */
import { describe, expect, it } from "vitest";
import { blendBorrowApr } from "../../src/yield.js";

const cfg = { r_base: 5000, r_one: 300000, r_two: 1000000, r_three: 10000000, util: 7000000 };

describe("blendBorrowApr", () => {
  it("is r_base at zero utilisation", () => {
    expect(blendBorrowApr(0, cfg, 1)).toBeCloseTo(0.0005, 10);
  });
  it("reaches r_base + r_one at the target utilisation", () => {
    expect(blendBorrowApr(0.7, cfg, 1)).toBeCloseTo(0.0305, 10);
  });
  it("adds r_two between the target and 95%", () => {
    expect(blendBorrowApr(0.95, cfg, 1)).toBeCloseTo(0.1305, 10);
    expect(blendBorrowApr(0.825, cfg, 1)).toBeCloseTo(0.0805, 10);
  });
  it("adds r_three above 95%", () => {
    expect(blendBorrowApr(1, cfg, 1)).toBeCloseTo(1.1305, 10);
  });
  it("ir_mod scales the first two slopes, not r_three", () => {
    expect(blendBorrowApr(0.7, cfg, 2)).toBeCloseTo(0.0305 * 2, 10);
    expect(blendBorrowApr(1, cfg, 2)).toBeCloseTo(1 + 0.1305 * 2, 10);
  });
  it("is monotonic in utilisation", () => {
    let last = -1;
    for (let u = 0; u <= 1.0001; u += 0.01) {
      const r = blendBorrowApr(Math.min(u, 1), cfg, 2.46);
      expect(r).toBeGreaterThanOrEqual(last);
      last = r;
    }
  });
});
