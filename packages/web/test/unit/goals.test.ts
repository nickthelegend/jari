import { expect, it } from "vitest";
import type { AgentRow } from "../../src/data/nodes";
import { agentsFor, goalAgents } from "../../src/data/search";

const row = (id: string, name: string, job: string) => ({
  owner: { name: "", address: "" },
  card: { id, name, job, state: "online", model: { name: "" }, placeholder: "", hires: id === "foreman" ? {} : undefined },
}) as AgentRow;
const foreman = row("foreman", "Foreman", "Hires other agents for your goal");
const reviewer = row("reviewer", "Code reviewer", "Finds real bugs in code");
const rows = [foreman, reviewer];

it("offers Foreman for an unmatched goal without changing header search", () => {
  const q = "translate a menu into French";
  expect(goalAgents(q, rows)).toEqual([foreman]);
  expect(agentsFor(q, rows)).toEqual([]);
});
it("returns available specialists best first", () => {
  expect(goalAgents("check my code for bugs", rows)[0]).toBe(reviewer);
  expect(goalAgents("translate a menu", [reviewer])).toEqual([]);
});

import { answerState } from "../../src/data/team";

it("reserves Done for a complete team answer", () => {
  expect(answerState("limit")).toBe("limit");
  expect(answerState("finished")).toBe("done");
  for (const e of ["killed", "unpaid", "stopped", "refused", "error"] as const) expect(answerState(e)).toBe("failed");
});
