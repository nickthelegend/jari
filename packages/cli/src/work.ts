/**
 * One piece of work for several agents at once: `give_work`. The one who asks says who does what, and the most it may cost in
 * all. Each part gets a limit of its own on Stellar, and together they are never more than that. Each agent is paid for what
 * it did, the rest comes back, and one receipt names every transaction.
 *
 * It runs in a program of its own, so it goes on and settles when the one who asked is gone. What it does stands in a file
 * that `read_work` reads.
 */
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readdirSync, rmSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { NotRun, TESTNET, agentWords, asData, checkProgram, find, fromUnits, plainText, toUnits } from "@jari/sdk";
import { checkRules } from "./rules.js";
import { sha256, readJson, writeJson } from "@jari/node/files";
import { NO_RUNNER, type Answer, type Buyer, type Limit, type RunResult } from "./buyer.js";
import { pick, type OnlineAgent } from "./online.js";
import { pack } from "./pack.js";

export const MOST_PARTS = 5;
/** A part that hasn't ended by then is stopped, and what arrived is paid. */
const PART_MS = 5 * 60_000;
/** The program that does the work says every few seconds that it is there. Quiet for longer, it is gone. */
const QUIET_MS = 20_000;

export interface PartAsked {
  name?: string;
  /** Who, as find_agents names it, or what is needed, in a few words. */
  agent?: string;
  for?: string;
  /** What to do. An agent that corrects texts gets the file alone, without this. */
  task?: string;
  /** Files or folders of the work's folder. */
  send?: string[];
  /** For a Runner: the command. */
  run?: string;
  seconds?: number;
  /** Parts before this one, whose results it gets to read. It waits for them. */
  reads?: string[];
  usdc?: string;
  max_words?: number;
}
export interface WorkAsked {
  folder?: string;
  usdc: string;
  parts: PartAsked[];
}

type PartState = "waiting" | "paying" | "working" | "done" | "stopped" | "failed";
/** One part, as the one who asked reads it. */
export interface Part {
  name: string;
  agent: string;
  agent_name: string;
  owner: string;
  state: PartState;
  limit_usdc: string;
  paid_usdc?: string;
  back_usdc?: string;
  /** What an agent wrote, or what a program did. */
  text?: string;
  output?: string;
  exit_code?: number;
  seconds?: number;
  ended?: string;
  model?: string;
  words?: number;
  /** The receipt of this job, which its owner signed and we signed too. */
  receipt?: string;
  error?: string;
  /** The market's channel: what stands there is what was paid. */
  channel?: string;
  limit_tx?: string;
  settle_tx?: string;
}
export interface Work {
  work_id: string;
  state: "working" | "finished" | "stopped";
  began: string;
  ended?: string;
  limit_usdc: string;
  paid_usdc: string;
  back_usdc: string;
  parts: Part[];
}
/** What the program needs that does it: private, in the buyer's own folder. */
interface Plan {
  work: Work;
  /** When it last said that it is there. */
  alive: number;
  pid?: number;
  jobs: { question: { task: string; files: { what: string; text: string }[] } | { program: string }; alone?: string; reads: string[]; most: string; maxWords?: number }[];
}

const file = (b: Buyer, id: string) => {
  if (!/^[0-9a-f]{8}$/.test(id)) throw new Error(`There is no work "${id.slice(0, 40)}".`);
  return resolve(b.dir, "work", `${id}.json`);
};
const link = (hash: string) => `${TESTNET.explorer}/tx/${hash}`;

