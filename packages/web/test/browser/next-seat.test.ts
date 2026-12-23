/** When a full agent has a seat again. Subscriptions as the chain gives them; no network, no Chrome. */
import type { Sub } from "@jari/sdk";
import { describe, expect, it } from "vitest";
import { whenIn } from "../../src/data/format";
import type { AgentRow } from "../../src/data/nodes";
import { nextSeat, type Seat } from "../../src/data/seat";

const NOW = Math.floor(new Date(2026, 11, 23, 12, 0, 0).getTime() / 1000);
const [HOUR, WEEK] = [3600, 7 * 86400];
const agent = { owner: { address: "OWNER" }, card: { plans: [{ id: "29" }, { id: "30" }], seats: { total: 3, taken: 3 } } } as unknown as AgentRow;

let id = 0n;
/** One that began `ago` seconds before now. */
const sub = (every: number, ago: number, x: Partial<Sub> = {}) => ({ id: ++id, plan: every === HOUR ? 30n : 29n, provider: "OWNER", periods: 1, start: BigInt(NOW - ago), periodSecs: BigInt(every), status: "Active", ...x }) as Sub;
const next = (...all: Sub[]) => nextSeat({ all } as Seat, agent, NOW);

describe("the next free seat", () => {
  it("full by the hour: the first one to end", () => {
    expect(next(sub(HOUR, 600), sub(HOUR, 3000), sub(HOUR, 60))).toBe(NOW + 600);
    expect(whenIn(NOW + 600, NOW)).toBe("at 12:10");
  });
  it("full by the week: days away, and the words name the day", () => {
    const at = next(sub(WEEK, 2 * 86400), sub(WEEK, 86400), sub(WEEK, 60, { periods: 2 }));
    expect(at).toBe(NOW + 5 * 86400);
    expect(whenIn(at!, NOW)).toBe("on 28 Dec, 12:00");
  });
  it("one hour among weeks ends first", () => expect(next(sub(WEEK, 60), sub(HOUR, 1800), sub(WEEK, 60))).toBe(NOW + 1800));
  it("a cancelled one keeps only what had begun", () => {
    // three weeks were bought; the contract cut them to the first when it was cancelled
    expect(next(sub(WEEK, 6 * 86400, { periods: 1, status: "Cancelled" }), sub(WEEK, 60), sub(WEEK, 60))).toBe(NOW + 86400);
  });
  it("one bought when it was already full has no seat, so its end frees none", () => expect(next(sub(WEEK, 90), sub(WEEK, 80), sub(WEEK, 70), sub(HOUR, 60))).toBe(NOW + WEEK - 90));
  it("a seat is free: nothing to wait for", () => {
    expect(next(sub(HOUR, 600), sub(HOUR, 60))).toBeNull();
    expect(next(sub(HOUR, 600), sub(HOUR, 60), sub(HOUR, 3600))).toBeNull(); // the third ended this second
    expect(next()).toBeNull();
  });
  it("other owners' and other agents' subscriptions don't count", () => expect(next(sub(HOUR, 600, { provider: "OTHER" }), sub(HOUR, 600, { plan: 32n }), sub(HOUR, 60), sub(HOUR, 60))).toBeNull());
});

it("a minute is never named too early", () => expect(whenIn(NOW + 601, NOW)).toBe("at 12:11"));
