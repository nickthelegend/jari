/**
 * `pnpm speed`: how long the Proofreader takes on this computer, and how much memory. Five paragraphs, one after the
 * other, the way a person's text is corrected. No network, no key.
 */
import { existsSync, readFileSync } from "node:fs";
import { cpus, totalmem } from "node:os";
import { countWords } from "@jari/sdk";
import { LocalModel } from "./local-model.js";
import { Proofreader } from "./proofread.js";
import { SIZE_LINE, WEIGHTS, Weights } from "./weights.js";

const TEXTS = [
  "hey so i seen the flat on Mill Street yesterday, its alot smaller then the photos but the kitchen is really nice and theres a lemon tree out back?? landlord want 940 a month plus bills, i think we should of asked for 900. let me no by thursday or he give it to someone else",
  "Last year me and my brother has open a small bakery near to the station. In the beginning nobody come, honestly we was thinking to close it before the winter. Then a teacher from the school order bread for the whole class, and her students tells their parents. Now we bakes three hundred loafs a day and we still dont sleeping enough.",
  "Dear Mr Alvarez, I am writing for the position of night manager what I saw on your website. I have work in hotels since six years, first in reception and after as assistant of the manager. I am use to solve problems with angry guests, and I speaks Spanish, English and a little of Portuguese. I can to start from 3 March.",
  "The delivery have arrived this morning but two of the box was open and the glasses inside is broken. I already send you photos on Monday and nobody didnt answer me. Please tell me who I should speak with, because my shop open on Friday and without this glasses I cant serve nothing.",
  "we was driving since four hours when the car start making a strange noise. My wife say its nothing but I stopped at a garage in Leiria and the man there told us that the belt was almost broke. He have changed it in twenty minutes and he ask only for 35 euros. If we would of continued we would been stuck on the motorway in the night.",
];

const cgroup = (f: string) => (existsSync(`/sys/fs/cgroup/${f}`) ? readFileSync(`/sys/fs/cgroup/${f}`, "utf8").trim() : null);
const gb = (n: number) => `${(n / 1e9).toFixed(2)} GB`;

const weights = new Weights();
if (process.argv.includes("--get-model")) await weights.settled().then(() => weights.get());
await weights.settled();
if (weights.state !== "ready") {
  console.error(weights.error ?? `This needs the model: ${WEIGHTS.name}, ${SIZE_LINE}. Run: pnpm model`);
  process.exit(1);
}
const quota = cgroup("cpu.max")?.split(" ");
console.log(`${WEIGHTS.name} on ${cpus()[0].model.trim()}, ${cpus().length} CPUs${quota && quota[0] !== "max" ? ` (this container may use ${Number(quota[0]) / Number(quota[1])})` : ""}, ${gb(totalmem())} of memory`);
const p = new Proofreader(new LocalModel(weights));
const rows: { words: number; first: number; secs: number }[] = [];
for (const [i, text] of TEXTS.entries()) {
  const t0 = performance.now();
  let first = 0;
  const got = await p.fix(text, () => (first ||= performance.now()));
  const secs = (performance.now() - t0) / 1000;
  rows.push({ words: countWords(got), first: (first - t0) / 1000, secs });
  const r = rows.at(-1)!;
  console.log(`paragraph ${i + 1}: ${r.words} words, first word after ${r.first.toFixed(1)} s${i ? "" : " (the model starts here)"}, done after ${r.secs.toFixed(1)} s, ${(r.words / (r.secs - r.first)).toFixed(1)} words a second`);
}
const warm = rows.slice(1);
const mean = (f: (r: (typeof rows)[0]) => number) => warm.reduce((s, r) => s + f(r), 0) / warm.length;
console.log(`once it is running: ${mean((r) => r.secs).toFixed(1)} s for a paragraph of ${mean((r) => r.words).toFixed(0)} words, first word after ${mean((r) => r.first).toFixed(1)} s`);
const peak = cgroup("memory.peak");
if (peak) {
  const stat = Object.fromEntries(cgroup("memory.stat")!.split("\n").map((l) => l.split(" ")));
  console.log(`memory of the whole container: ${gb(Number(peak))} at most; now ${gb(Number(stat.anon))} of its own and ${gb(Number(stat.file_mapped))} of the model file mapped`);
}
await p.unload();
