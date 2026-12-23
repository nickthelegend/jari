/** Curves side by side, on our three agents' real records as they come with the page. */
import { readFileSync } from "node:fs";
import { RECORD, toCalls, type SavedEvent } from "@jari/sdk";
import { expect, it } from "vitest";
import { moved, together } from "../../src/ui/Curve";

const calls = (name: string) => toCalls((JSON.parse(readFileSync(new URL(`../../public/records/${name}.json`, import.meta.url), "utf8")) as { events: SavedEvent[] }).events, 0).reverse();
const lists = ["trend", "snapback", "hunch"].map(calls);

it("have one scale that holds the lowest and the highest of them all, and zero", () => {
  const { lo, hi } = together(lists);
  const pct = lists.flatMap(moved).map((c) => (Number(c.account! - RECORD.account) / Number(RECORD.account)) * 100);
  expect(pct.length).toBeGreaterThan(20);
  expect(lo).toBeCloseTo(Math.min(...pct), 9);
  expect(hi).toBeCloseTo(Math.max(0, ...pct), 9);
  // the scale of one alone is smaller, which is what made a small loss look like a large one
  expect(together([lists[0]]).lo).toBeGreaterThan(lo);
});
it("share a width only if they have about as many calls", () => {
  const [a, b] = lists.map((l) => moved(l).length);
  expect(together([lists[1], lists[1]]).calls).toBe(b);
  expect(together([lists[0], lists[1]]).calls).toBe(b <= 1.25 * a ? b : 0);
  expect(together([undefined, []])).toEqual({ calls: 0, lo: -0.01, hi: 0 });
});
