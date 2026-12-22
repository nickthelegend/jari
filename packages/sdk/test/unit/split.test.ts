import { describe, expect, it } from "vitest";
import { answersEach, partOf, seatHolds, type Split, type Sub } from "../../src/index.js";

const WEEK = 604_800;
const T0 = 1_800_000_000;
const split = (over: Partial<Split> = {}): Split => ({ id: 1n, plan: 2n, periods: 4, seats: 3, until: T0, part: 0n, members: [], state: "running", sub: 9n, share: null, votesNeeded: 2, ...over });
const sub = (over: Partial<Sub> = {}) => ({ id: 9n, start: BigInt(T0), periodSecs: BigInt(WEEK), periods: 4, pricePerPeriod: 20_000_000n, ...over }) as Sub;

describe("what a seat still holds", () => {
  it("counts the running period apart, because a cancel doesn't pay it back", () => {
    expect(seatHolds(split(), sub(), T0)).toEqual({ running: true, endsAt: T0 + 4 * WEEK, secsLeftNow: WEEK, periodsLeft: 3, ifCancelled: 20_000_000n });
    expect(seatHolds(split(), sub(), T0 + WEEK + 60)).toMatchObject({ secsLeftNow: WEEK - 60, periodsLeft: 2, ifCancelled: 13_333_333n });
  });
  it("in its last period a cancel brings nothing back", () => {
    expect(seatHolds(split(), sub(), T0 + 4 * WEEK - 1)).toMatchObject({ running: true, secsLeftNow: 1, periodsLeft: 0, ifCancelled: 0n });
  });
  it("after that the seat is empty, though the contract would still sell it", () => {
    expect(seatHolds(split(), sub(), T0 + 4 * WEEK)).toEqual({ running: false, endsAt: T0 + 4 * WEEK, secsLeftNow: 0, periodsLeft: 0, ifCancelled: 0n });
  });
  it("a clock that is a little behind doesn't make a new one look over", () => {
    expect(seatHolds(split(), sub(), T0 - 20)).toMatchObject({ running: true, periodsLeft: 3 });
  });
  it("nothing to say about a split that doesn't run, or about another subscription", () => {
    for (const state of ["waiting", "late", "cancelled"] as const) expect(seatHolds(split({ state }), sub(), T0)).toBeNull();
    expect(seatHolds(split(), sub({ id: 8n }), T0)).toBeNull();
  });
});

describe("parts", () => {
  it("are equal, and together never less than the price", () => {
    expect(partOf(20_000_000n, 4, 3)).toBe(26_666_667n);
    for (let price = 1n; price < 200n; price++) for (const seats of [2, 3, 4]) expect(partOf(price, 3, seats) * BigInt(seats)).toBeGreaterThanOrEqual(price * 3n);
  });
  it("answers are shared without a remainder", () => {
    expect(answersEach(500, 3)).toBe(166);
  });
});
