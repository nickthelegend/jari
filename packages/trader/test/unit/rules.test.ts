import { describe, expect, it } from "vitest";
import { RECORD, startOf, type Coin } from "@jari/sdk";
import { AGENTS, GRACE, dueAt, floorOf, followTrend, furthest, snapBack, stretch, type History } from "../../src/index.js";

const line = (prices: number[]) => prices.map((price, i) => ({ at: i * 3600, price }));
const flat = line([100, 100.1, 100, 100.1, 100, 100.1, 100, 100.1, 100, 100.1, 100, 100.1, 100]);
const all = (over: Partial<Record<Coin, number[]>>): History =>
  Object.fromEntries(RECORD.coins.map((c) => [c, over[c] ? line(over[c]) : flat])) as History;

describe("the two rules", () => {
  const rising = [100, 100, 101, 100, 101, 100, 101, 102, 103, 104, 105, 106, 107];
  const falling = [100, 100, 99, 100, 99, 100, 99, 98, 97, 96, 95, 94, 93];
  it("the trend agent goes with the largest move, the snap-back agent against it", () => {
    expect(followTrend(all({ ETH: rising }))).toMatchObject({ coin: "ETH", up: true });
    expect(followTrend(all({ SOL: falling }))).toMatchObject({ coin: "SOL", up: false });
    expect(snapBack(all({ ETH: rising }))).toMatchObject({ coin: "ETH", up: false });
    expect(snapBack(all({ SOL: falling }))).toMatchObject({ coin: "SOL", up: true });
  });
  it("a move is judged by what the coin usually does, so a wild coin doesn't always win", () => {
    const wild = [100, 110, 100, 110, 100, 110, 100, 110, 100, 110, 100, 110, 104];
    const calm = [100, 100.1, 100, 100.1, 100, 100.1, 100, 100.5, 101, 101.5, 102, 102.5, 103];
    const f = furthest(all({ XLM: wild, BTC: calm }), 6);
    expect(f.coin).toBe("BTC");
    expect(Math.abs(stretch(line(wild), 6).move)).toBeGreaterThan(Math.abs(f.move));
  });
  it("the reason names the coin, the way it went and how far", () => {
    expect(followTrend(all({ ETH: rising })).why).toBe("ETH rose 5.94% in six hours, the largest move of the four for its size. I follow it.");
    for (const i of [followTrend(all({ SOL: falling })), snapBack(all({ SOL: falling }))]) expect(i.why.length).toBeLessThanOrEqual(200);
  });
  it("too few prices is an error, not a guess", () => {
    expect(() => stretch(flat.slice(0, 7), 6)).toThrow(/too few/);
  });
  it("prices that never move give a call all the same", () => {
    const still = Array(13).fill(100);
    expect(followTrend(all({ BTC: still, ETH: still, SOL: still, XLM: still }))).toMatchObject({ coin: "BTC", up: true });
  });
});

describe("the schedule", () => {
  const day = Date.UTC(2026, 11, 23) / 1000;
  it("trend calls every even hour, snap-back at half past every hour", () => {
    const [trend, snap] = AGENTS;
    expect(dueAt(trend, day + 60)).toEqual({ last: day + 60, next: day + 7_260 });
    expect(dueAt(trend, day + 59).last).toBe(day - 7_140);
    expect(dueAt(snap, day + 3600)).toEqual({ last: day + 1_860, next: day + 5_460 });
  });
  it("every agent fits the contract's rules, also when a call is sealed late", () => {
    for (const a of AGENTS) {
      expect(a.hold % RECORD.tick).toBe(0);
      expect(a.hold).toBeGreaterThanOrEqual(RECORD.minHold);
      expect(a.hold).toBeLessThanOrEqual(RECORD.maxHold);
      expect(a.sizePct).toBeGreaterThanOrEqual(1);
      expect(a.sizePct * RECORD.maxOpen).toBeLessThanOrEqual(100);
      // sealed up to 15 minutes late, a call still ends before the one after it, and there are never more than three
      for (let late = 0; late <= 900; late += 60) {
        const end = startOf(day + a.offset + late) + a.hold;
        expect(end).toBeLessThanOrEqual(startOf(day + a.offset + a.every) + a.hold);
        expect(end - (day + a.offset)).toBeLessThan(2 * a.every);
      }
    }
  });
  /** The sizes of an agent's calls that start in a rental, on an account that has lost a fifth, with nothing sealed from `down` on for an hour. */
  const sizes = (a: (typeof AGENTS)[number], from: number, hours: number, down: number) => {
    let sum = 0n;
    for (let { last: due } = dueAt(a, from - 1200); due < from + hours * 3600; due += a.every) {
      const at = due >= down && due < down + 3600 ? down + 3600 : due;
      const start = startOf(at);
      if (at - due <= GRACE && start >= from && start < from + hours * 3600) sum += (RECORD.account * 8n * BigInt(a.sizePct)) / 1000n;
    }
    return sum;
  };
  it("a normal week reaches the floor, whenever it begins, after a loss of a fifth and an hour of outage", () => {
    for (const a of AGENTS) {
      const floor = floorOf(a, 168);
      for (let from = day; from < day + a.every; from += 60) expect(sizes(a, from, 168, day + 3 * 86_400 + a.offset - 1800)).toBeGreaterThanOrEqual(floor);
      // and one that makes two thirds of its calls doesn't
      expect((sizes(a, day, 168, 0) * 10n * 2n) / (8n * 3n)).toBeLessThan(floor);
    }
    expect(AGENTS.map((a) => floorOf(a, 168) / 10_000_000n)).toEqual([63_000n, 126_000n, 63_000n, 126_000n]);
  });
  it("one call reaches the floor of the shortest rental, and a shorter one can't be offered", () => {
    for (const a of AGENTS) {
      expect((RECORD.account * 8n * BigInt(a.sizePct)) / 1000n).toBeGreaterThanOrEqual(floorOf(a, a.every / 3600));
      expect(() => floorOf(a, a.every / 3600 - 0.1)).toThrow(/could pay and see no call/);
      // however much is in each call
      expect(() => floorOf({ ...a, sizePct: 100 }, a.every / 3600 - 0.1)).toThrow(/could pay and see no call/);
    }
  });
});
