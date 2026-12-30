/**
 * Asks Claude Haiku for its real opinion about every case, and writes down exactly what it said. The tests use the file and pay nothing.
 *
 *   ANTHROPIC_ENV_FILE=… JARI_DAILY_USD=0.2 tsx test/record-opinions.ts [times each, 1]
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { Claude, Spend } from "../src/claude.js";
import { localDir, readPointedKey, sha256 } from "../src/files.js";
import { VOTER_FORMAT, VOTER_SYSTEM, toOpinion, voterAsks } from "../src/opinion.js";
import { CASES } from "./opinion-cases.js";

const MODEL = "claude-haiku-5-5";
readPointedKey();
const claude = new Claude(new Spend(resolve(localDir(), "node/spend.json"), undefined, "recorder"));
if (!claude.ready) throw new Error("Setup required: ANTHROPIC_API_KEY, or ANTHROPIC_ENV_FILE with a file that holds it");
const times = Number(process.argv[2] ?? 1);
const said: { name: string; asked: string; said: string }[] = [];
let wrong = 0;
for (const c of CASES)
  for (let i = 0; i < times; i++) {
    const asked = voterAsks(c.job, c.answer);
    const text = await claude.ask(MODEL, VOTER_SYSTEM, asked, VOTER_FORMAT);
    const o = toOpinion(JSON.parse(text));
    if (o.done !== c.done) wrong++;
    console.log(`${o.done === c.done ? "      " : "WRONG "}${c.name}: ${o.done ? "done" : "not done"}. ${o.reason}`);
    if (!i) said.push({ name: c.name, asked: sha256(asked), said: text });
  }
mkdirSync(new URL("./fixtures/", import.meta.url), { recursive: true });
const note = "What Claude Haiku really answered, word for word. Recorded by test/record-opinions.ts.";
writeFileSync(new URL("./fixtures/opinions.json", import.meta.url), `${JSON.stringify({ model: MODEL, at: new Date().toISOString(), system: sha256(VOTER_SYSTEM), note, said }, null, 1)}\n`);
console.log(`${CASES.length * times - wrong} of ${CASES.length * times} as a careful person would vote. $${claude.spend.usd.toFixed(4)} in all`);
