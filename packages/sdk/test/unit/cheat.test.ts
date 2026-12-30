import { describe, expect, it } from "vitest";
import { ERRORS, LIES, NotRefused } from "../../src/index.js";

describe("the six lies", () => {
  it("each one names an error that its contract really has, or a missing signature", () => {
    expect(LIES).toHaveLength(6);
    for (const l of LIES) if (l.error) expect(Object.values(ERRORS[l.contract]), l.id).toContain(l.error);
    expect(LIES.filter((l) => !l.error).map((l) => l.id)).toEqual(["empty"]);
    expect(new Set(LIES.map((l) => l.id)).size).toBe(6);
  });
  it("a lie that worked is never shown as a refusal", () => {
    const e = new NotRefused("self", "ab", true, "The contract let it through");
    expect(e).toBeInstanceOf(Error);
    expect(e.worked).toBe(true);
  });
});
