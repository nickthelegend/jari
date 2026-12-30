/** What the new pages say about money and records, checked against the recorded runs they come from. */
import { describe, expect, it } from "vitest";
import { toUnits } from "@jari/sdk";
import { lines, recordedWork } from "../../src/data/work";
import { MOST, TEAM_LIMITS, shareOf } from "../../src/data/team";
import { checked } from "../../src/data/foreman";
import type { Hire } from "../../src/data/books";
import type { AgentRow } from "../../src/data/nodes";
import { PROOF, runs } from "../../src/data/recorded";

describe("the run on the front page", () => {
  it("costs what its receipt says, and every payment has its transaction", () => {
    const paid = lines.filter((l) => l.usdc);
    expect(paid.length).toBe(recordedWork!.work.parts.length);
    expect(paid.reduce((n, l) => n + toUnits(l.usdc!), 0n)).toBe(toUnits(recordedWork!.work.paid_usdc));
    for (const l of paid) expect(l.tx).toMatch(/^[0-9a-f]{64}$/);
  });
  it("names only what the recording has", () => {
    const all = JSON.stringify(runs.find((r) => r.data.kind === "jari-work")!.data);
    for (const p of recordedWork!.work.parts) expect(all).toContain(p.agent_name);
    expect(lines[0].text).toBe(recordedWork!.prompt);
  });
  it("says how the program's tests went, not that all is well", () => expect(lines.some((l) => /3 tests, 2 fail/.test(l.text))).toBe(true));
});
describe("a team", () => {
  it("never sets more aside than the limit", () => {
    for (const l of TEAM_LIMITS) for (let n = 1; n <= MOST; n++) expect(toUnits(shareOf(l, n)) * BigInt(n)).toBeLessThanOrEqual(toUnits(l));
  });
});
describe("who the Foreman hired", () => {
  const foreman = { owner: { address: "GF" }, card: { id: "foreman", name: "Foreman" } } as unknown as AgentRow;
  const limit = (id: string, payer: string, owner: string, paid: bigint): Hire => ({ id, kind: "limit", agent: "A", owner, payer, paid, back: 0n, at: Number(id), open: false });
  const all = [limit("7", "CBUDGET", "GA", 100n), limit("8", "CBUDGET", "GB", 200n), limit("9", "GSOMEBODY", "GA", 900n)];
  const list = (hires: unknown[], more = {}) => [{ id: "j", agent: "foreman", owner: "GF", budget: "CBUDGET", state: "finished", pay: { channel: "1" }, hires, ...more }];
  it("is drawn with what the contract says was paid, not with what the owner says", () => {
    const [t] = checked(list([{ channel: "7", owner: "GA", paid_usdc: "999" }, { channel: "8", owner: "GB" }]), all, foreman);
    expect(t.hired.map((h) => h.paid)).toEqual([100n, 200n]);
    expect(t.first).toBeNull();
  });
  it("leaves out what the contract doesn't know, another payer's, another owner's and a second mention", () => {
    const bad = [{ channel: "12", owner: "GA" }, { channel: "9", owner: "GA" }, { channel: "8", owner: "GA" }, { owner: "GA" }];
    expect(checked(list(bad), all, foreman)).toEqual([]);
    expect(checked(list([{ channel: "7", owner: "GA" }, { channel: "7", owner: "GA" }]), all, foreman)[0].hired).toHaveLength(1);
  });
  it("of a recording needs the person's own payment on Stellar, and takes the agent's name from there", () => {
    const paid = [...all, { ...limit("1", "CPERSON", "GF", 500n), agent: "Foreman" }];
    expect(checked(list([{ channel: "7", owner: "GA" }]), all)).toEqual([]);
    expect(checked(list([{ channel: "7", owner: "GA" }]), paid)[0]).toMatchObject({ name: "Foreman", owner: "GF", first: { paid: 500n } });
  });
  it("is nothing for another agent's tree, or an answer that isn't a list", () => {
    expect(checked(list([{ channel: "7", owner: "GA" }], { owner: "GX" }), all, foreman)).toEqual([]);
    for (const x of [null, {}, 3, [null, 1]]) expect(checked(x, all, foreman)).toEqual([]);
  });
});
it("every transaction that the search knows is a whole one", () => {
  for (const p of PROOF) expect(p.hash).toMatch(/^[0-9a-f]{64}$/);
});