/** Checks all of it and says who does what. Nothing is set aside before this has gone well. */
export async function plan(b: Buyer, asked: WorkAsked): Promise<Plan> {
  if (!Array.isArray(asked.parts) || !asked.parts.length) throw new NotRun("Say who does what: parts is a list, one for each agent.");
  if (asked.parts.length > MOST_PARTS) throw new NotRun(`That is ${asked.parts.length} parts, and the most is ${MOST_PARTS}.`);
  const all = (await b.list()).filter((a) => a.card.state === "online");
  const names = new Set<string>();
  const most = toUnits(asked.usdc);
  const rows = asked.parts.map((p) => {
    const a = p.agent ? pick(all, p.agent) : p.run ? all.find((x) => x.card.runs) : find(p.for ?? p.task ?? "", all.filter((x) => !x.card.runs), agentWords)[0]?.item;
    if (!a && p.run) throw new NotRun(NO_RUNNER);
    if (!a) throw new NotRun(`Nobody who is online fits "${(p.for ?? p.task ?? "").slice(0, 80)}". Nothing was paid.`);
    let name = plainText(String(p.name ?? a.card.id)).slice(0, 40);
    for (let n = 2, first = name; names.has(name); n++) name = `${first} ${n}`;
    for (const r of p.reads ?? []) if (!names.has(r)) throw new NotRun(`${name} can read the parts that stand before it. "${r}" isn't one of them.`);
    names.add(name);
    return { p, a, name };
  });
  const given = rows.reduce((n, { p }) => n + (p.usdc ? toUnits(p.usdc) : 0n), 0n);
  const open = rows.filter(({ p }) => !p.usdc).length;
  if (given > most) throw new NotRun(`The parts together may cost ${fromUnits(given)} USDC, and the limit for all is ${fromUnits(most)}.`);
  const share = open ? (most - given) / BigInt(open) : 0n;
  const status = await b.spender.budget.status();
  const inIt = status.balance;

  const jobs: Plan["jobs"] = [];
  const parts: Part[] = [];
  for (const { p, a, name } of rows) {
    const files = p.send?.length || p.run ? (asked.folder ? pack(asked.folder, p.send?.length ? p.send : undefined).files : p.send?.length ? null : {}) : {};
    if (!files) throw new NotRun(`${name} sends ${p.send!.join(", ")}, but no folder is named.`);
    const price = BigInt(a.card.unitPrice);
    let limit = p.usdc ? toUnits(p.usdc) : share;
    let job: Plan["jobs"][number];
    if (a.card.runs) {
      const program = checkProgram({ files, run: p.run, ...(p.seconds === undefined ? {} : { secs: p.seconds }) }, a.card.runs.limits);
      // it can't cost more than its seconds, so no more is set aside
      if (limit > price * BigInt(program.secs)) limit = price * BigInt(program.secs);
      job = { question: { program: JSON.stringify(program) }, reads: [], most: "" };
    } else {
      if (p.run) throw new NotRun(`${a.card.name} runs no programs. Leave "run" out, or name a Runner.`);
      const texts = Object.entries(files).map(([what, text]) => ({ what, text }));
      if (a.card.edits) {
        if (texts.length > 1 || (!texts.length && !p.task?.trim())) throw new NotRun(`${a.card.name} corrects one text. Send one file, or the text itself as its task.`);
        job = { question: { task: "", files: [] }, alone: texts[0]?.text ?? p.task!, reads: [], most: "" };
      } else {
        if (!p.task?.trim()) throw new NotRun(`Say what ${name} should do: its task.`);
        job = { question: { task: p.task.trim(), files: texts }, reads: p.reads ?? [], most: "", ...(p.max_words ? { maxWords: p.max_words } : {}) };
      }
      const length = compose(job, []).length;
      if (a.card.maxChars && length > a.card.maxChars) throw new NotRun(`${a.card.name} takes up to ${a.card.maxChars.toLocaleString("en-US")} characters; ${name} has ${length.toLocaleString("en-US")}. Send fewer files.`);
    }
    if (limit < price) throw new NotRun(`${a.card.name} costs at least ${fromUnits(price)} USDC, and ${name} may spend ${fromUnits(limit)}.`);
    jobs.push({ ...job, most: String(limit) });
    parts.push({ name, agent: a.id, agent_name: a.card.name, owner: a.owner, state: "waiting", limit_usdc: fromUnits(limit) });
  }
  const sum = jobs.reduce((n, j) => n + BigInt(j.most), 0n);
  if (sum > inIt) throw new NotRun(`This may cost ${fromUnits(sum)} USDC, and there is ${fromUnits(inIt)} in the budget. Nothing was paid.`);
  // Ask before starting any part, so retrying the plan cannot pay earlier parts twice.
  for (const [i, { a }] of rows.entries()) checkRules(status, a, BigInt(jobs[i].most), true);
  if (status.rules && sum + status.spentToday > status.rules.perDay) throw new NotRun("Lower the combined limits to fit today's remaining budget.");
  for (const [i, { a }] of rows.entries()) {
    if (status.rules && BigInt(jobs[i].most) > status.rules.askAbove)
      await b.prepareLimit(a, BigInt(jobs[i].most), partReason(i), false, partKey(jobs, i));
  }
  const work: Work = { work_id: randomBytes(4).toString("hex"), state: "working", began: new Date().toISOString(), limit_usdc: fromUnits(most), paid_usdc: "0", back_usdc: "0", parts };
  return { work, alive: Date.now(), jobs };
}

