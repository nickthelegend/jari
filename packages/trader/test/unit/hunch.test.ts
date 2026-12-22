import { expect, it } from "vitest";
import { askFor, hunch, toIdea } from "../../src/hunch.js";
import type { History, Prices } from "../../src/prices.js";
import { AGENTS } from "../../src/rules.js";

it("only a coin, a direction and a reason make a call", () => {
  expect(toIdea({ coin: "SOL", direction: "down", why: " It fell\n in each of the last five hours. " })).toEqual({ coin: "SOL", up: false, why: "It fell in each of the last five hours." });
  for (const x of [null, "SOL", {}, { coin: "DOGE", direction: "up", why: "x" }, { coin: "SOL", direction: "flat", why: "x" }, { coin: "SOL", direction: "up" }, { coin: "SOL", direction: "up", why: " " }]) expect(() => toIdea(x)).toThrow("isn't a call");
  expect(toIdea({ coin: "SOL", direction: "up", why: "word ".repeat(100) }).why.length).toBeLessThanOrEqual(180);
});
it("gives Claude every price with its time, and nothing else", () => {
  const h = Object.fromEntries(["BTC", "ETH", "SOL", "XLM"].map((c, i) => [c, [{ at: 1_797_955_200, price: 0.123456789 * 10 ** i }]])) as History;
  const text = askFor(h, h);
  expect(text).toContain("BTC, US dollars, UTC\nby the hour: 16:00 0.1234568\nby five minutes: 16:00 0.1234568");
  expect(text.split("\n\n")).toHaveLength(4);
});
it("is off, and without a key it says so before it does anything", async () => {
  expect(AGENTS.filter((a) => a.off).map((a) => a.name)).toEqual(["hunch"]);
  const key = process.env.ANTHROPIC_API_KEY;
  delete process.env.ANTHROPIC_API_KEY;
  try {
    await expect(hunch(null as unknown as Prices)).rejects.toThrow(/^setup required: it needs ANTHROPIC_API_KEY/);
  } finally {
    if (key !== undefined) process.env.ANTHROPIC_API_KEY = key;
  }
});
