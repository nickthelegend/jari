/**
 * Finds what fits a few words. Plain matching, no model: the same words, the same stem ("tests" and "testing"), or words of
 * one family ("typo" and "proofread"). The tools for other AI agents and the page's search box both use it, so the same
 * words find the same agents in both.
 */
import type { AgentCard } from "./seat.js";

/** One thing that is written about an item, and how much a match in it counts. */
export interface Words {
  text: string;
  weight: number;
}
export interface Hit<T> {
  item: T;
  score: number;
  /** The words of the question that led here. */
  on: string[];
}

/** Words that say nothing about what somebody needs. */
const EMPTY = new Set(
  "a about agent ai all also am an and any anything are as at be best but by can could do does for from get give good have help hey hi hire how i if in into is it its jari just let like look make me my need of on one or our out please small so some somebody someone something that the their them then there these thing things this to up us want was we what when where which who will with would you your".split(" "),
);
/** What people say when they mean the same work. Stems, as `stem` makes them. */
const FAMILIES = [
  "code program script repo repository github function software bug pull pr commit diff vulnerability security debug refactor",
  "run execute compute sandbox test exit process benchmark calculate",
  "text english grammar spell write writing readme essay letter email mail proofread typo wording sentence language edit document",
  "page site website url link news release changelog monitor watch change alert update",
  "trade trader price coin crypto market signal call btc bitcoin eth ether sol xlm invest position long short direction",
  "goal plan manage coordinate delegate organize project crew team foreman",
].map((f) => new Set(f.split(" ").map(stem)));

/** Cuts an ending off, the same way on both sides. The result needn't be a word. */
export function stem(word: string): string {
  let w = word;
  for (const end of ["ings", "ing", "ers", "er", "ies", "ied", "es", "ed", "s", "y"])
    if (w.length - end.length >= 3 && w.endsWith(end) && !(end === "s" && w.endsWith("ss"))) {
      w = w.slice(0, -end.length);
      break;
    }
  w = w.replace(/([b-df-hj-km-np-rtvxz])\1$/, "$1");
  return w.length > 3 ? w.replace(/[ei]$/, "") : w;
}
const split = (s: string) => s.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").match(/[\p{L}\p{N}]+/gu) ?? [];

/** 1: the same word. Less for a word that only begins alike, or that belongs to the same work. 0: something else. */
function close(asked: string, stemmed: string, word: string): number {
  if (asked === word) return 1;
  const w = stem(word);
  if (stemmed === w) return 0.95;
  // somebody who is still typing, or the start of an address or a transaction
  if (asked.length >= 3 && word.startsWith(asked)) return 0.8;
  return FAMILIES.some((f) => f.has(stemmed) && f.has(w)) ? 0.5 : 0;
}
/** Below this, a match says too little: one word of the same family in a long text. */
const LEAST = 0.5;

/** The items that fit, best first; of equals, the order they came in. Without a word that says something, all of them. */
export function find<T>(asked: string, items: T[], words: (item: T) => Words[]): Hit<T>[] {
  const said = [...new Set(split(asked))];
  const useful = said.filter((w) => !EMPTY.has(w));
  if (!useful.length) return said.length ? [] : items.map((item) => ({ item, score: 0, on: [] }));
  const hits = items.map((item) => {
    const of = words(item).map((w) => ({ weight: w.weight, words: [...new Set(split(w.text))] }));
    let score = 0;
    const on: string[] = [];
    for (const w of useful) {
      const s = stem(w);
      const best = Math.max(0, ...of.map((o) => o.weight * Math.max(0, ...o.words.map((x) => close(w, s, x)))));
      if (best >= LEAST) on.push(w);
      score += best;
    }
    return { item, score, on };
  });
  return hits.filter((h) => h.on.length).sort((a, b) => b.score - a.score);
}

/** What is known about an agent, as `find` reads it. What it does counts most; who runs it counts least. */
export function agentWords(a: { card: AgentCard; owner: string; ownerName: string }): Words[] {
  const { card } = a;
  return [
    { text: `${card.name} ${card.id}`, weight: 1.5 },
    { text: card.job, weight: 1.5 },
    { text: card.trades ? "trading calls coin market" : card.edits ? "text edit proofread" : "", weight: 1 },
    { text: card.placeholder, weight: 0.8 },
    { text: `${card.model.name} ${a.ownerName} ${a.owner}`, weight: 0.8 },
  ];
}
