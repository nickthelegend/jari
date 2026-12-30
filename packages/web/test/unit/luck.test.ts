/** The picture beside "Good or lucky?": its bright columns are the number above it, to the last flipper. */
import { describe, expect, it } from "vitest";
import { columns } from "../../src/ui/Luck";

const spread = Array.from({ length: 1000 }, (_, i) => Math.round(1e9 * Math.sin(i * 12.9898) * Math.cos(i * 4.1414))).sort((a, b) => a - b);
const sum = (l: { count: number }[]) => l.reduce((n, c) => n + c.count, 0);

describe("the columns", () => {
  it("hold every flipper once, and the bright ones exactly those who did as well or better", () => {
    for (const made of [spread[0], spread[1], spread[333], spread[333] + 1, spread[999], 0, 3e9, -4e9])
      for (const about of [26, 44]) {
        const cols = columns({ made, flippers: spread }, about);
        expect(sum(cols)).toBe(1000);
        expect(sum(cols.filter((c) => c.good))).toBe(spread.filter((x) => x >= made).length);
        expect(cols.length).toBeLessThanOrEqual(about + 2);
      }
  });
  it("stand on the values they hold, with the agent's own on an edge", () => {
    const made = spread[700];
    const cols = columns({ made, flippers: spread }, 26);
    expect(cols.find((c) => c.good)!.from).toBe(made);
    expect(cols[0].from).toBeLessThanOrEqual(spread[0]);
    expect(cols.at(-1)!.to).toBeGreaterThanOrEqual(spread[999]);
  });
  it("don't fall over when every flipper made the same", () => {
    const cols = columns({ made: -5, flippers: Array(1000).fill(-3) }, 26);
    expect(sum(cols.filter((c) => c.good))).toBe(1000);
  });
});
