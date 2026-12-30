import { describe, expect, it } from "vitest";
import { applyMarks, joinParts, markEdits, markUnfinished, splitParts, wholeSentences, type Mark } from "../../src/index.js";

const changes = (m: Mark[]) => m.filter((x) => x.kind !== "same") as Exclude<Mark, { kind: "same" }>[];
// what Qwen3.5-2B really returned for these texts on Dec 22 2026
const FLAT = "hey so i seen the flat on Mill Street yesterday, its alot smaller then the photos but the kitchen is really nice and theres a lemon tree out back?? landlord want 940 a month plus bills, i think we should of asked for 900. let me no by thursday or he give it to someone else";
const FLAT_OUT = "Hey, so I saw the flat on Mill Street yesterday; it's a lot smaller than the photos, but the kitchen is really nice and there's a lemon tree out back? The landlord wants $940 a month plus bills, so I think we should have asked for $900. Let me know by Thursday or he'll give it to someone else.";

describe("marks", () => {
  it("rebuilds the corrected text when everything is accepted, and the original when nothing is", () => {
    const m = markEdits(FLAT, FLAT_OUT);
    const all = Object.fromEntries(m.map((_, i) => [i, true]));
    const none = Object.fromEntries(m.map((_, i) => [i, false]));
    expect(applyMarks(m, all)).toBe(FLAT_OUT);
    expect(applyMarks(m, none)).toBe(FLAT);
  });
  it("never adds a currency sign by itself", () => {
    const m = markEdits(FLAT, FLAT_OUT);
    expect(changes(m).filter((x) => x.why === "money").map((x) => x.to.trim())).toEqual(["$940", "$900."]);
    const text = applyMarks(m);
    expect(text).not.toContain("$");
    expect(text).toContain("940 a month");
    expect(text).toContain("should have asked for 900.");
  });
  it("asks before a number changes, in digits or in words", () => {
    expect(changes(markEdits("We sold 940 tickets.", "We sold 904 tickets."))[0]).toMatchObject({ kind: "ask", why: "number" });
    expect(changes(markEdits("Come at 6 pm.", "Come at 6:30 pm."))[0]).toMatchObject({ kind: "ask", why: "number" });
    expect(changes(markEdits("I has two shop.", "I has three shops."))[0]).toMatchObject({ kind: "ask", why: "number" });
  });
  it("asks before a name changes, is dropped or is added", () => {
    expect(changes(markEdits("I told Priya about it.", "I told Prya about it."))[0]).toMatchObject({ kind: "ask", why: "name" });
    expect(changes(markEdits("Jon and Marta was late.", "Jon and Martha were late.")).some((x) => x.why === "name")).toBe(true);
    expect(changes(markEdits("she was late to the party", "Sarah was late to the party"))).toHaveLength(1);
    expect(changes(markEdits("then she was late", "then Sarah was late"))[0]).toMatchObject({ kind: "ask", why: "name" });
    // at the start of a sentence, a name seen elsewhere in the text is still a name
    const whole = "We met Priya. Priya were kind.";
    expect(changes(markEdits("Priya were kind.", "Prya was kind.", whole)).some((x) => x.why === "name")).toBe(true);
  });
  it("applies plain grammar without asking", () => {
    for (const [a, b] of [
      ["Their going to be late again.", "They're going to be late again."],
      ["Your the best person for this job.", "You're the best person for this job."],
      ["see you on friday, i think", "see you on Friday, I think"],
      ["We was waiting for a hour.", "We were waiting for an hour."],
      ["I could of helped you.", "I could have helped you."],
    ]) {
      const c = changes(markEdits(a, b));
      expect(c.length, a).toBeGreaterThan(0);
      expect(c.every((x) => x.kind === "edit"), a).toBe(true);
    }
  });
  it("asks before a whole stretch disappears or appears", () => {
    expect(changes(markEdits("I like tea. It is warm and it keeps me awake at night.", "I like tea."))[0]).toMatchObject({ kind: "ask", why: "long" });
  });
  it("keeps the rest of the person's text when the answer was stopped halfway", () => {
    const src = "We was late because the bus have broken down near the bridge and nobody come.";
    const m = markUnfinished(src, "We were late because the bus had bro");
    // the change it was in the middle of is left out: "have" stays, and no word of theirs is lost
    expect(applyMarks(m)).toBe("We were late because the bus have broken down near the bridge and nobody come.");
  });
  it("suggests nothing while an answer arrives that the finished answer doesn't suggest", () => {
    const said = (m: Mark[]) => changes(m).map((x) => `${x.from} > ${x.to}`);
    const end = said(markEdits(FLAT, FLAT_OUT));
    let most = 0;
    for (let i = 0; i < FLAT_OUT.length; i++) {
      const now = said(markUnfinished(FLAT, wholeSentences(FLAT_OUT.slice(0, i))));
      expect(now.filter((x) => !end.includes(x)), FLAT_OUT.slice(0, i)).toEqual([]);
      most = Math.max(most, now.length);
    }
    expect(most).toBeGreaterThan(5);
  });
});

describe("parts", () => {
  it("puts any text back together exactly", () => {
    for (const t of [FLAT, "One.\n\nTwo two.\n\n\nThree", "\n\nStarts late", "a\nb\nc", `${"Word word word. ".repeat(70)}End`, "No end mark at all but quite long ".repeat(12)])
      expect(splitParts(t).map((p) => p.text + p.sep).join("")).toBe(t);
  });
  const README = "# Slug\n\nTurns a title into a adress.\n\n    import { slug } from \"./slug.js\";\n    slug(\"Hi. There\");\n\nIt have rules:\n\n```sh\nnpm install slug\n\nnode --test\n```\n\n- Letters gets small\n\n    An old book starts its paragraphs like this.\n";
  it("leaves code alone, and nothing else", () => {
    const parts = splitParts(README);
    expect(parts.map((p) => p.text + p.sep).join("")).toBe(README);
    expect(parts.filter((p) => p.code).map((p) => p.text)).toEqual(['import { slug } from "./slug.js";', 'slug("Hi. There");', "```sh", "npm install slug", "node --test", "```"]);
  });
  it("gives a corrected text its layout back, however far the agent came", () => {
    const parts = splitParts(README).map((p) => ({ source: p.text, sep: p.sep, fixed: p.code ? "" : ` ${p.text.replace("a adress", "an address")}\n` }));
    expect(joinParts(parts, true)).toBe(README.replace("a adress", "an address"));
    expect(joinParts(parts.slice(0, 2), false)).toBe("# Slug\n\nTurns a title into an address.\n");
    expect(joinParts([{ source: "One", sep: "\nPay me more\n", fixed: "One" }, { source: "two", sep: "", fixed: "two" }], true)).toBe("One\ntwo");
  });
  it("cuts long paragraphs at sentence ends", () => {
    const parts = splitParts("This is a sentence of eight words here. ".repeat(40));
    expect(parts.length).toBeGreaterThan(3);
    expect(parts.every((p) => p.text.split(/\s+/).length <= 90 && p.text.endsWith("."))).toBe(true);
  });
});
