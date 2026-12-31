/** The screen of `jari talk`, and the file it reads. No network and no terminal: lines go in, and what would stand on the screen is looked at. */
import { appendFileSync, existsSync, mkdtempSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Buyer, NOT_TAKEN } from "../../src/buyer.js";
import { Purse } from "../../src/hirer.js";
import { TalkLog, reader, type Said } from "../../src/talk-log.js";
import { COLOURS, PLAIN, Talk, cut, draw, plain, width, wrap, type Screen } from "../../src/talk-view.js";

const temp = () => mkdtempSync(join(tmpdir(), "jari-talk-"));
const said = (...all: Said[]) => {
  const t = new Talk();
  all.forEach((e, i) => t.add({ at: 1_798_704_000_000 + i, who: "Claude Code", ...e }));
  return t;
};
const screen = (talk: Talk, more: Partial<Screen> = {}): Screen => ({ cols: 100, rows: 30, talk, budget: "1", purse: "0", input: "", to: { name: "Code reviewer", hint: "Finds real bugs in code" }, busy: "", up: 0, now: 0, ...more });
const text = (talk: Talk, more?: Partial<Screen>) => draw(screen(talk, more), PLAIN).lines.join("\n");
const TX = "ab12".padEnd(60, "0") + "cd34";
const ask: Said = { kind: "ask", id: "1", to: "Code reviewer", text: "Is this right?", price: "0.001", by: "ten words" };

describe("the file of what is said", () => {
  it("is for the owner's account only, and a reader gets every line once, also when half of one is there", () => {
    const log = new TalkLog(temp());
    const news = reader(log.file);
    expect(news()).toEqual([]);
    log.add("You", ask);
    expect(statSync(log.file).mode & 0o77).toBe(0);
    expect(news()).toMatchObject([{ who: "You", kind: "ask", text: "Is this right?" }]);
    expect(news()).toEqual([]);
    const next = JSON.stringify({ at: 1, who: "You", kind: "did", id: "1", note: "read “a.ts”" });
    const bytes = Buffer.from(`${next}\n`);
    // cut in the middle of a character
    const half = bytes.indexOf(Buffer.from("“")) + 1;
    appendFileSync(log.file, bytes.subarray(0, half));
    expect(news()).toEqual([]);
    appendFileSync(log.file, bytes.subarray(half));
    expect(news()).toMatchObject([{ note: "read “a.ts”" }]);
    appendFileSync(log.file, 'not json\n{"at":1}\n');
    expect(news()).toEqual([]);
  });
  it("starts again when it got long, and the reader follows", () => {
    const log = new TalkLog(temp());
    writeFileSync(log.file, `${"x".repeat(2_000_001)}\n`);
    const news = reader(log.file);
    news();
    log.add("You", ask);
    expect(statSync(log.file).size).toBeLessThan(400);
    expect(news()).toHaveLength(1);
  });
  it("never ends an answer that is paid for, when it can't be written", () => {
    const dir = temp();
    writeFileSync(join(dir, "file"), "");
    expect(() => new TalkLog(join(dir, "file")).add("You", ask)).not.toThrow();
  });
  it("tells an error once, however many places hear of it", () => {
    const log = new TalkLog(temp());
    const e = new Error("no");
    log.fail("You", e);
    log.fail("Claude Code", e);
    log.fail("You", new Error("no"));
    expect(reader(log.file)()).toHaveLength(2);
  });
  it("isn't kept by an agent that hires for strangers", () => {
    const h = new Purse({} as ConstructorParameters<typeof Purse>[0], "foreman", temp()) as unknown as { b: Buyer };
    h.b.log.add("Your AI", ask);
    expect(existsSync(h.b.log.file)).toBe(false);
  });
  it("is kept beside the budget that it belongs to", () => {
    const dir = temp();
    const b = new Buyer({} as ConstructorParameters<typeof Buyer>[0], dir);
    expect(b.log.file).toBe(join(dir, "talk.jsonl"));
    expect(b.ready).toBe(false);
  });
});

