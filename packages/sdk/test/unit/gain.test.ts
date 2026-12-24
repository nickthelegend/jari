/** What a page and the trading program conclude from the ledger about a rent. The contract's own tests are in packages/contracts/gain. */
import { describe, expect, it } from "vitest";
import { GAIN, RECORD, inRental, standing, type GainAgent, type GainCall, type GainRental } from "../../src/index.js";

const T = 1_798_000_200;
const U = 10_000_000n;
const agent = (p: Partial<GainAgent> = {}): GainAgent => ({ bonded: false, offers: [], next: 9, made: 4, done: 4, blind: T - 90_000, ...p });
/** Hourly calls of 1,000 with these results, from `first` on. The sums go on from call to call, as in the contract. */
function calls(results: number[], first = 0, firstStart = T - 3000): GainCall[] {
  let [gain, sizes] = [7n * U, 5_000n * U];
  return results.map((x, i) => {
    [gain, sizes] = [gain + BigInt(x) * U, sizes + 1_000n * U];
    const startsAt = firstStart + i * 3600;
    return { place: first + i, index: 5 + first + i, seal: "", size: 1_000n * U, startsAt, endsAt: startsAt + 3300, openBy: startsAt + 3300 + RECORD.openFor, blind: T - 90_000, gain, sizes };
  });
}
/** Two hours, from T on: the calls at places 1 and 2 start in it. */
const rental = (p: Partial<GainRental> = {}): GainRental => ({ who: "", k: 0, owner: "", n: 0, offer: { secs: 7200, price: U, floor: 500n * U }, startsAt: T, endsAt: T + 7200, from: 1, earned: null, ...p });
const LATE = T + 7200 + GAIN.proof;

describe("which calls a renter sees", () => {
  it("those that start from the second they pay until the last second before the end, and no call that runs already", () => {
    const at = (startsAt: number) => inRental(rental(), { startsAt });
    expect([at(T - 1), at(T), at(T + 7199), at(T + 7200)]).toEqual([false, true, true, false]);
  });
});

describe("where a rent stands", () => {
  it("counts the calls that start inside, and only those", () => {
    expect(standing(rental(), agent(), calls([900, 5, -3, 800]), T + 20_000)).toEqual({ is: "earned", gain: 2n * U, size: 2_000n * U, next: 3 });
    expect(standing(rental(), agent(), calls([900, 5, -5, 800]), T + 20_000)).toMatchObject({ is: "back", gain: 0n });
    expect(standing(rental({ from: 0 }), agent(), calls([2, 5, -5, 800]), T + 20_000)).toMatchObject({ is: "earned", next: 3 });
  });
  it("a call that starts in the second the rental ends isn't in it", () => {
    const c = calls([0, 5, -3, 800], 0, T - 3600);
    expect(c[3].startsAt).toBe(T + 7200);
    expect(standing(rental(), agent(), c, T + 20_000)).toMatchObject({ is: "earned", next: 3 });
    expect(standing(rental({ endsAt: T + 7201 }), agent(), c, T + 20_000)).toMatchObject({ gain: 802n * U, next: 4 });
  });
  it("runs until it is over and all of its calls have a result", () => {
    expect(standing(rental(), agent(), calls([0, 5, 3, 800]), T + 7199).is).toBe("running");
    const waits = agent({ done: 2 });
    const c = calls([0, 5, 0, 0]);
    expect(standing(rental(), waits, c, c[2].openBy)).toMatchObject({ is: "running", gain: 5n * U });
    // not shown in three hours: its whole size is lost, whether or not somebody has posted it
    expect(standing(rental(), waits, c, c[2].openBy + 1)).toMatchObject({ is: "back", gain: -995n * U, size: 2_000n * U });
  });
  it("a call from before the rental that has no result yet holds it up, as in the contract", () => {
    const [none, c] = [agent({ made: 1, done: 0 }), calls([0])];
    const r = rental({ from: 1 });
    expect(standing(r, none, c, c[0].openBy)).toEqual({ is: "running", gain: 0n, size: 0n, next: 1 });
    expect(standing(r, none, c, c[0].openBy + 1).is).toBe("back");
    expect(standing(r, { ...none, done: 1 }, c, T + 7200).is).toBe("back");
    // one that started after the rental doesn't
    expect(standing(rental({ from: 0, endsAt: T }), agent({ made: 2, done: 1 }), calls([5, 0]), T).is).not.toBe("running");
  });
  it("goes back under the floor, and with no call at all", () => {
    expect(standing(rental({ offer: { secs: 7200, price: U, floor: 2_000n * U + 1n } }), agent(), calls([0, 5, 3, 0]), T + 20_000).is).toBe("back");
    expect(standing(rental({ from: 4 }), agent(), [], T + 7200)).toEqual({ is: "back", gain: 0n, size: 0n, next: 4 });
  });
  it("made money: the owner has a day for the call that proves there was none past the contract", () => {
    const none = agent({ made: 3, done: 3 });
    const c = calls([0, 5, 3]);
    expect(standing(rental(), none, c, LATE - 1)).toMatchObject({ is: "unproven", next: 3 });
    expect(standing(rental(), none, c, LATE).is).toBe("back");
    expect(standing(rental(), { ...none, blind: T }, c, T + 20_000).is).toBe("back");
    const [a, b, d] = calls([0, 5, 3]);
    const after = (startsAt: number, blind: number): GainCall => ({ ...d, place: 3, startsAt, blind });
    expect(standing(rental(), agent(), [a, b, d, after(LATE, T - 1)], LATE).is).toBe("earned");
    expect(standing(rental(), agent(), [a, b, d, after(LATE + 1, T - 1)], LATE + 9).is).toBe("back");
    expect(standing(rental(), agent(), [a, b, d, after(T + 9000, T)], LATE).is).toBe("back");
  });
});
