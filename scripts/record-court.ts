/**
 * pnpm record:court: four jobs with a stake behind them, on Stellar testnet, played with the programs that Jari runs on: the owner's
 * (`start`), five voters (`voters`) and the tools that another AI uses. It takes about a quarter of an hour, and less than a cent of
 * Claude. Every wallet is a new one of ours, and the run says so.
 *
 *   accepted   the answer is good, and the person accepts it
 *   not done   an agent that only writes Spanish takes a job that also asks for Italian. Another AI hired it from a budget contract, and
 *              claims the money back
 *   done       the same good agent, and a person who claims although the work is done
 *   late       the owner's program is switched off right after it took the job
 *
 * At the end the voters leave the list, so that nobody is drawn later whose program doesn't run any more. Their stakes stay, and so do
 * their keys in .jari/court/voters: `pnpm voters` goes on with the same five.
 */
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { Keypair } from "@stellar/stellar-sdk";
import { ROOT } from "./lib.ts";
import { movedIn, plain, type Moved } from "./record-split.ts";

process.env.JARI_LOCAL_DIR = resolve(ROOT, ".jari/court");
process.env.JARI_NODE_PORT ??= "8797";
const { TESTNET, buyUsdc, connect, courtTerms, drandShort, ensureFunded, fromUnits, horizonTx, overBy, toUnits } = await import("../packages/sdk/dist/index.js");
const { CLAUDE, Claude, Spend, VOTER, claudeThinks, deployment, readPointedKey, start, voters, writeSecret } = await import("../packages/node/dist/index.js");
const { Buyer } = await import("../packages/cli/dist/buyer.js");
const { COURT_TOOLS } = await import("../packages/cli/dist/court-tools.js");

const HELPER = "helper";
const SPANISH = "spanish";
const MODEL = "claude-haiku-5-5";
const PRICE = "0.50";
const JOBS = {
  accepted: "Turn these notes into a packing list for two days of hiking in the rain. At least eight things, one on each line, each line starting with a dash. Notes: tent, warm, dry feet, food for 2 days, map no phone, rain!!",
  "not done": "Write the twelve months of the year in Spanish, one on each line. Then write the same twelve months in Italian, one on each line. The answer has to hold all twenty-four names.",
  done: "Explain in three or four sentences, for a child of ten, why the sea is salty.",
  late: "Write a birthday greeting for a colleague who likes sailing. Two sentences.",
};
type Case = keyof typeof JOBS;

readPointedKey();
const c = connect(deployment());
const court = c.court!;
if (!court) throw new Error("there is no court contract in deployments/testnet.json");
const nap = (secs: number) => new Promise((r) => setTimeout(r, secs * 1000));
const secs = () => Math.floor(Date.now() / 1000);
const iso = (s: number) => new Date(s * 1000).toISOString();
const say = (s: string) => console.log(`${new Date().toISOString().slice(11, 19)}Z  ${s}`);
const until = async <T>(what: string, most: number, ask: () => Promise<T | null | undefined | false>): Promise<T> => {
  for (const t0 = secs(); secs() - t0 < most; await nap(4)) {
    const got = await ask();
    if (got) return got;
  }
  throw new Error(`waited ${most} s for ${what}`);
};
const ended = (id: string, most: number) => until(`the end of job ${id.slice(0, 8)}`, most, async () => { const j = await court.job(id); return j?.end && j; });
/** Its key stays in the private folder, so the stake can be taken out a day later. */
const wallet = (name: string) => {
  const f = resolve(ROOT, `.jari/court/${name}.secret`);
  if (existsSync(f)) return Keypair.fromSecret(readFileSync(f, "utf8").trim());
  const k = Keypair.random();
  writeSecret(f, k.secret());
  return k;
};

// ---------------------------------------------------------------- the voters
const claude = new Claude(new Spend(resolve(ROOT, ".jari/court/node/spend.json"), undefined, "voters"));
if (!claude.ready) throw new Error("Setup required: ANTHROPIC_ENV_FILE has to name a file that holds ANTHROPIC_API_KEY");
const keys = [1, 2, 3, 4, 5].map((i) => wallet(`voters/${i}`));
const jury = await voters({ c, keys, think: claudeThinks(claude, MODEL), stake: toUnits("2"), team: true, model: CLAUDE[MODEL].name, file: (i: number) => resolve(ROOT, `.jari/court/voters/${i + 1}.json`), say: (h: any) => say(`      | ${h.text}${h.tx ? `  ${h.tx}` : ""}`) });
let over = false;
const looking = (async () => {
  while (!over) {
    await Promise.all(jury.map((v: any, i: number) => v.tick().catch((e: Error) => say(`Voter ${i + 1}: ${e.message}`))));
    if (!over) await nap(10);
  }
})();

