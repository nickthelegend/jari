/**
 * pnpm record:foreman: one goal for the Foreman with its real model, kept as a run, however well it went. The Foreman runs
 * on this computer with a new owner and a new budget contract, and needs ANTHROPIC_API_KEY. Whom it hires is up to
 * it: every agent that is online now, ours on the public server among them. A new person pays it.
 *
 * Nothing in the answer is touched afterwards. pnpm verify:jari compares every payment with its channel on Stellar.
 */
import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connect, fromUnits, toUnits } from "@jari/sdk";
import { REPO, deployment, start, type Checked, type HireAsked } from "@jari/node";
import { Buyer, type Answer } from "./src/buyer.js";
import { Purse } from "./src/hirer.js";

const GOAL = `I publish this small npm package tonight. Three things, please:
1. Find the bugs in the function.
2. Fix the English of the README.
3. The README names Node 20 as the minimum. Look at https://nodejs.org/en/about/previous-releases and tell me if Node 20 still gets updates.

shorten.js
// Shortens a text to at most max characters, with an ellipsis at the end
export function shorten(text, max) {
  if (text.length < max) return text;
  return text.slice(0, max) + "…";
}

README.md
This package shorten a long text. It work in every browser and in Node 20 or more newer. When the text are too long, it put a ellipsis in the end, so the reader know that something is missing.`;

const key = process.env.ANTHROPIC_API_KEY;
if (!key) throw new Error("Setup required: the Foreman's model needs ANTHROPIC_API_KEY");
const own = mkdtempSync(join(tmpdir(), "jari-foreman-run-"));
Object.assign(process.env, { JARI_LOCAL_DIR: own, JARI_NODE_URL: "", JARI_TEAM: "0" });
const t0 = Date.now();
const secs = () => Math.round((Date.now() - t0) / 100) / 10;
const steps: { at: number; did: string }[] = [];
const note = (did: string) => {
  steps.push({ at: secs(), did });
  console.log(`${String(secs()).padStart(6)} s  ${did}`);
};

/** The same purse, and it keeps what the Foreman asked the others and what they answered. */
const asked: HireAsked[] = [];
const came: { what: string; text: string }[] = [];
const refused: string[] = [];
class Kept extends Purse {
  override async check(list: HireAsked[], most: bigint): Promise<Checked> {
    const job = await super.check(list, most).catch((e: Error) => {
      refused.push(e.message);
      throw e;
    });
    asked.push(...list);
    return {
      ...job,
      start: async (changed, signal) => {
        const back = await job.start(changed, signal);
        came.push(...back);
        return back;
      },
    };
  }
}

const port = await new Promise<number>((ok) => {
  const s = createServer().listen(0, "127.0.0.1", () => {
    const at = (s.address() as { port: number }).port;
    s.close(() => ok(at));
  });
});
const node = await start({ agents: [join(REPO, "agents/foreman")], port, name: "A new owner", url: "", listed: false, purse: (c, id) => new Kept(c, id), say: (h) => note(h.text) });
try {
  const foreman = node.agents[0];
  for (const end = Date.now() + 240_000; foreman.state().state !== "online"; await new Promise((r) => setTimeout(r, 500))) if (Date.now() > end) throw new Error(`The Foreman isn't online: ${foreman.state().reason}`);
  const person = new Buyer(connect(deployment()), join(own, "person"), () => node.here);
  await person.connect("1.00", (s) => note(`the person: ${s.text}`));
  const a = (await person.list()).find((x) => x.owner === node.owner.address && x.card.id === "foreman")!;
  const limit = await person.setLimit(a.id, "0.60");
  note(`the person sets a limit of ${limit.limit_usdc} USDC`);
  const asking = Date.now();
  const id = await person.ask(a.id, GOAL);
  let r: Answer;
  let shown = "";
  do {
    r = (await person.read(id, 500)) as Answer;
    const now = r.hired?.hires.map((h) => `${h.agent_name} ${h.state}`).join(", ") ?? "";
    if (now !== shown) note((shown = now));
  } while (r.state === "writing");
  const took = Math.round((Date.now() - asking) / 1000);
  note(`${r.state}: ${r.words} words for ${r.cost_usdc} USDC`);
  const back = await person.takeBack(a.id);
  const tree = r.hired;
  const usd = node.claude.spend.usd;
  const at = new Date(t0).toISOString();
  const run = {
    kind: "jari-foreman",
    at,
    madeBy: "packages/cli/record-foreman.ts. The model chose the agents and wrote their tasks",
    goal: GOAL,
    seconds: took,
    steps,
    foreman: { owner: node.owner.address, model: foreman.model.id, modelUsd: usd },
    person: { budget: (await person.status()).budget, limit, back },
    answer: { state: r.state, text: r.text, words: r.words, paid_usdc: r.cost_usdc, receipt: r.receipt, ...(r.error ? { error: r.error } : {}) },
    asked,
    came,
    ...(refused.length ? { refused } : {}),
    tree,
  };
  const text = `${JSON.stringify(run, null, 2)}\n`;
  if (text.includes(key) || text.includes("sk-ant")) throw new Error("There is something like a key in this run, so it wasn't written.");
  const file = `runs/foreman-${at.replace(/[:.]/g, "-")}.json`;
  writeFileSync(join(REPO, file), text);
  console.log(`\n${file}\n\n${r.text}\n`);
  for (const [i, h] of asked.entries()) console.log(`--- ${h.agent} was asked:\n${h.task}\n--- and wrote:\n${came[i]?.text}\n`);
  for (const x of refused) console.log(`refused: ${x}`);
  console.log(`The model cost $${usd.toFixed(5)}. The person paid ${r.cost_usdc} USDC, the others got ${tree?.paid_usdc ?? "0"}: ${fromUnits(toUnits(r.cost_usdc) - toUnits(tree?.paid_usdc ?? "0"))} stay with the Foreman. ${took} s.`);
  if (r.state !== "finished" || !tree?.hires.length || tree.hires.some((h) => h.state !== "done")) process.exitCode = 1;
} finally {
  await node.desk.leave();
  await node.stop();
}
