/**
 * Marks what a proofreader changed in someone's text, so the person can keep or drop each change.
 *
 * One rule is enforced here and not left to the model: a change that touches a number, a currency or a name is never
 * applied by itself. It comes back as a question, and so does a change that adds or drops a whole stretch of text.
 */
export type Mark =
  | { kind: "same"; text: string }
  | { kind: "edit" | "ask"; from: string; to: string; why?: "number" | "money" | "name" | "long" };

export interface Part {
  text: string;
  /** What stood between this part and the next one. */
  sep: string;
  /** Code in a README: nobody's English, so it isn't corrected and costs nothing. */
  code?: true;
}

/** Paragraphs, with long ones cut at sentence ends so a small model stays on track. Code keeps its lines as they are. */
export function splitParts(text: string, maxWords = 90): Part[] {
  const out: Part[] = [];
  const chunks = text.replace(/\r\n/g, "\n").split(/(\n\s*)/);
  let fence = "";
  for (let i = 0; i < chunks.length; i += 2) {
    const para = chunks[i];
    const sep = chunks[i + 1] ?? "";
    if (!para.trim()) {
      if (out.length) out[out.length - 1].sep += para + sep;
      else if (para + sep) out.push({ text: "", sep: para + sep });
      continue;
    }
    // between two lines of ```, or indented and written with a program's signs
    const mark = /^\s*(```|~~~)/.exec(para)?.[1] ?? "";
    const indented = /(?:^|\n)(?: {4}|\t)[ \t]*$/.test((i ? chunks[i - 1] : "\n") + /^\s*/.exec(para)![0]) && /\w\(|[{}<>=$`|\\]|;$/.test(para);
    if (fence || mark || indented) {
      out.push({ text: para, sep, code: true });
      if (mark && (!fence || fence === mark)) fence = fence ? "" : mark;
      continue;
    }
    let cur = "";
    for (const s of para.match(/[^.!?]*[.!?]+["')\]]*\s*|[^.!?]+$/g) ?? [para]) {
      if (cur && (cur + s).split(/\s+/).length > maxWords) {
        const t = cur.trimEnd();
        out.push({ text: t, sep: cur.slice(t.length) });
        cur = "";
      }
      cur += s;
    }
    const t = cur.trimEnd();
    out.push({ text: t, sep: cur.slice(t.length) + sep });
  }
  return out;
}

/** The corrected text, with the layout of the one it came from: what the agent left out or never reached stays as it was. */
export function joinParts(parts: { source: string; sep: string; fixed: string }[], whole: boolean): string {
  // the layout comes from the agent's owner too, so nothing but white space counts as one
  const sep = (s: string) => (s.trim() ? "\n" : s);
  return parts.map((p, i) => (whole || i < parts.length - 1 ? (p.fixed.trim() || p.source) + sep(p.sep) : p.fixed.trimStart())).join("");
}

const tokens = (s: string) => s.match(/\s+|[^\s]+/g) ?? [];

const MONEY = /[$€£¥₩₹₽₿¢]|\b(?:usd|eur|gbp|inr|krw|jpy|xlm|usdc|dollars?|euros?|pounds?|cents?|rupees?|won|yen|bucks?)\b/gi;
const NUMBER = /\d+(?:[.,:/]\d+)*(?:st|nd|rd|th|%|am|pm|k|m)?/gi;
const NUMBER_WORD = /\b(?:zero|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|billion|dozen|half|twice|double)\b/gi;
const bag = (s: string, re: RegExp) => (s.match(re) ?? []).map((x) => x.toLowerCase()).sort().join(" ");

const bare = (w: string) => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
const looksNamed = (w: string) => /^\p{Lu}/u.test(w) && !/^I(?:$|['’])/.test(w);
/** Words that open sentences all the time: a change to one of these is grammar, not a name. */
const OPENERS = new Set(
  "a an the this that these those there their they they're theyre we we're were was you your you're youre yours he she it its it's his her our my mine me i in on at to of for from with without and but or so if when while then than now what who where why how which because after before since until although though as by is are am be been being do does did done dont don't doesnt doesn't didnt didn't can cant can't could couldn't will wont won't would wouldn't should shouldn't have has had hasn't haven't not no yes please thanks thank hi hello hey dear some any many much more most every each both all another other one last next first yesterday today tomorrow let lets let's also just only even still maybe honestly here"
    .split(" "),
);

function whyAsk(from: string, to: string, startsSentence: boolean, named: Set<string>, original: string): "number" | "money" | "name" | "long" | undefined {
  if (bag(from, MONEY) !== bag(to, MONEY)) return "money";
  if (bag(from, NUMBER) !== bag(to, NUMBER) || bag(from, NUMBER_WORD) !== bag(to, NUMBER_WORD)) return "number";
  const f = tokens(from).map(bare).filter(Boolean);
  const t = tokens(to).map(bare).filter(Boolean);
  const inTo = new Set(t.map((w) => w.toLowerCase()));
  const inFrom = new Set(f.map((w) => w.toLowerCase()));
  // a name was lost or altered
  for (const [i, w] of f.entries()) {
    if (inTo.has(w.toLowerCase())) continue;
    const known = named.has(w.toLowerCase());
    if (known || (looksNamed(w) && !(startsSentence && i === 0 && OPENERS.has(w.toLowerCase().replace(/’/g, "'"))))) return "name";
  }
  // a name was added
  const had = original.toLowerCase();
  for (const [i, w] of t.entries()) {
    if (!looksNamed(w) || inFrom.has(w.toLowerCase())) continue;
    if (startsSentence && i === 0) continue;
    if (!had.includes(w.toLowerCase()) && !OPENERS.has(w.toLowerCase())) return "name";
  }
  if (Math.abs(f.length - t.length) >= 5) return "long";
  return undefined;
}

/** Word-by-word difference between the person's text and the corrected one. */
export function markEdits(original: string, fixed: string, whole = original): Mark[] {
  const a = tokens(original.trim());
  const b = tokens(fixed.trim());
  const n = a.length;
  const m = b.length;
  // longest common subsequence; texts are one part long, so the table stays small
  const L: Uint16Array[] = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = a[i] === b[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  type Raw = { same: boolean; from: string; to: string; at: number };
  const raw: Raw[] = [];
  const push = (same: boolean, from: string, to: string, at: number) => {
    const last = raw[raw.length - 1];
    if (last && last.same === same) {
      last.from += from;
      last.to += to;
    } else raw.push({ same, from, to, at });
  };
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) push(true, a[i], b[j], i), i++, j++;
    else if (i < n && (j >= m || L[i + 1][j] >= L[i][j + 1])) push(false, a[i], "", i), i++;
    else push(false, "", b[j], i), j++;
  }
  // a lone space between two changes belongs to them: "its alot" is one change, not two halves
  const hunks: Raw[] = [];
  for (const [k, r] of raw.entries()) {
    const last = hunks[hunks.length - 1];
    if (r.same && !r.from.trim() && last && !last.same && raw[k + 1] && !raw[k + 1].same && !(last.from.trim() && last.to.trim())) {
      last.from += r.from;
      last.to += r.to;
    } else if (last && !r.same && !last.same) {
      last.from += r.from;
      last.to += r.to;
    } else hunks.push({ ...r });
  }
  const named = new Set<string>();
  const all = tokens(whole.trim()).filter((t) => t.trim());
  all.forEach((w, k) => {
    const x = bare(w);
    if (x && looksNamed(x) && k > 0 && !/[.!?:]["'”’)]*$/.test(all[k - 1])) named.add(x.toLowerCase());
  });
  return hunks.map((h): Mark => {
    if (h.same) return { kind: "same", text: h.from };
    const before = a.slice(0, h.at).join("").trimEnd();
    const starts = !before || /[.!?:]["'”’)]*$/.test(before);
    const why = whyAsk(h.from, h.to, starts, named, whole);
    return { kind: why ? "ask" : "edit", from: h.from, to: h.to, ...(why ? { why } : {}) };
  });
}

/** The marks of an answer that was stopped mid-part: what the model never reached stays as the person wrote it. */
export function markUnfinished(original: string, fixed: string, whole = original): Mark[] {
  let end = fixed.length;
  while (end > 0 && /\S/.test(fixed[end - 1])) end--; // without the word that was still being written
  const marks = markEdits(original, fixed.slice(0, end), whole);
  const last = marks[marks.length - 1];
  if (last && last.kind !== "same" && last.from.length > last.to.length) marks[marks.length - 1] = { kind: "same", text: last.from };
  return marks;
}

/** What an answer that is still arriving has finished: up to its last whole sentence. Half a sentence, set against the person's, pairs the wrong words. */
export const wholeSentences = (fixed: string) => /^[\s\S]*[.!?]["'”’)\]]*(?=\s)/.exec(fixed)?.[0] ?? "";

/** The text with the person's decisions: edits count unless dropped, questions only when accepted. */
export function applyMarks(marks: Mark[], decided: Record<number, boolean> = {}): string {
  return marks.map((m, i) => (m.kind === "same" ? m.text : (decided[i] ?? m.kind === "edit") ? m.to : m.from)).join("");
}
