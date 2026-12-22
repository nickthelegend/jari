/**
 * `pnpm proof`: how good is the Proofreader? Thirty sentences with one known mistake each, and ten correct ones it must
 * leave alone. Three small models were compared on this same list before this one was picked. Prints every miss. No
 * network, no key.
 */
import { applyMarks, markEdits } from "@jari/sdk";
import { LocalModel } from "./local-model.js";
import { Proofreader } from "./proofread.js";
import { SIZE_LINE, WEIGHTS, Weights } from "./weights.js";

/** [sentence, what must appear once it is fixed] */
const WRONG: [string, RegExp][] = [
  ["She dont like coffee.", /doesn't|does not/],
  ["Yesterday I go to the market.", /went/],
  ["The childrens are playing outside.", /children are/],
  ["He is more taller than me.", /is (much )?taller/],
  ["I have seen him last week.", /I saw/],
  ["Their going to be late again.", /They're|They are/],
  ["Your the best person for this job.", /You're|You are/],
  ["The keys is on the table.", /keys are/],
  ["I look forward to meet you.", /meeting/],
  ["We discussed about the budget.", /discussed the/],
  ["He suggested me to take the train.", /suggested (that )?I/],
  ["I am living here since 2019.", /have (been living|lived)/],
  ["She asked where is the station.", /where the station (is|was)/],
  ["There is too much cars in this street.", /too many cars/],
  ["It depends of the weather.", /depends on/],
  ["I could of helped you.", /could have|could've/],
  ["Let me no if you need anything.", /know/],
  ["The dog wagged it's tail.", /its tail/],
  ["We need less chairs than last time.", /fewer chairs/],
  ["I did a mistake in the form.", /made a mistake/],
  ["If I will see her, I will tell her.", /If I see/],
  ["My brother and me has two shops.", /have two/],
  ["He speak very good English.", /speaks/],
  ["I recieved your letter on Tuesday.", /received/],
  ["The informations are wrong.", /information is/],
  ["She is married with a doctor.", /married to/],
  ["Neither of them know the answer.", /knows/],
  ["I'm agree with you.", /I agree/],
  ["We was waiting for a hour.", /were waiting for an hour/],
  ["He told that he was busy.", /said (that )?he|told me|told us/],
];
const RIGHT = [
  "The meeting is at 10 on Tuesday.",
  "I'd rather walk than wait for the bus.",
  "honestly, i kind of loved it",
  "Priya moved the delivery to number 22.",
  "We sold 940 tickets, not 900.",
  "He was late, so we started without him.",
  "My mum still calls it the wireless.",
  "It's cold, but the sun is out.",
  "Nobody told me the shop had closed.",
  "She saw my face and laughed.",
];

const weights = new Weights();
await weights.settled();
if (weights.state !== "ready") {
  console.error(`This needs the model: ${WEIGHTS.name}, ${SIZE_LINE}. Run: pnpm model`);
  process.exit(1);
}
const p = new Proofreader(new LocalModel(weights));
const t0 = Date.now();
const missed: string[] = [];
const touched: string[] = [];
const held: string[] = [];
for (const [text, want] of WRONG) {
  const got = await p.fix(text);
  if (!want.test(got)) missed.push(`${text}  ->  ${got}`);
  // what the page would show before the person decides anything
  else if (!want.test(applyMarks(markEdits(text, got)))) held.push(`${text}  ->  ${got}`);
}
for (const text of RIGHT) {
  const got = await p.fix(text);
  if (got !== text) touched.push(`${text}  ->  ${got}`);
}
await p.unload();
const show = (name: string, list: string[]) => list.length && console.log(`\n${name}\n  ${list.join("\n  ")}`);
console.log(`${WEIGHTS.name}: fixed ${WRONG.length - missed.length} of ${WRONG.length} mistakes, left ${RIGHT.length - touched.length} of ${RIGHT.length} correct sentences alone. ${((Date.now() - t0) / 1000).toFixed(1)} s.`);
show("Missed", missed);
show("Changed a correct sentence", touched);
show("Fixed, but the page asks first because a name or number moved", held);
