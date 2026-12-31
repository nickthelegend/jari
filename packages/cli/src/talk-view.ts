/**
 * How `jari talk` looks: your AI on the left, the other agent on the right, and between them what was asked, what it cost and
 * where it is on Stellar. Only functions from what was said to lines of text, so that a test can look at the screen.
 */
import { stripVTControlCharacters } from "node:util";
import { TESTNET, fromUnits, toUnits } from "@jari/sdk";
import type { Line } from "./talk-log.js";

/**
 * A stranger wrote it. Control characters could move the cursor, write to the clipboard or hide a line, and marks for the
 * direction of writing could turn one around, so only text and line breaks are left.
 */
export const plain = (s: string) =>
  stripVTControlCharacters(String(s))
    .replace(/\r\n?/g, "\n")
    .replace(/\t/g, "  ")
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "");
const flat = (s: string) => plain(s).replace(/\s+/g, " ").trim();
/** An address in the middle of a sentence is only in the way: its ends are enough to know it again. */
const brief = (s: string) => flat(s).replace(/\b([GC][A-Z2-7]{3})[A-Z2-7]{48}([A-Z2-7]{4})\b/g, "$1…$2");

const seg = new Intl.Segmenter("en", { granularity: "grapheme" });
const wide = /^(\p{Extended_Pictographic}|\p{Regional_Indicator}|[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]|[\u{20000}-\u{3fffd}])/u;
const narrow = /^[\u00a9\u00ae\u2010-\u27bf](?!\ufe0f)/u;
/** How many columns it takes. */
export function width(s: string): number {
  if (/^[\x20-\x7e]*$/.test(s)) return s.length;
  let n = 0;
  for (const { segment: g } of seg.segment(s)) n += /^\p{Mark}+$|^[\u200b-\u200d\ufeff]$/u.test(g) ? 0 : wide.test(g) && !narrow.test(g) ? 2 : 1;
  return n;
}
/** As much of it as fits into `w` columns. */
export function cut(s: string, w: number): string {
  if (width(s) <= w) return s;
  let out = "";
  let n = 0;
  for (const { segment: g } of seg.segment(s)) {
    const x = width(g);
    if (n + x > w - 1) break;
    out += g;
    n += x;
  }
  return w > 0 ? `${out}…` : "";
}
const pad = (s: string, w: number) => s + " ".repeat(Math.max(0, w - width(s)));
/** Lines of at most `w` columns. The spaces at the start of a line stay, for code. */
export function wrap(text: string, w: number): string[] {
  const out: string[] = [];
  for (const para of plain(text).split("\n")) {
    let line = /^ */.exec(para)![0].slice(0, Math.floor(w / 2));
    let some = false;
    for (let word of para.trim().split(/ +/)) {
      if (some && width(line) + 1 + width(word) > w) {
        out.push(line);
        [line, some] = ["", false];
      }
      while (width(line) + (some ? 1 : 0) + width(word) > w) {
        // one word that is longer than the line, like an address
        let part = "";
        for (const { segment: g } of seg.segment(word)) {
          if (width(line) + width(part) + width(g) > w) break;
          part += g;
        }
        if (!part) break;
        out.push(line + part);
        word = word.slice(part.length);
        line = "";
      }
      line += (some ? " " : "") + word;
      some = true;
    }
    out.push(line.trimEnd());
  }
  return out;
}

// ---------------------------------------------------------------- what was said, put together
export interface Item {
  kind: "ask" | "x402" | "limit" | "back" | "job" | "note";
  at: number;
  who: string;
  to: string;
  id?: string;
  text: string;
  /** What the other one wrote so far. */
  answer: string;
  did: string[];
  state: "writing" | "finished" | "stopped" | "failed";
  words: number;
  paid: string;
  steps: Extract<Line, { kind: "x402" }>[];
  line: Line;
  /** When something was last heard of it. */
  last: number;
}
export class Talk {
  readonly items: Item[] = [];
  private readonly open = new Map<string, Item>();
  /** In contract units, over everything on the screen. */
  get paid(): bigint {
    return this.items.reduce((sum, i) => sum + toUnits(i.paid), 0n);
  }
  add(l: Line) {
    const known = "id" in l ? this.open.get(l.id) : undefined;
    if (known) known.last = l.at;
    if (known && l.kind === "words") {
      known.answer = l.all ?? known.answer + (l.add ?? "");
      [known.words, known.paid] = [l.words, l.paid];
    } else if (known && l.kind === "did") known.did.push(l.note);
    else if (known && l.kind === "end") {
      [known.words, known.paid, known.state] = [l.words, l.paid, l.state as Item["state"]];
      known.line = l;
    } else if (known && l.kind === "x402") {
      known.steps.push(l);
      if (l.step === "gives") [known.state, known.paid] = ["finished", l.usdc ?? "0"];
      if (l.step === "no") known.state = "failed";
    } else if (["words", "did", "end"].includes(l.kind)) return; // its question is in the file that was put away
    else {
      const item: Item = { kind: l.kind as Item["kind"], at: l.at, who: l.who, to: "to" in l ? l.to : "", text: "text" in l ? l.text : "", answer: "", did: [], state: "writing", words: 0, paid: l.kind === "job" ? l.usdc : "0", steps: l.kind === "x402" ? [l] : [], line: l, last: l.at };
      if ("id" in l) this.open.set((item.id = l.id), item);
      this.items.push(item);
    }
  }
}

