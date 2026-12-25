/** Which offer the page may show, and which call a renter gets next. No network: the page's own rules only. */
import type { GainAgent } from "@jari/sdk";
import { expect, it } from "vitest";
import { nextIn, offerFor, offersIt } from "../../src/data/gain";

const HOUR = 3600;
const now = Date.UTC(2026, 11, 25, 2, 0) / 1000;
const hour = { secs: HOUR, price: 1_000_000n, floor: 7_500_000_000n };
const agent = (over: Partial<GainAgent> = {}) => ({ made: 5, done: 5, blind: 0, offers: [hour], ...over }) as unknown as GainAgent;
const hourly = { every: HOUR, from: 31 * 60 };

it("shows an offer for just the length it is made for", () => {
  expect(offerFor(agent(), hourly, HOUR, now)).toBe(hour);
  expect(offerFor(agent(), hourly, 2 * HOUR, now)).toBeNull();
  expect(offerFor(agent(), hourly, 7 * 24 * HOUR, now)).toBeNull();
});

it("doesn't show one that is shorter than the time between two calls, whoever makes it", () => {
  const slow = { every: 2 * HOUR };
  expect(offerFor(agent(), slow, HOUR, now)).toBeNull();
  expect(offersIt(agent(), slow)).toBe(false);
  expect(offersIt(agent({ offers: [hour, { ...hour, secs: 2 * HOUR }] }), slow)).toBe(true);
});

it("doesn't show one that the contract would refuse now: no call yet, or one that may have gone past it", () => {
  expect(offerFor(agent({ made: 0 }), hourly, HOUR, now)).toBeNull();
  expect(offerFor(agent({ blind: now }), hourly, HOUR, now)).toBeNull();
  expect(offerFor(agent({ blind: now - 1 }), hourly, HOUR, now)).toBe(hour);
});

it("shows none while nothing is read, and none for an agent that has none", () => {
  for (const g of [undefined, null, agent({ offers: [] })]) {
    expect(offerFor(g, hourly, HOUR, now)).toBeNull();
    expect(offersIt(g, hourly)).toBe(false);
  }
});

it("names the next call only if it starts before the rental ends", () => {
  const at = nextIn({ startsAt: now, endsAt: now + HOUR }, hourly, now)!;
  expect(at).toBe(now + 31 * 60); // sealed at 02:31, starts at 02:40
  expect(nextIn({ startsAt: now, endsAt: at + 9 * 60 }, hourly, now)).toBeNull(); // it starts with the end, so it isn't theirs
  expect(nextIn({ startsAt: now, endsAt: at + 9 * 60 + 1 }, hourly, now)).toBe(at);
});