/** What an agent is asked: the task in our words, and everything else as something to read. */
function compose(j: Plan["jobs"][number], read: { what: string; text: string }[], room = Infinity): string {
  if ("program" in j.question) return j.question.program;
  if (j.alone !== undefined) return j.alone;
  const { task, files } = j.question;
  const texts = [...files, ...read];
  if (!texts.length) return task;
  const all = `${task}\n\n${asData(...texts)}`;
  if (all.length <= room || !read.length) return all;
  // other parts' results give way, from their beginning: a program's last lines say how it ended
  const over = all.length - room;
  const each = Math.ceil(over / read.length) + 40;
  return `${task}\n\n${asData(...files, ...read.map((r) => ({ what: r.what, text: `(cut) ${r.text.slice(each)}` })))}`;
}
/** What the next part gets to read of this one. */
const told = (p: Part) => ({
  what: `What came of "${p.name}", from ${p.agent_name}`,
  text: [p.ended, p.error, p.output ?? p.text].filter(Boolean).join("\n") || "Nothing.",
});

/** The payment of one part. Today that is a limit in the market contract: the words or seconds are paid as they come. */
export interface Paying {
  open: (a: OnlineAgent, most: bigint, work: string, reason: string, context: string) => Promise<Limit>;
  ask: (a: OnlineAgent, l: Limit, question: string, maxWords?: number) => string;
  settle: (l: Limit) => Promise<{ hash: string; paid: string; back: string }>;
}
// PLACE FOR THE STAKE CONTRACT: a job with an owner's stake behind it, and a way to take the money back, is another `Paying`.
// `doWork` takes whichever it is given and knows nothing else about money.
const partReason = (i: number) => `Part ${i + 1} of group work`;
const partKey = (jobs: Plan["jobs"], i: number) => sha256(JSON.stringify([i, jobs]));
const byLimit = (b: Buyer): Paying => ({ open: (a, most, work, reason, context) => b.newLimit(a, most, work, reason, false, context), ask: (a, l, q, w) => b.askOn(a, l, q, w), settle: (l) => b.settle(l) });

/** An owner's server writes two answers at a time for one address (gate.ts there). A third would be turned away, so it waits here. */
const AT_ONCE = 2;
const busy = new Map<string, { n: number; next: (() => void)[] }>();
async function place(url: string): Promise<() => void> {
  const at = busy.get(url) ?? { n: 0, next: [] };
  busy.set(url, at);
  if (at.n >= AT_ONCE) await new Promise<void>((go) => at.next.push(go));
  else at.n++;
  return () => {
    // its server counts an answer until a moment after the last word
    setTimeout(() => (at.next.length ? at.next.shift()!() : at.n--), 300);
  };
}

