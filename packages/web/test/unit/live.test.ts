/** What a renter's card shows of a call, above all in the minute between its end and its last price. No network. */
import type { PriceMark } from "@jari/sdk";
import { expect, it } from "vitest";
import { standing } from "../../src/data/live";

/** A call of Trend's on SOL, Dec 25 2026, 04:10 to 06:10 UTC, with Reflector's prices as the page showed them: 61.772 five minutes before its end, 61.749 at the end. */
const [startsAt, endsAt] = [Date.UTC(2026, 11, 25, 4, 10) / 1000, Date.UTC(2026, 11, 25, 6, 10) / 1000];
const call = { size: "10000000000", up: true, endsAt };
const at = (secs: number, usd: number): PriceMark => ({ at: secs, price: BigInt(Math.round(usd * 1000)) * 10n ** 11n });
const before = [at(startsAt, 61.467), at(endsAt - 300, 61.772)];
const whole = [...before, at(endsAt, 61.749)];

it("shows the newest price while the call runs", () => {
  const s = standing(call, before, endsAt - 1);
  expect(s.price).toBe(before[1].price);
  expect(s.pct).toBeCloseTo(0.396, 3);
});

it("shows neither a price nor a result between the end and the last price", () => {
  for (const now of [endsAt, endsAt + 1, endsAt + 60, endsAt + 3 * 3600]) expect(standing(call, before, now)).toEqual({ price: null, pct: null });
});

it("shows the end's own price and its result as soon as it is there, as the contract worked it out", () => {
  const s = standing(call, whole, endsAt + 60);
  expect(s.price).toBe(whole[2].price);
  expect(s.pct).toBeCloseTo(0.359, 3); // on the page and on Stellar: +0.35%
});

it("shows nothing before the first price", () => {
  expect(standing(call, [], startsAt)).toEqual({ price: null, pct: null });
});
