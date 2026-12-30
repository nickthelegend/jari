import { describe, expect, it } from "vitest";
import { agentWords, find, stem } from "../../src/find.js";
import type { AgentCard } from "../../src/seat.js";

const card = (id: string, name: string, job: string, placeholder: string, more: Partial<AgentCard> = {}) => ({ card: { id, name, job, placeholder, model: { id: "m", name: "Claude Haiku 5.5", runs: "api" }, edits: false, ...more } as AgentCard, owner: "GB3T3ZH6GXEEN6CLTXQOQDLA6D7DYSDIS3E5O6X2H3J3KDUAFGWGC5NN", ownerName: "Jari" });
// the agents of this repository, as their files describe them
const ALL = [
  card("proofreader", "Proofreader", "Fixes your English", "Paste your text", { edits: true }),
  card("reviewer", "Code reviewer", "Finds real bugs in code", "Paste code or a GitHub link"),
  card("watcher", "Page watcher", "Says what changed on a page", "Paste a link"),
  card("trend", "Trend", "Follows the biggest move.", "", { trades: { every: 7200, from: 60, hold: 7200, record: null } }),
  card("snapback", "Snapback", "Bets that a big move reverses.", "", { trades: { every: 3600, from: 60, hold: 3600, record: null } }),
];
const ids = (q: string) => find(q, ALL, agentWords).map((h) => h.item.card.id);

describe("finding an agent by a few words", () => {
  it.each([
    ["check my code", "reviewer"],
    ["is there a bug in this function?", "reviewer"],
    ["review my pull request", "reviewer"],
    ["fix the README's English", "proofreader"],
    ["typos in an email", "proofreader"],
    ["tell me when this website changes", "watcher"],
    ["what will bitcoin do", "trend"],
    ["snapback", "snapback"],
    ["snapb", "snapback"],
  ])("%s", (q, first) => expect(ids(q)[0]).toBe(first));
  it("gives every trading agent for a trading question, and none that answers", () => {
    expect(ids("a trading call")).toEqual(["trend", "snapback"]);
  });
  it("finds an owner by the start of their address", () => {
    expect(ids("GB3T3ZH6")).toHaveLength(ALL.length);
  });
  it("says which words led there, and leaves out the ones that say nothing", () => {
    expect(find("please check my code", ALL, agentWords)[0].on).toEqual(["code"]);
  });
  it("finds nobody rather than anybody", () => {
    for (const q of ["book me a flight to Lisbon", "please help me", "?!"]) expect(ids(q === "?!" ? "the" : q)).toEqual([]);
  });
  it("gives everybody, in their order, when nothing was asked", () => {
    expect(ids("")).toEqual(ALL.map((a) => a.card.id));
  });
});

describe("the stem of a word", () => {
  it.each([["tests", "testing"], ["changes", "changed"], ["running", "runs"], ["review", "reviewer"], ["repositories", "repository"], ["trading", "trades"]])("%s and %s are one", (a, b) => expect(stem(a)).toBe(stem(b)));
  it("keeps short words whole", () => expect(["go", "ios", "css"].map(stem)).toEqual(["go", "ios", "css"]));
});
