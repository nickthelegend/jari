import { describe, expect, it } from "vitest";
import { RATING_BYTES, mayRate, parseRating, ratingRoom, ratingValue } from "../../src/rating.js";

describe("ratings", () => {
  it("fit in one data entry and come back as they were written", () => {
    for (const [stars, words] of [[5, "Found the real bug"], [1, ""], [3, "좋아요, très bien"], [4, "x".repeat(RATING_BYTES)]] as const) {
      const v = ratingValue(stars, words);
      expect(v.length).toBeLessThanOrEqual(64);
      expect(parseRating(v)).toEqual({ stars, words });
    }
  });
  it("refuse what doesn't fit, counted in bytes and not in letters", () => {
    expect(() => ratingValue(4, "x".repeat(RATING_BYTES + 1))).toThrow("1 bytes too long");
    expect(ratingRoom("좋".repeat(21))).toBe(-1);
    for (const stars of [0, 6, 2.5, Number.NaN]) expect(() => ratingValue(stars, "")).toThrow("one to five");
  });
  it("take nothing from an entry that isn't one, and clean what somebody wrote by hand", () => {
    for (const b of ["", "6 great", "5great", "great", "55"]) expect(parseRating(Buffer.from(b))).toBeNull();
    expect(parseRating(Buffer.from([0x35, 0x20, 0xff]))).toBeNull();
    expect(parseRating(Buffer.from("5 a\n\u202eb\u0000 c"))).toEqual({ stars: 5, words: "a b c" });
  });
  it("need a paid period, and never come from the owner", () => {
    const s = { subscriber: "GA", provider: "GB", claimed: { 0: "ab" } };
    expect([mayRate(s), mayRate({ ...s, claimed: {} }), mayRate({ ...s, provider: "GA" })]).toEqual([true, false, false]);
  });
});
