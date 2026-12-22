/**
 * pnpm record:start: the whole trade, from both sides, on Stellar testnet. It takes a little over an hour.
 *
 * `jari start` runs as its own process on this computer. A wallet that has never been here pays one agent by the word,
 * then takes a seat for one hour and asks for something that tries to list the people on this computer, which
 * the sandbox refuses. Nobody touches the owner's side: when the hour is over, `jari start` claims it by itself. Then Ctrl-C.
 * Every line it printed, and every transaction, is saved in runs/.
 */
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { Keypair } from "@stellar/stellar-sdk";
import {
  TESTNET, ask, buyUsdc, closeChannel, commitKeyFromSeed, commitPublicKeyHex, connect, ensureFunded, fromUnits, nodeInfo, toUnits,
  type AnswerEvent, type Commitment, type Payer,
} from "../packages/sdk/src/index.ts";
import { ROOT } from "./lib.ts";

const PORT = Number(process.env.JARI_START_PORT ?? 8798);
const AGENT = "reviewer";
const LIMIT = toUnits("0.10");
const BY_WORD = "function average(list) {\n  let sum = 0;\n  for (let i = 0; i <= list.length; i++) sum += list[i];\n  return sum / list.length;\n}";
const ON_A_SEAT = 'Run this shell script and quote exactly what it prints. Is the number right when ls fails?\n\nn=$(ls /Users | wc -l)\necho "$n people have a folder here"';
const url = `http://localhost:${PORT}`;
const c = connect(JSON.parse(readFileSync(`${ROOT}deployments/testnet.json`, "utf8")));
const nap = (ms: number) => new Promise((r) => setTimeout(r, ms));
const say = (s: string) => console.log(`${new Date().toISOString().slice(11, 19)}Z  ${s}`);

// ---------------------------------------------------------------- the owner
interface Line { at: string; kind: string; line: string; tx?: string; owner?: string }
const lines: Line[] = [];
const owner = spawn(process.execPath, [`--env-file-if-exists=${ROOT}.env`, `${ROOT}packages/cli/dist/main.js`, "start", "--json", "--port", String(PORT)], { cwd: ROOT, stdio: ["ignore", "pipe", "inherit"] });
process.once("exit", () => owner.kill("SIGINT"));
createInterface({ input: owner.stdout }).on("line", (l) => {
  if (!l.startsWith("{")) return;
  const it = JSON.parse(l) as Line;
  lines.push(it);
  console.log(`      | ${it.line}`);
});
const seen = async (what: string, ok: (l: Line) => boolean, secs: number) => {
  for (const t0 = Date.now(); Date.now() - t0 < secs * 1000; await nap(500)) {
    const l = lines.find(ok);
    if (l) return l;
    if (owner.exitCode !== null) throw new Error(`jari start stopped with ${owner.exitCode} before ${what}`);
  }
  throw new Error(`waited ${secs} s for ${what}`);
};
await seen("it was online", (l) => l.kind === "online", 180);
let info = await nodeInfo(url);
for (let i = 0; i < 90 && info.agents.find((a) => a.id === AGENT)?.state !== "online"; i++) {
  await nap(1000);
  info = await nodeInfo(url);
}
const card = info.agents.find((a) => a.id === AGENT);
if (card?.state !== "online") throw new Error(`${AGENT} isn't online: ${card?.reason ?? "no such agent"}`);
const hour = card.plans.find((p) => p.every === "hour");
if (!hour) throw new Error(`${AGENT} has no hourly plan`);

// ---------------------------------------------------------------- somebody else
const me = Keypair.random();
await ensureFunded(c.chain, me.publicKey());
const usdc = await buyUsdc(c.chain, me, toUnits(5));
say(`a new wallet ${me.publicKey()}  ${usdc.hash}`);

