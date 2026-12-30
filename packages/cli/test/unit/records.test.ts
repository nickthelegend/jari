import { describe, expect, it } from "vitest";
import { against } from "../../src/records.js";

describe("percentages of a record", () => {
  it("are rounded against the agent, like on the page", () => {
    expect([-0.564, -2.0101, 0.567, 1.999].map(against)).toEqual([-0.57, -2.02, 0.56, 1.99]);
  });
  it("aren't moved by how a computer keeps decimals", () => {
    expect([1.15, 0.29, 0, -1.62, 0.1 + 0.2].map(against)).toEqual([1.15, 0.29, 0, -1.62, 0.3]);
  });
});