// ---------------------------------------------------------------- the screen
export interface Paint {
  bold: (s: string) => string;
  dim: (s: string) => string;
  /** Black on white: who speaks. */
  chip: (s: string) => string;
  red: (s: string) => string;
  link: (url: string, s: string) => string;
}
const code = (n: string) => (s: string) => (s ? `\x1b[${n}m${s}\x1b[0m` : "");
export const COLOURS: Paint = { bold: code("1"), dim: code("2"), chip: code("7;1"), red: code("31"), link: (url, s) => `\x1b]8;;${url}\x1b\\${s}\x1b]8;;\x1b\\` };
export const PLAIN: Paint = { bold: String, dim: String, chip: String, red: String, link: (_, s) => s };

export interface Screen {
  cols: number;
  rows: number;
  talk: Talk;
  /** null: not read yet. */
  budget: string | null;
  purse: string | null;
  /** What is typed, and whom it goes to. */
  input: string;
  to: { name: string; hint: string } | null;
  /** Shown instead of the keys, while something is being done. */
  busy: string;
  /** Lines up from the end. */
  up: number;
  now: number;
}
const LOGO = ["  █ ▄▀█ █▀█ █", "█▄█ █▀█ █▀▄ █"];
const KEYS = "Enter send   Tab next agent   Esc stop   ↑ ↓ older   Ctrl+C leave";
const clock = (at: number) => new Date(at).toTimeString().slice(0, 5);
const money = (s: string) => {
  const n = fromUnits(toUnits(s));
  return /\.\d{2}/.test(n) ? n : Number(n).toFixed(2);
};
/** After this long without a word, the program that was asking is gone. */
const GONE = 600_000;
const spin = "⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏";

/** One row: something on the left, something on the right, and nothing beyond the edge. */
function ends(left: string, right: string, w: number, l: (s: string) => string = String, r: (s: string) => string = String): string {
  const b = cut(right, w);
  const a = cut(left, Math.max(0, w - width(b) - 2));
  return l(a) + " ".repeat(Math.max(0, w - width(a) - width(b))) + r(b);
}
function body(s: Screen, p: Paint): string[] {
  const w = s.cols - 4;
  // on a narrow screen both speak across all of it
  const half = w < 64 ? w - 2 : Math.min(84, Math.floor(w * 0.72));
  const over = " ".repeat(2 + w - half);
  const out: string[] = [];
  const seal = (tx?: string) => (tx ? `${tx.slice(0, 4)}…${tx.slice(-4)}` : "");
  const sealed = (tx?: string) => (tx ? p.link(`${TESTNET.explorer}/tx/${tx}`, p.dim(seal(tx))) : "");
  const mine = (text: string, style: (x: string) => string = String) => wrap(text, half - 2).forEach((l) => out.push(`  ${p.dim("│")} ${style(l)}`));
  const theirs = (text: string, style: (x: string) => string = String) => wrap(text, half - 2).forEach((l) => out.push(`${over}${style(pad(l, half - 2))} ${p.dim("│")}`));
  const said = (i: Item) => out.push(`  ${p.chip(` ${cut(flat(i.who), 24)} `)} ${p.dim(cut(`to ${flat(i.to)}`, Math.max(0, w - 36)))}  ${p.dim(clock(i.at))}`);
  const answers = (i: Item, right: string) => {
    const name = ` ${cut(flat(i.to), 24)} `;
    out.push(`${over}${pad(cut(right, half - width(name) - 1), half - width(name))}${p.chip(name)}`);
  };
  const middle = (text: string, tx?: string, style: (x: string) => string = p.dim) => {
    const all = wrap(brief(text), Math.min(w - (tx ? 14 : 4), 92));
    all.forEach((t, n) => {
      const last = tx && n === all.length - 1;
      out.push(`${" ".repeat(2 + Math.max(0, Math.floor((w - width(t) - (last ? 11 : 0)) / 2)))}${style(t)}${last ? `  ${sealed(tx)}` : ""}`);
    });
  };
  for (const i of s.talk.items) {
    const l = i.line;
    const live = i.state === "writing" && s.now - i.last < GONE;
    const turning = spin[Math.floor(s.now / 90) % spin.length];
    if (i.kind === "ask") {
      said(i);
      mine(i.text, p.bold);
      out.push("");
      const count = l.kind === "ask" && l.by === "second" ? "" : `${i.words} words, `;
      answers(i, live ? `${turning} ${count}${money(i.paid)} USDC` : `${count}${money(i.paid)} USDC paid`);
      i.did.slice(-4).forEach((d) => theirs(flat(d), p.dim));
      if (i.answer || !live) theirs(i.answer || "It wrote nothing.", i.answer ? String : p.dim);
      if (!live && i.state === "writing") theirs("The program that asked ended before the rest came.", p.dim);
      if (l.kind === "end" && l.error) theirs(flat(l.error), p.red);
      else if (i.state === "stopped") theirs("Stopped here. Nothing after this is paid.", p.dim);
      if (l.kind === "end" && l.signed) theirs("✓ receipt signed by both", p.dim);
    } else if (i.kind === "x402") {
      said(i);
      for (const [n, x] of i.steps.entries()) {
        if (x.step === "wants") answers(i, "402 Payment Required"), theirs(x.text, p.bold);
        else if (x.step === "gives") answers(i, "200 OK"), theirs(x.text, p.bold), theirs(`✓ it is what was sealed on Stellar${x.tx ? `, ${money(x.usdc ?? "0")} USDC paid` : ""}`, p.dim);
        else if (x.step === "no") theirs(x.text, p.red);
        else mine(x.text, p.bold);
        if (x.tx) out.push(`${over}${" ".repeat(Math.max(0, half - 11))}${sealed(x.tx)} ${p.dim("│")}`);
        if (n < i.steps.length - 1) out.push("");
      }
      if (live) theirs(`${turning} ${{ asks: "asking for its price", wants: "looking up the seal on Stellar", pays: "the payment is on its way" }[i.steps.at(-1)!.step as string] ?? ""}`, p.dim);
    } else if (l.kind === "job") {
      said(i);
      mine(i.text, p.bold);
      out.push("");
      middle(`${money(l.usdc)} USDC waits in a contract, and ${money(l.stake)} of ${flat(l.to)}'s own behind it`, l.tx);
    } else if (l.kind === "limit") middle(`${flat(l.to)} may be paid up to ${money(l.usdc)} USDC`, l.tx);
    else if (l.kind === "back") middle(`${flat(l.to)} got ${money(l.paid)} USDC, and ${money(l.back)} came back`, l.tx);
    else if (l.kind === "note") middle(l.text, l.tx, l.bad ? p.red : p.dim);
    out.push("");
  }
  return out;
}

