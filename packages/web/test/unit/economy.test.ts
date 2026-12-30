/** What the new pages say about money and records, checked against the recorded runs they come from. */
import { describe, expect, it } from "vitest";
import { toUnits } from "@jari/sdk";
import { lines, recordedWork } from "../../src/data/work";
import { MOST, TEAM_LIMITS, shareOf } from "../../src/data/team";
import { foremanTree } from "../../src/data/foreman";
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
it("the Foreman's tree is hidden until a run of it is recorded", () => expect(Boolean(foremanTree)).toBe(runs.some((r) => r.data.kind === "jari-foreman")));
it("every transaction that the search knows is a whole one", () => {
  for (const p of PROOF) expect(p.hash).toMatch(/^[0-9a-f]{64}$/);
});