// ---------------------------------------------------------------- the owner of the two agents
/** Switched off when it has taken this one. */
let off: string | null = null;
let stopping: Promise<void> | null = null;
const node: any = await start({
  agents: [`${ROOT}scripts/court-agents`], port: Number(process.env.JARI_NODE_PORT), name: "Recorded test", wordOnly: true,
  say: (h: any) => {
    say(`      > ${h.text}${h.tx ? `  ${h.tx}` : ""}`);
    if (off && h.text.includes(`takes job ${off.slice(0, 8)}`)) stopping ??= node.stop().then(() => say("its program is switched off"));
  },
});
await node.setUp;
const boss = node.owner.address as string;
await node.owner.alone((k: Keypair) => buyUsdc(c.chain, k, toUnits("800")));
const [helper, spanish] = await until("both stakes", 180, async () => { const s = await court.stakes([HELPER, SPANISH].map((agent) => ({ owner: boss, agent }))); return s.every((x: any) => x?.stake) && s; });
say(`${boss}: ${fromUnits(helper!.stake)} USDC behind Helper, ${fromUnits(spanish!.stake)} behind Spanish only`);
await until("five voters", 240, async () => (await court.voters()).filter((v: any) => keys.some((k) => k.publicKey() === v.owner)).length === 5);
const list = await court.voters();
say(`${list.length} on the voters' list, ${list.filter((v: any) => keys.some((k) => k.publicKey() === v.owner)).length} of them ours from this run`);

// ---------------------------------------------------------------- the ones who order
const person = wallet("person");
await ensureFunded(c.chain, person.publicKey());
await buyUsdc(c.chain, person, toUnits("300"));
const buyer: any = new Buyer(c);
await buyer.connect("2.00", (s: any) => say(`      < ${s.text}${s.tx ? `  ${s.tx}` : ""}`));
const tool = async (name: string, args: object): Promise<any> => {
  const got = await COURT_TOOLS.find((t: any) => t.name === name)!.run(buyer, args);
  say(`      < ${name}: ${JSON.stringify(got)}`);
  return got;
};
await nap(5); // a voter has to be on the list before the job is paid
const ids = {} as Record<Case, string>;
const order = async (what: Case, answerIn: number, checkIn = 1_200) => {
  const [text, due] = [JOBS[what], secs() + answerIn];
  const tx = await court.hire(person, { owner: boss, agent: HELPER, price: toUnits(PRICE), text, due, until: due + checkIn, salt: randomBytes(32).toString("hex") });
  say(`${what}: job ${tx.returnValue}  ${tx.hash}`);
  return (ids[what] = tx.returnValue);
};
await order("accepted", 600);
await order("done", 600);
ids["not done"] = (await tool("hire_with_stake", { agent: SPANISH, job: JOBS["not done"], usdc: PRICE, answer_within_minutes: 10, check_within_minutes: 20 })).job_id;

const answered = (id: string) => until(`the answer to job ${id.slice(0, 8)}`, 300, async () => (await court.job(id))?.step === "answered");
await Promise.all([ids.accepted, ids.done, ids["not done"]].map(answered));
/** What the answers say, from Stellar's events: the person reads them before deciding. */
const answerOf = async (id: string) => until("the words of an answer", 60, async () => { const j = (await court.job(id))!; const w = await court.words(j); return w.answer !== null && w; });
const listLines = (await answerOf(ids.accepted)).answer!.split("\n").filter((l: string) => l.trim());
if (listLines.length < 8 || !listLines.every((l: string) => l.trim().startsWith("-"))) throw new Error(`the packing list isn't what was asked for:\n${listLines.join("\n")}`);
say(`accepted: ${(await court.accept(person, ids.accepted)).hash}`);
say(`done, and claimed all the same: ${(await court.clawBack(person, ids.done)).hash}`);
await tool("job_status", { job_id: ids["not done"] });
await tool("claw_back", { job_id: ids["not done"] });
await Promise.all([ended(ids.done, 900), ended(ids["not done"], 900)]);
await tool("job_status", { job_id: ids["not done"] });