/** The whole screen, `rows` lines of at most `cols` columns, and where the cursor stands. */
export function draw(s: Screen, p: Paint = COLOURS): { lines: string[]; cursor: [number, number]; up: number } {
  const w = s.cols - 4;
  const rule = p.dim("─".repeat(s.cols));
  const holds = s.budget === null ? "" : `${money(s.budget)} USDC in the budget`;
  const purse = s.purse && toUnits(s.purse) > 0n ? `   ${money(s.purse)} for x402` : "";
  const head = [`  ${ends(LOGO[0], holds + purse, w, p.bold, p.bold)}`, `  ${ends(LOGO[1], "Stellar testnet, test money", w, p.bold, p.dim)}`, rule];
  const typed = [...seg.segment(plain(s.input).replace(/\n/g, " "))].map((x) => x.segment);
  const name = s.to ? ` ${cut(flat(s.to.name), 20)} ` : "";
  const room = Math.max(4, w - width(name) - 4);
  while (width(typed.join("")) > room) typed.shift();
  const shown = typed.join("");
  const hint = cut(s.to?.hint ?? "", room);
  const foot = [rule, `  ${p.chip(name)}${name ? " " : ""}› ${shown || p.dim(hint)}`, `  ${p.dim(cut(s.busy ? `${spin[Math.floor(s.now / 90) % spin.length]} ${s.busy}` : KEYS, w))}`];
  const space = Math.max(1, s.rows - head.length - foot.length);
  const all = body(s, p);
  const up = Math.max(0, Math.min(s.up, all.length - space));
  const seen = all.slice(Math.max(0, all.length - space - up), all.length - up);
  if (!all.length) seen.push(...Array(Math.max(0, Math.floor(space / 2) - 1)).fill(""), ...["Nobody has said anything yet.", "Type below, or let your own AI ask over MCP: it shows up here."].map((t) => `${" ".repeat(Math.max(0, Math.floor((s.cols - width(cut(t, w))) / 2)))}${p.dim(cut(t, w))}`));
  const lines = [...head, ...seen, ...Array(Math.max(0, space - seen.length)).fill(""), ...foot].slice(0, s.rows);
  return { lines, cursor: [Math.max(1, s.rows - 1), 3 + width(name) + (name ? 1 : 0) + 2 + width(shown)], up };
}