/** Does the work, in the program that was started for it. */
export async function doWork(b: Buyer, id: string, pay: Paying = byLimit(b), changed: (w: Work) => void = () => {}): Promise<Work> {
  const at = file(b, id);
  const w = readJson<Plan>(at);
  if (!w) throw new Error(`There is no work "${id}".`);
  if (w.pid) throw new Error(`Work ${id} is being done already.`);
  w.pid = process.pid;
  let stop = false;
  const save = () => {
    w.alive = Date.now();
    stop ||= existsSync(`${at}.stop`);
    writeJson(at, w);
    changed(w.work);
  };
  save();
  const beat = setInterval(save, 1000);
  const { parts } = w.work;
  const put = (p: Part, x: Partial<Part>) => (Object.assign(p, x), save());
  const market = b.c.market;
  try {
    const online = await b.list();
    const ended = new Map<string, Promise<void>>();
    let before: Promise<unknown> = Promise.resolve();
    for (const [i, p] of parts.entries()) {
      const j = w.jobs[i];
      const a = pick(online.filter((x) => x.owner === p.owner), p.agent);
      const mine = async (opened: Promise<unknown>) => {
        let l: Limit | undefined;
        let free = () => {};
        try {
          await opened;
          if (stop) return put(p, { state: "stopped" });
          put(p, { state: "paying" });
          l = await pay.open(a, BigInt(j.most), id, partReason(i), partKey(w.jobs, i));
          put(p, { channel: l.channel, limit_tx: l.openTx, state: "waiting" });
        } catch (e) {
          return put(p, { state: "failed", error: (e as Error).message });
        }
        try {
          await Promise.all(j.reads.map((n) => ended.get(n)));
          if (!stop) {
            const read = j.reads.map((n) => told(parts.find((x) => x.name === n)!));
            free = await place(a.url);
            if (stop) throw new Error("stopped");
            const run = pay.ask(a, l, compose(j, read, a.card.maxChars ?? Infinity), j.maxWords);
            put(p, { state: "working" });
            let r: Answer | RunResult;
            for (const t0 = Date.now(); ; ) {
              r = await b.read(run, 400);
              put(p, got(r));
              if (r.state !== "writing" && r.state !== "running") break;
              if (stop || Date.now() - t0 > PART_MS) {
                r = await b.stop(run);
                break;
              }
            }
            put(p, { ...got(r), state: r.state === "finished" ? "done" : r.state === "failed" ? "failed" : "stopped", ...(r.receipt ? { receipt: r.receipt } : {}), ...(r.error ? { error: r.error } : {}) });
          } else put(p, { state: "stopped" });
        } catch (e) {
          put(p, stop ? { state: "stopped" } : { state: "failed", error: (e as Error).message });
        }
        free();
        try {
          const s = await pay.settle(l);
          // what was paid is what the ledger says, not what the agent's owner says
          const ch = await market.channel(BigInt(l.channel));
          if (ch.status !== "Closed") throw new Error("Its limit isn't closed on Stellar yet.");
          put(p, { paid_usdc: fromUnits(ch.settled), back_usdc: fromUnits(ch.refunded), ...(s.hash ? { settle_tx: s.hash } : {}) });
        } catch (e) {
          put(p, { error: [p.error, `The rest of its limit isn't back yet: ${(e as Error).message}`].filter(Boolean).join(" ") });
        }
      };
      // limits are opened one after the other, the work itself is done side by side
      const opening = before;
      const done = mine(opening);
      ended.set(p.name, done);
      before = Promise.race([done, until(() => Boolean(p.channel) || p.state === "failed" || p.state === "stopped")]);
    }
    await Promise.all(ended.values());
  } finally {
    clearInterval(beat);
    for (const p of parts) if (["waiting", "paying", "working"].includes(p.state)) p.state = "failed";
    Object.assign(w.work, sums(parts), { state: stop ? "stopped" : "finished", ended: new Date().toISOString() });
    save();
  }
  return w.work;
}
const until = async (is: () => boolean) => {
  while (!is()) await new Promise((r) => setTimeout(r, 100));
};
const sums = (parts: Part[]) => {
  const sum = (k: "paid_usdc" | "back_usdc") => fromUnits(parts.reduce((n, p) => n + toUnits(p[k] ?? "0"), 0n));
  return { paid_usdc: sum("paid_usdc"), back_usdc: sum("back_usdc") };
};
const got = (r: Answer | RunResult): Partial<Part> =>
  "output" in r
    ? { output: r.output, seconds: r.seconds, ...(r.exit_code === undefined ? {} : { exit_code: r.exit_code }), ...(r.ended ? { ended: r.ended } : {}) }
    : { text: r.text, words: r.words, ...(r.model ? { model: r.model } : {}) };

/** Starts the program that does it: this same file, with `work <id>` behind it. */
export async function giveWork(b: Buyer, asked: WorkAsked): Promise<Work> {
  const w = await plan(b, asked);
  writeJson(file(b, w.work.work_id), w);
  spawn(process.execPath, [process.argv[1], "work", w.work.work_id], { detached: true, stdio: "ignore", env: process.env }).unref();
  return readWork(b, w.work.work_id, 20_000);
}