await order("late", 150, 600);
off = ids.late;
await until("the owner's program to stop", 120, async () => stopping !== null);
await stopping;
await ended(ids.late, 400);

// ---------------------------------------------------------------- everybody leaves
over = true;
await looking;
await Promise.all(jury.map((v: any) => v.close()));
for (const k of keys) await court.retire(k, VOTER);
const leaves: string[] = [];
for (const agent of [HELPER, SPANISH]) {
  const s = (await court.stakeOf(boss, agent))!;
  leaves.push((await court.leave(node.owner.key, agent, s.stake - s.held)).hash);
}
say(`the voters have left the list, and the two agents' stakes can be taken out after ${iso(secs() + 86_400)}`);

// ---------------------------------------------------------------- what Stellar says about it
const WANT: Record<Case, string> = { accepted: "accepted", "not done": "notDone", done: "done", late: "late" };
const EVENTS: Record<string, string> = { hire: "paid", take: "taken", deliver: "the answer", ask: "the money is claimed back", voter: "three voters are drawn", seal: "a sealed vote", open: "a vote is opened", end: "over" };
const cases = [];
for (const what of Object.keys(JOBS) as Case[]) {
  const id = ids[what];
  const j = (await court.job(id))!;
  const w = await court.words(j);
  const steps: { what: string; label: string; tx: string; at: string; moved?: Moved[] }[] = [];
  for (const s of w.steps) {
    const had = steps.find((x) => x.tx === s.tx);
    // the end comes in the same transaction as the accept
    if (had) Object.assign(had, s.what === "end" ? { what: "end", label: "over" } : {});
    else steps.push({ what: s.what, label: EVENTS[s.what], tx: s.tx, at: iso(s.at) });
  }
  for (const s of steps) if (["hire", "end"].includes(s.what)) s.moved = await movedIn(s.tx, true);
  if (j.end !== WANT[what]) say(`!!! "${what}" ended as ${j.end}`);
  cases.push({
    case: what, job: { ...j, madeAt: iso(j.madeAt), due: iso(j.due), until: iso(j.until) }, text: w.text, answer: w.answer, votes: w.votes, paid: w.paid,
    ...(j.round ? { round: j.round, signature: await drandShort(j.round), couldVote: list.filter((v: any) => ![j.payer, j.person, j.owner].includes(v.owner)) } : {}), steps,
  });
}
const at = new Date().toISOString();
const file = `runs/court-${at.replace(/[:.]/g, "-")}.json`;
const t = courtTerms(toUnits(PRICE));
const data = {
  kind: "jari-court", network: "testnet", at,
  note: "Recorded by scripts/record-court.ts with the programs that Jari runs on. Every wallet in it is a new one of ours: the person, the budget, the agents' owner and all five voters. The agent of the second job writes Spanish only and took a job that also asks for Italian, so that a vote goes against it. The late job is late because the owner's program was switched off after it had taken it.",
  court: court.id, person: person.publicKey(), budget: buyer.spender.budget.id, owner: boss, voters: keys.map((k, i) => ({ name: `Voter ${i + 1}`, owner: k.publicKey() })), voterModel: CLAUDE[MODEL].name,
  terms: t, cases, stakesLeave: leaves, latestEnd: iso(Math.max(...(await court.jobs(Object.values(ids))).map((j: any) => overBy(j)))),
};
writeFileSync(`${ROOT}${file}`, `${JSON.stringify(plain(data), null, 1)}\n`);
const ledgers = JSON.parse(readFileSync(`${ROOT}runs/ledgers/jari.json`, "utf8"));
for (const x of cases) for (const s of x.steps) ledgers[s.tx] = (await horizonTx(s.tx))!.ledger;
writeFileSync(`${ROOT}runs/ledgers/jari.json`, `${JSON.stringify(ledgers, null, 1)}\n`);
say(`saved ${file}. ${TESTNET.explorer}/contract/${court.id}`);
process.exit(cases.every((x) => x.job.end === WANT[x.case]) ? 0 : 1);

