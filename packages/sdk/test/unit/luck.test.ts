/** "Good or lucky?": the count on cases whose answer is known, and that an agent which only tosses a coin isn't called good more often than it should be. */
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { LUCK, RECORD, coinsWith, luckOf, luckSeed, outcome, type AgentRecord, type Call } from "../../src/index.js";

const ref = { contract: "CCY7QAYA344JTTIEVR7OYVMDHHWIQR7BQFVQL2LWLQZ4I7ANNPNQKECY", owner: "GB3T3ZH6GXEEN6CLTXQOQDLA6D7DYSDIS3E5O6X2H3J3KDUAFGWGC5NN" };
const HOUR = 3600;
const SIZE = 10_000_000_000n; // 1,000 of the 10,000
const FROM = 10n ** 18n;
interface Made {
  /** What the price did, in percent. */
  move: number;
  up: boolean;
  size?: bigint;
  at?: number;
  hold?: number;
  missed?: true;
  noPrice?: true;
}
/** A record as the contract would hold it after these calls, one after the other unless `at` says otherwise. */
function made(list: Made[], n = 0): [AgentRecord, Call[]] {
  let account: bigint = RECORD.account;
  const calls = list.map(({ move, up, size = SIZE, at, hold = HOUR, missed, noPrice }, index) => {
    const startsAt = at ?? index * HOUR;
    const to = FROM + (FROM * BigInt(Math.round(move * 1e8))) / 10n ** 10n;
    const result = noPrice ? 0n : missed ? -size : outcome(size, up, FROM, to);
    account += result;
    return { index, size, startsAt, endsAt: startsAt + hold, state: missed ? "missed" : noPrice ? "no price" : "opened", result, account, ...(missed || noPrice ? {} : { flipped: outcome(size, !up, FROM, to) }) } as Call;
  });
  return [{ ...ref, n, finished: list.filter((c) => !c.noPrice).length, result: account - RECORD.account } as AgentRecord, calls];
}
const luck = (list: Made[], n = 0) => luckOf(...made(list, n))!;
const many = <T>(n: number, f: (i: number) => T) => Array.from({ length: n }, (_, i) => f(i));
/** Small, and the same in every run: mulberry32. */
function dice(a: number) {
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const usual = (next: () => number) => 0.6 * Math.sqrt(-2 * Math.log(1 - next())) * Math.cos(2 * Math.PI * next());

describe("good or lucky", () => {
  it("nobody matches an agent that was always right, and everybody one that was always wrong", () => {
    const right = many(40, (i) => ({ move: 1 + (i % 7) / 10, up: true }));
    expect(luck(right)).toMatchObject({ calls: 40, tosses: 40, asGood: 0 });
    expect(luck(right.map((c) => ({ ...c, up: false }))).asGood).toBe(1000);
  });
  it("among equal calls it is the binomial distribution: right 20 times in 30 is matched by about 49 of 1,000", () => {
    const { asGood, flippers } = luck(many(30, (i) => ({ move: 1, up: i % 3 !== 0 })));
    // P(at least 20 of 30) = 0.0494; one standard deviation is 7 flippers
    expect(Math.abs(asGood! - 49)).toBeLessThanOrEqual(14);
    expect(Math.abs(flippers.reduce((a, b) => a + b, 0) / 1000 / -(30 * Number(SIZE / RECORD.cost)) - 1)).toBeLessThan(0.7); // on average they lose what the calls cost
  });
  it("anybody gets the same number from the seed alone, with other code", () => {
    const next = dice(7);
    const [record, calls] = made(many(57, (i) => ({ move: usual(next), up: next() < 0.5, size: SIZE + BigInt(i) * 10_000_001n })), 3);
    expect(luckSeed(record)).toBe(`jari-luck-1/${ref.contract}/${ref.owner}/3`);
    const sums = many(1000, (f) =>
      calls.reduce((sum, c) => {
        const byte = createHash("sha256").update(`jari-luck-1/${ref.contract}/${ref.owner}/3/${c.index}/${Math.floor(f / 256)}`).digest()[Math.floor((f % 256) / 8)];
        return sum + (Math.floor(byte / 2 ** (f % 8)) % 2 ? c.result! : c.flipped!);
      }, 0n),
    );
    const got = luckOf(record, calls)!;
    expect(got.flippers).toEqual(sums.map(Number).sort((a, b) => a - b));
    expect(got.asGood).toBe(sums.filter((x) => x >= record.result).length);
    expect(got.asGood).toBe(223);
    // the order they come in doesn't matter, and another agent has other flippers
    expect(luckOf(record, [...calls].reverse())).toEqual(got);
    expect(luckOf({ ...record, n: 4 }, calls)!.flippers).not.toEqual(got.flippers);
  });
  it("says nothing before 30 tosses", () => {
    const list = many(30, () => ({ move: 1, up: true }));
    expect(luck(list.slice(1))).toMatchObject({ calls: 29, tosses: 29, asGood: null });
    expect(luck(list).asGood).toBe(0);
    expect(luck([]).asGood).toBeNull();
  });
  it("three calls side by side are one toss, and a few shared minutes don't make two calls one", () => {
    const three = many(90, (i) => ({ move: 1, up: true, at: Math.floor(i / 3) * HOUR + (i % 3) * 600 }));
    expect(luck(three)).toMatchObject({ calls: 90, tosses: 30 });
    expect(luck(three.slice(0, 87)).asGood).toBeNull();
    expect(luck(many(30, (i) => ({ move: 1, up: true, at: i * (HOUR - 600) }))).tosses).toBe(30);
  });
  it("a missed call costs the agent its whole size, and a flipper what a call costs", () => {
    const { flippers, made: total, asGood } = luck([...many(30, () => ({ move: 0, up: true })), { move: 0, up: true, missed: true }]);
    const fee = Number(SIZE / RECORD.cost);
    expect(total).toBe(-30 * fee - Number(SIZE));
    expect([flippers[0], flippers[999]]).toEqual([-31 * fee, -31 * fee]);
    expect(asGood).toBe(1000);
  });
  it("a call without a price counts for nobody", () => {
    const list = many(31, (i) => ({ move: (i % 5) - 2, up: true }));
    const [with1, without] = [luck([...list, { move: 9, up: true, noPrice: true }]), luck(list)];
    expect(with1).toEqual(without);
  });
  it("gives no number for a list that isn't the whole record", () => {
    const [record, calls] = made(many(40, (i) => ({ move: i % 2 ? 1 : 2, up: true })));
    expect(luckOf(record, calls.slice(1))).toBeNull();
    expect(luckOf(record, calls.map((c) => (c.index === 5 ? { ...c, result: c.result! + 1n } : c)))).toBeNull();
  });
});

describe("agents that only toss a coin", () => {
  /** Of 1,000 such agents, how many have at most so many flippers as good as them? A fair count gives the same number back. */
  const below = (play: (next: () => number) => Made[], ...marks: number[]) => {
    const got = many(1000, (n) => luck(play(dice(n + 1)), n).asGood!);
    return marks.map((m) => got.filter((x) => x <= m).length);
  };
  const near = (got: number[], ...[rare, some, half]: number[]) => {
    expect(got[0]).toBeLessThanOrEqual(rare);
    expect(got[1]).toBeLessThanOrEqual(some);
    if (half) expect(Math.abs(got[2] - 500)).toBeLessThanOrEqual(half);
  };
  it("one call after the other: 10 in 1,000 of them look good, and half are in the better half", () => {
    near(below((next) => many(40, () => ({ move: usual(next), up: next() < 0.5 })), 10, 50, 500), 20, 65, 50);
  });
  it("each call three times over doesn't make them look better", () => {
    near(below((next) => many(40, () => ({ move: usual(next), up: next() < 0.5 })).flatMap((c, i) => many(3, () => ({ ...c, at: i * HOUR }))), 10, 50, 500), 20, 65, 50);
  });
  it("nor does betting twice as much after every loss, up to all there is", () => {
    const doubling = (next: () => number) => {
      let size = 1;
      return many(40, () => {
        const c = { move: usual(next), up: next() < 0.5, size: SIZE * BigInt(size) };
        size = c.up === c.move > 0 ? 1 : Math.min(8, size * 2);
        return c;
      });
    };
    near(below(doubling, 10, 50, 500), 20, 65, 80);
  });
});

describe("a record that somebody types", () => {
  it("counts the coins that get as many right, like a table of chances", () => {
    // 45 + 10 + 1 of 1,024 rows of ten tosses have eight, nine or ten right
    expect(coinsWith(8, 10)).toBeCloseTo((56 / 1024) * 1000, 9);
    expect(coinsWith(10, 10)).toBeCloseTo(1000 / 1024, 9);
    expect(coinsWith(0, 10)).toBeCloseTo(1000, 9);
    expect(coinsWith(1, 1)).toBeCloseTo(500, 9);
  });
  it("long records too, where a single chance is too small to write down", () => {
    expect(coinsWith(5_000, 10_000)!).toBeCloseTo(504, 0);
    expect(coinsWith(5_100, 10_000)!).toBeCloseTo(23.3, 0);
    expect(coinsWith(10_000, 10_000)).toBe(0);
  });
  it("agrees with coins that are really tossed", () => {
    const next = dice(7);
    const right = many(20_000, () => many(40, () => next() < 0.5).filter(Boolean).length);
    expect(Math.abs(right.filter((x) => x >= 25).length / 20 - coinsWith(25, 40)!)).toBeLessThan(8);
  });
  it("two numbers that are no record give none", () => {
    for (const [right, of] of [[11, 10], [-1, 10], [0, 0], [1.5, 3], [Number.NaN, 10], [1, 10_001]]) expect(coinsWith(right, of)).toBeNull();
  });
});