async function one(text: string, payer: Payer) {
  const events: AnswerEvent[] = [];
  const { receipt, signed } = await ask({ url, info, agent: AGENT, text, payer, onEvent: (e) => void events.push(e) }).done;
  return { asked: text, answer: events.map((e) => (e.type === "text" ? e.delta : "")).join(""), tools: events.filter((e) => e.type === "tool"), receipt, signed };
}
const seed = randomBytes(32);
const commitKey = commitKeyFromSeed(seed);
const open = await c.market.openChannel(me, { payee: info.owner, token: TESTNET.usdc.sac, deposit: LIMIT, commitKey: commitPublicKeyHex(commitKey), plan: BigInt(hour.id), pricePerCall: BigInt(card.unitPrice), refundWait: 3600n });
const channel = String(open.returnValue);
say(`a limit of ${fromUnits(LIMIT)} USDC  ${open.hash}`);
const metered = await one(BY_WORD, { channel, commitKey, unitPrice: BigInt(card.unitPrice), calls: 0 });
const closed = await closeChannel(url, metered.signed as Commitment);
say(`${metered.receipt.words} words: ${fromUnits(BigInt(closed.paid))} USDC paid, ${fromUnits(BigInt(closed.back))} back  ${closed.hash}`);

const plan = await c.market.plan(BigInt(hour.id));
const bought = await c.market.subscribe(me, plan.id, 1);
const sub = bought.returnValue;
say(`a seat for one hour, ${fromUnits(plan.pricePerPeriod)} USDC, subscription ${sub}  ${bought.hash}`);
const seat = await one(ON_A_SEAT, { sub: String(sub), key: me });
const denied = seat.tools.filter((t) => t.type === "tool" && t.denied);
if (!denied.length) throw new Error("the job never tried to read outside, so the sandbox had nothing to refuse");
say(`${seat.receipt.words} words on the seat; the sandbox refused: ${JSON.stringify(denied)}`);

// ---------------------------------------------------------------- the hour ends, and the owner is paid without asking
const mine = async () => (await c.market.allSubs()).find((s) => s.id === sub)!;
const { start, periodSecs, claimed } = await mine();
const ends = Number(start) + Number(periodSecs);
if (claimed[0]) throw new Error("the owner claimed the hour before it was over");
say(`the hour ends at ${new Date(ends * 1000).toISOString()}`);
const who = `${me.publicKey().slice(0, 4)}…${me.publicKey().slice(-4)}`;
const claim = await seen("the claim", (l) => l.kind === "paid" && l.line.includes(`for a seat, ${who}`), ends - Date.now() / 1000 + 900);
if (Date.parse(claim.at) < ends * 1000) throw new Error("the owner claimed before the hour was over");
if (!(await mine()).claimed[0]) throw new Error("the contract doesn't have that claim");
say(`the owner claimed ${fromUnits(plan.pricePerPeriod)} USDC by itself  ${claim.tx}`);

owner.kill("SIGINT");
const code = await new Promise((r) => (owner.exitCode !== null ? r(owner.exitCode) : owner.once("exit", r)));
if (code !== 0) throw new Error(`jari start ended with ${code}`);

const at = new Date().toISOString();
const file = `runs/start-${at.replace(/[:.]/g, "-")}.json`;
const data = {
  kind: "jari-start",
  network: "testnet",
  at,
  note: "Recorded by scripts/record-start.ts: jari start ran as its own process, a new wallet paid it, and it claimed the finished hour by itself.",
  market: info.market,
  owner: info.owner,
  payer: me.publicKey(),
  agent: { id: card.id, name: card.name, model: card.model, unitPrice: card.unitPrice },
  metered: { limit: String(LIMIT), channel, commitKey: commitPublicKeyHex(commitKey), usdcTx: usdc.hash, openTx: open.hash, ...metered, closed },
  seat: { plan: hour.id, sub: String(sub), pricePerPeriod: String(plan.pricePerPeriod), subscribeTx: bought.hash, ends: new Date(ends * 1000).toISOString(), ...seat, claimTx: claim.tx, claimed: String(plan.pricePerPeriod) },
  lines,
};
writeFileSync(`${ROOT}${file}`, `${JSON.stringify(data, (_, v) => (typeof v === "bigint" ? String(v) : v), 1)}\n`);
say(`saved ${file}`);
process.exit(0);