/** Waits up to `ms` for the end. If the program that did it is gone, its open limits are settled here. */
export async function readWork(b: Buyer, id: string, ms: number) {
  const at = file(b, id);
  const look = () => {
    const w = readJson<Plan>(at);
    if (!w) throw new Error(`There is no work "${id}".`);
    return w;
  };
  let w = look();
  for (const end = Date.now() + ms; w.work.state === "working" && Date.now() < end && Date.now() - w.alive < QUIET_MS; w = look()) await new Promise((r) => setTimeout(r, 300));
  if (w.work.state === "working" && Date.now() - w.alive >= QUIET_MS) await bringBack(b, w, at);
  return shown(w.work);
}
/** The program that did it is gone: what is open is settled. */
async function bringBack(b: Buyer, w: Plan, at: string) {
  for (const p of w.work.parts) {
    if (!["done", "failed", "stopped"].includes(p.state)) Object.assign(p, { state: "failed", error: "The program that did this work ended in the middle." });
    const l = p.channel && !p.settle_tx ? b.limits().find((x) => x.channel === p.channel && !x.closed) : undefined;
    if (l) await b.settle(l).then((s) => Object.assign(p, { paid_usdc: fromUnits(BigInt(s.paid)), back_usdc: fromUnits(BigInt(s.back)), settle_tx: s.hash }), (e: Error) => (p.error += ` ${e.message}`));
  }
  Object.assign(w.work, sums(w.work.parts), { state: "stopped", ended: new Date().toISOString() });
  writeJson(at, w);
}
/** The same work inside this program, for an agent that hires others. What people wrote is gone from this computer when it is settled. */
export async function workHere(b: Buyer, w: Plan, changed: (w: Work) => void, signal: AbortSignal): Promise<Work> {
  const at = file(b, w.work.work_id);
  writeJson(at, w);
  const quit = () => writeJson(`${at}.stop`, {});
  signal.addEventListener("abort", quit, { once: true });
  if (signal.aborted) quit();
  try {
    return await doWork(b, w.work.work_id, undefined, changed);
  } finally {
    signal.removeEventListener("abort", quit);
    forget(at);
  }
}
const forget = (at: string) => [at, `${at}.stop`].forEach((f) => rmSync(f, { force: true }));
/** After a crash: brings back what is still open, before anything new begins. */
export async function settleOld(b: Buyer) {
  for (const { work_id } of works(b, 1000)) {
    const at = file(b, work_id);
    const w = readJson<Plan>(at)!;
    if (w.work.state === "working") await bringBack(b, w, at);
    if (w.work.parts.every((p) => !p.channel || p.settle_tx || b.limits().find((l) => l.channel === p.channel)?.closed)) forget(at);
  }
}
export async function stopWork(b: Buyer, id: string) {
  const at = file(b, id);
  const w = readJson<Plan>(at);
  if (!w) throw new Error(`There is no work "${id}".`);
  // a file of its own: the program that does the work writes the other one all the time
  if (w.work.state === "working") writeJson(`${at}.stop`, {});
  return readWork(b, id, 25_000);
}
/** The last ones, newest first. */
export const works = (b: Buyer, n = 10): Work[] => {
  const dir = resolve(b.dir, "work");
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => /^[0-9a-f]{8}\.json$/.test(f)).map((f) => resolve(dir, f)).sort((x, y) => statSync(y).mtimeMs - statSync(x).mtimeMs).slice(0, n).map((f) => readJson<Plan>(f)!.work);
};

/** With every transaction in one list, once it is over. */
const shown = (w: Work) => ({
  ...w,
  ...(w.state === "working"
    ? {}
    : {
        receipt: {
          paid_usdc: w.paid_usdc,
          back_usdc: w.back_usdc,
          of_usdc: w.limit_usdc,
          transactions: w.parts.flatMap((p) => [
            ...(p.limit_tx ? [{ part: p.name, what: `${p.limit_usdc} USDC set aside for ${p.agent_name}`, link: link(p.limit_tx) }] : []),
            ...(p.settle_tx ? [{ part: p.name, what: `${p.paid_usdc} USDC paid to its owner, ${p.back_usdc} back`, link: link(p.settle_tx) }] : []),
          ]),
        },
      }),
});
