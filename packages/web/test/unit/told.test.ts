import { describe, expect, it } from "vitest";
import { toldLuck } from "../../src/routes/Told";

describe("a record that somebody types", () => {
  it("says how many coins do as well, and that few calls say nothing, however good they look", () => {
    expect(toldLuck(8, 10)).toEqual({ coins: "55", share: 55, means: "Too few calls to tell." });
    expect(toldLuck(20, 20)).toEqual({ coins: "Fewer than 1", share: 0, means: "Too few calls to tell." });
  });
  it("says so when luck is enough, and stays careful when it isn't", () => {
    expect(toldLuck(58, 100)).toEqual({ coins: "67", share: 67, means: "That can be luck." });
    expect(toldLuck(70, 100)!.means).toBe("Luck is a poor explanation, if it's true.");
    expect(toldLuck(40, 100)).toEqual({ coins: "982", share: 982, means: "" });
  });
  it("gives no number for two that can't be a record", () => {
    expect([toldLuck(11, 10), toldLuck(0, 0), toldLuck(1, 10_001)]).toEqual([null, null, null]);
  });
});
