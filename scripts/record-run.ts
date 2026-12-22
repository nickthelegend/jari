/**
 * pnpm record: one whole visit by a person who has never been here, on Stellar testnet, against the agents that are
 * running now (`pnpm agents`). A new wallet sets a limit, asks, stops halfway and takes the rest back; then it takes a
 * seat for three hours, asks, stops, and cancels the two hours that haven't begun. Everything that arrived is saved
 * with its time in runs/, and the front page plays that file back.
 *
 *   pnpm record [agent] [words before Stop]
 */
import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { Keypair } from "@stellar/stellar-sdk";
import {
  TESTNET, ask, buyUsdc, closeChannel, commitKeyFromSeed, commitPublicKeyHex, connect, countWords, ensureFunded, fromUnits, nodeInfo, toUnits,
  type AnswerEvent, type Commitment, type Payer,
} from "../packages/sdk/src/index.ts";
import { ROOT } from "./lib.ts";

const [agent = "proofreader", words = "60"] = process.argv.slice(2);
const url = process.env.JARI_NODE ?? "http://localhost:8790";
const LIMIT = "0.10";
const HOURS = 3;
const TEXTS: Record<string, [string, string]> = {
  proofreader: [
    `last year me and my brother has open a small bakery near to the station. in the beginning nobody come, honestly we was thinking to close it before the winter. then one morning a lady buy twelve croissant for her office and the next day she come back with her boss.

now we are sell out before 9 every day and i still not believe it. my brother wake up at 3 and i am there at 4, its hard but we is happy. the only problem are the oven, it is very old and it make a strange noise since monday.

if you comes to the station please say hello to us. we has coffee too, and on friday there is always some cinnamon rolls who my mother make at home. she dont want to tell us the recipe.`,
    "hi mina, thank you for the invite but me and jun is working late on friday. can we come at 9 instead of 7? we will brings the cake.",
  ],
  watcher: ["https://github.com/stellar/stellar-core/releases", "https://stellar.org/blog"],
  reviewer: [
    "https://github.com/nickthelegend/nick-skills",
    "function average(list) {\n  let sum = 0;\n  for (let i = 0; i <= list.length; i++) sum += list[i];\n  return sum / list.length;\n}",
  ],
};

const c = connect(JSON.parse(readFileSync(`${ROOT}deployments/testnet.json`, "utf8")));
const info = await nodeInfo(url).catch(() => {
  throw new Error(`No agents answer at ${url}. Start them first: pnpm agents`);
});
const card = info.agents.find((a) => a.id === agent);
if (!card || card.state !== "online") throw new Error(`${agent} isn't online: ${card?.reason ?? card?.state ?? "no such agent"}`);
const hour = card.plans.find((p) => p.every === "hour");
if (!hour) throw new Error(`${agent} has no hourly plan yet`);

const say = (s: string) => console.log(s);
const me = Keypair.random();
await ensureFunded(c.chain, me.publicKey());
const usdc = await buyUsdc(c.chain, me, toUnits(20));
say(`new wallet ${me.publicKey()}\n  test USDC          ${usdc.hash}`);

// ---------------------------------------------------------------- by the word, stopped halfway
const deposit = toUnits(LIMIT);
const seed = randomBytes(32);
const commitKey = commitKeyFromSeed(seed);
const open = await c.market.openChannel(me, { payee: info.owner, token: TESTNET.usdc.sac, deposit, commitKey: commitPublicKeyHex(commitKey), plan: null, pricePerCall: BigInt(card.unitPrice), refundWait: 3600n });
const channel = String(open.returnValue);
say(`  limit ${LIMIT} USDC      ${open.hash}  channel ${channel}`);

type Timed = [number, AnswerEvent | { type: "signed"; calls: number } | { type: "stop" }];
async function one(text: string, payer: Payer, stopAt: number) {
  const events: Timed[] = [];
  const t0 = performance.now();
  const note = (e: Timed[1]) => events.push([Math.round(performance.now() - t0), e]);
  let got = "";
  let stopped = false;
  const asking = ask({
    url,
    info,
    agent,
    text,
    payer,
    onSigned: (s) => note({ type: "signed", calls: s.calls }),
    onEvent: (e) => {
      if (stopped && e.type !== "done" && e.type !== "owed") return;
      note(e);
      if (e.type === "text") got += e.delta;
      if (stopAt && !stopped && countWords(got) >= stopAt) {
        stopped = true;
        note({ type: "stop" });
        asking.stop();
      }
    },
  });
  const { receipt, signed } = await asking.done;
  return { asked: text, events, receipt, signed };
}
const [long, short] = TEXTS[agent];
const metered = await one(long, { channel, commitKey, unitPrice: BigInt(card.unitPrice), calls: 0 }, Number(words));
say(`  ${metered.receipt.ending} after ${metered.receipt.words} words: signed ${fromUnits(BigInt(metered.signed!.cumulative))} USDC`);
const closed = await closeChannel(url, metered.signed as Commitment);
say(`  settled            ${closed.hash}  paid ${fromUnits(BigInt(closed.paid))}, back ${fromUnits(BigInt(closed.back))}`);
const onChain = await c.market.channel(BigInt(channel));
if (onChain.status !== "Closed" || String(onChain.settled) !== metered.signed!.cumulative || onChain.settled + onChain.refunded !== deposit) throw new Error("the chain doesn't agree with what was signed");

// ---------------------------------------------------------------- by the hour, cancelled in the first hour
const plan = await c.market.plan(BigInt(hour.id));
if (plan.provider !== info.owner) throw new Error("that plan belongs to somebody else");
const sub = await c.market.subscribe(me, plan.id, HOURS);
const id = String(sub.returnValue);
say(`  ${HOURS} hours, ${fromUnits(plan.pricePerPeriod * BigInt(HOURS))} USDC  ${sub.hash}  subscription ${id}`);
const whole = await one(short, { sub: id, key: me }, 0);
say(`  ${whole.receipt.ending}: ${whole.receipt.words} words on the plan`);
const cut = await one(long, { sub: id, key: me }, 20);
say(`  ${cut.receipt.ending} after ${cut.receipt.words} words on the plan`);
const cancel = await c.market.cancelSub(me, BigInt(id));
say(`  cancelled          ${cancel.hash}  back ${fromUnits(cancel.returnValue)}`);
if (cancel.returnValue !== plan.pricePerPeriod * BigInt(HOURS - 1)) throw new Error("the contract gave back something else than the hours that hadn't begun");

const at = new Date().toISOString();
const file = `runs/ask-${at.replace(/[:.]/g, "-")}.json`;
writeFileSync(
  `${ROOT}${file}`,
  `${JSON.stringify(
    {
      kind: "jari-ask",
      network: "testnet",
      at,
      note: "Recorded by scripts/record-run.ts: a new wallet, real agents, real testnet USDC. Event times are milliseconds after the question was sent.",
      market: info.market,
      owner: info.owner,
      payer: me.publicKey(),
      agent: { id: card.id, name: card.name, model: card.model, unitPrice: card.unitPrice, edits: card.edits },
      metered: { limit: String(deposit), channel, commitKey: commitPublicKeyHex(commitKey), usdcTx: usdc.hash, openTx: open.hash, ...metered, closed },
      seat: { plan: hour.id, periods: HOURS, pricePerPeriod: String(plan.pricePerPeriod), sub: id, subscribeTx: sub.hash, finished: whole, stopped: cut, cancelTx: cancel.hash, back: String(cancel.returnValue) },
    },
    null,
    1,
  )}\n`,
);
say(`saved ${file}`);
process.exit(0);