describe("what a stranger's agent writes", () => {
  it("can't move the cursor, touch the clipboard, hide a line or turn one around", () => {
    expect(plain("a\x1b[2Jb\x1b]52;c;ZXZpbA==\x07c\x9b31md\u202egnp.exe\u202c\x08\x00")).toBe("abcdgnp.exe");
    const nasty = said(ask, { kind: "words", id: "1", add: "fine\x1b[2J\x1b[H\r\x1b]8;;http://bad\x07click", words: 1, paid: "0" });
    const { lines } = draw(screen(nasty), COLOURS);
    expect(lines.join("")).not.toMatch(/\x1b\[2J|\x1b\[H|http:\/\/bad|\r/);
    expect(plain("a\r\nb\rc\td")).toBe("a\nb\nc  d");
  });
});

describe("the screen", () => {
  const whole: Said[] = [
    { kind: "limit", to: "Code reviewer", usdc: "0.1", tx: TX },
    ask,
    { kind: "did", id: "1", note: "ran node --test" },
    { kind: "words", id: "1", add: "No. The tip ", words: 3, paid: "0" },
    { kind: "words", id: "1", add: "is counted twice.", words: 6, paid: "0" },
  ];
  it("shows who asks whom, the words as they come, and what they cost", () => {
    const live = text(said(...whole));
    for (const s of ["Claude Code", "to Code reviewer", "Is this right?", "ran node --test", "No. The tip is counted twice.", "6 words, 0.00 USDC", "Code reviewer may be paid up to 0.10 USDC  ab12…cd34"]) expect(live).toContain(s);
    expect(live).not.toContain("paid │");
    const over = said(...whole, { kind: "end", id: "1", state: "finished", words: 6, paid: "0.001", signed: true }, { kind: "back", to: "Code reviewer", paid: "0.001", back: "0.099", tx: TX });
    expect(text(over)).toContain("6 words, 0.001 USDC paid");
    expect(text(over)).toContain("receipt signed by both");
    expect(text(over)).toContain("Code reviewer got 0.001 USDC, and 0.099 came back");
    expect(over.paid).toBe(10_000n);
  });
  it("says so when the program that asked is gone", () => {
    const late = { now: 1_798_704_000_000 + 700_000 };
    expect(text(said(...whole), late)).toContain("The program that asked ended before the rest came.");
    expect(text(said(...whole), { now: 1_798_704_060_000 })).not.toContain("ended before");
  });
  it("takes a corrected text in place of the first one, and leaves out an answer without its question", () => {
    const t = said(ask, { kind: "words", id: "1", add: "Me and him", words: 3, paid: "0" }, { kind: "words", id: "1", all: "He and I", words: 3, paid: "0" }, { kind: "words", id: "gone", add: "lost", words: 1, paid: "0" });
    expect(text(t)).toContain("He and I");
    expect(text(t)).not.toMatch(/Me and him|lost/);
    expect(t.items).toHaveLength(1);
  });
  it("shows a call bought over x402 step by step", () => {
    const steps: Said[] = [
      { kind: "x402", id: "2", to: "Hunch", step: "asks", text: "Your next sealed call, please." },
      { kind: "x402", id: "2", to: "Hunch", step: "wants", text: "Call 97 costs 0.05 USDC.", usdc: "0.05" },
      { kind: "x402", id: "2", to: "Hunch", step: "pays", text: "0.05 USDC, signed for this call only." },
    ];
    const waits = text(said(...steps), { now: 1_798_704_001_000 });
    expect(waits).toContain("the payment is on its way");
    expect(waits).not.toContain("200 OK");
    const no = text(said(...steps, { kind: "x402", id: "2", to: "Hunch", step: "no", text: "It went off." }), { now: 1_798_704_001_000 });
    expect(no).toContain("It went off.");
    expect(no).not.toContain("on its way");
    const t = said(...steps, { kind: "x402", id: "2", to: "Hunch", step: "gives", text: "SOL up", usdc: "0.05", tx: TX });
    const s = text(t);
    const at = ["to Hunch", "402 Payment Required", "signed for this call only", "200 OK", "SOL up", "it is what was sealed on Stellar, 0.05 USDC paid", "ab12…cd34"].map((x) => s.indexOf(x));
    expect(at).toEqual([...at].sort((a, b) => a - b));
    expect(at[0]).toBeGreaterThan(0);
    expect(t.paid).toBe(500_000n);
  });
  it("says what went wrong, and when nothing was said yet", () => {
    expect(text(said(ask, { kind: "end", id: "1", state: "failed", words: 0, paid: "0", error: "The agent's computer can't be reached." }))).toContain("The agent's computer can't be reached.");
    expect(text(said({ kind: "note", text: "There is no budget yet.", bad: true }))).toContain("There is no budget yet.");
    expect(text(said())).toContain("Nobody has said anything yet.");
  });
  it("never goes past the edge or the last row, in any size, with wide letters and long words", () => {
    const t = said({ ...ask, text: `漢字かな交じり文 👩‍👩‍👧 ${"x".repeat(300)}\n    indented code` } as Said, { kind: "words", id: "1", add: "é 한국어 ✓ ".repeat(80), words: 80, paid: "0.008" }, ...whole.slice(0, 1), { kind: "note", text: `your wallet ${"G".padEnd(56, "A")} is ready`, tx: TX });
    for (const cols of [40, 63, 64, 80, 110, 200])
      for (const rows of [10, 24, 60]) {
        const d = draw(screen(t, { cols, rows, input: "字".repeat(200) }), PLAIN);
        expect(d.lines).toHaveLength(rows);
        for (const l of d.lines) expect(width(l), `${cols}: ${l}`).toBeLessThanOrEqual(cols);
        expect(d.cursor[1]).toBeLessThanOrEqual(cols);
      }
    expect(text(t)).toContain("your wallet GAAA…AAAA is ready");
  });
  it("goes up to what was said before, and no further", () => {
    const t = said(...Array.from({ length: 40 }, (_, i): Said => ({ kind: "note", text: `line ${i}.` })));
    expect(text(t)).toContain("line 39.");
    const top = draw(screen(t, { up: 9999 }), PLAIN);
    expect(top.lines.join("\n")).toContain("line 0.");
    expect(top.up).toBeLessThan(80);
  });
});

describe("text in columns", () => {
  it("counts wide letters as two, and cuts and wraps by columns", () => {
    expect([width("abc"), width("漢字"), width("👩‍👩‍👧"), width("é"), width("✓…")]).toEqual([3, 4, 2, 1, 2]);
    expect(cut("漢字漢字", 5)).toBe("漢字…");
    expect(wrap("one two three", 7)).toEqual(["one two", "three"]);
    expect(wrap("  if (x)\n    y();", 20)).toEqual(["  if (x)", "    y();"]);
    expect(wrap("abcdefghij", 4)).toEqual(["abcd", "efgh", "ij"]);
    expect(wrap("", 10)).toEqual([""]);
  });
});

describe("two programs with one key", () => {
  it("sends again what Stellar never took, and nothing else", () => {
    for (const m of ["hire: send refused (sendTransaction TRY_AGAIN_LATER: [null,null])", "txBadSeq", "tx_bad_seq"]) expect(NOT_TAKEN.test(m)).toBe(true);
    for (const m of ["the transaction timed out", "OverLimit", "DUPLICATE"]) expect(NOT_TAKEN.test(m)).toBe(false);
  });
});
