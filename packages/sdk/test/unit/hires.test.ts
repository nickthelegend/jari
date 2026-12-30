/** The tree of who hired whom, as it comes from a stranger's server. No network. */
import { describe, expect, it } from "vitest";
import { publicTree, readTree, type HireTree } from "../../src/index.js";

const G = `G${"A".repeat(55)}`;
const C = `C${"B".repeat(55)}`;
const tree = (): HireTree => ({
  id: "ab".repeat(16), agent: "foreman", owner: G, pay: { channel: "12" }, budget: C, limit_usdc: "0.2", paid_usdc: "0.018", state: "finished", began: "2026-12-30T12:00:00.000Z", ended: "2026-12-30T12:01:00.000Z",
  hires: [{ name: "letter to my landlord", agent: "reviewer", agent_name: "Code reviewer", owner: G, state: "done", limit_usdc: "0.1", paid_usdc: "0.018", back_usdc: "0.082", reads: ["x"], error: "Mr. Kim's letter is too long", channel: "13", limit_tx: "1".repeat(64), settle_tx: "2".repeat(64) }],
});

describe("a tree of hires", () => {
  it("is read back as it was written", () => expect(readTree(JSON.parse(JSON.stringify(tree())))).toEqual(tree()));
  it("says nothing of what it was about, for everybody", () => {
    const s = JSON.stringify(publicTree(tree()));
    expect(s).not.toMatch(/landlord|Kim|reads/);
    expect(s).toContain('"channel":"13"');
  });
  it("is nothing when its shape is wrong, and loses what isn't what it should be", () => {
    for (const bad of [null, 1, {}, { ...tree(), owner: "me" }, { ...tree(), limit_usdc: "-1" }, { ...tree(), began: "today" }, { ...tree(), pay: { channel: "x" } }, { ...tree(), hires: Array(6).fill(tree().hires[0]) }, { ...tree(), hires: [{ ...tree().hires[0], state: "great" }] }])
      expect(readTree(bad)).toBeNull();
    const [h] = readTree({ ...tree(), more: "<b>", hires: [{ ...tree().hires[0], limit_tx: "javascript:alert(1)", channel: "13/../x", paid_usdc: "all", extra: 1 }] })!.hires;
    expect(h).toEqual({ name: "letter to my landlord", agent: "reviewer", agent_name: "Code reviewer", owner: G, state: "done", limit_usdc: "0.1", back_usdc: "0.082", reads: ["x"], error: "Mr. Kim's letter is too long", settle_tx: "2".repeat(64) });
  });
});
