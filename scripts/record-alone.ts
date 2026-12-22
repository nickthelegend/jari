/**
 * pnpm record:alone: the money comes back when the agent's owner is gone. It takes a little over an hour.
 *
 * A second owner is made in a temporary folder and its server runs as its own process. A new wallet sets a limit, asks,
 * and stops. Then the owner's process is killed and its folder, with the only copy of its key, is deleted: nobody can
 * answer for it again. The wallet starts the contract's wait by itself, and after the hour it takes the money back by
 * itself. Every step and its time are saved in runs/.
 *
 * JARI_HOLD=<file>: wait before the kill until that file is gone (used to open a second limit through the page).
 */
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Keypair } from "@stellar/stellar-sdk";
import { TESTNET, ask, buyUsdc, closeChannel, commitKeyFromSeed, commitPublicKeyHex, connect, countWords, ensureFunded, fromUnits, nodeInfo, toUnits, tokenBalance, type Commitment } from "../packages/sdk/src/index.ts";
import { ROOT } from "./lib.ts";

const WAIT = 3600n;
const DEPOSIT = toUnits("0.10");
const PORT = Number(process.env.JARI_ALONE_PORT ?? 8796);
const url = `http://localhost:${PORT}`;
const c = connect(JSON.parse(readFileSync(`${ROOT}deployments/testnet.json`, "utf8")));
const t0 = Date.now();
const steps: { at: string; what: string; tx?: string }[] = [];
const say = (what: string, tx?: string) => {
  steps.push({ at: new Date().toISOString(), what, ...(tx ? { tx } : {}) });
  console.log(`${new Date().toISOString().slice(11, 19)}Z  ${what}${tx ? `  ${tx}` : ""}`);
};
const nap = (ms: number) => new Promise((r) => setTimeout(r, ms));
const now = () => Math.floor(Date.now() / 1000);

// ---------------------------------------------------------------- an owner who will not come back
const home = mkdtempSync(join(process.env.JARI_ALONE_TMP ?? tmpdir(), "jari-alone-"));
const owner = spawn(process.execPath, [`${ROOT}packages/node/dist/main.js`], {
  env: { ...process.env, JARI_LOCAL_DIR: home, JARI_NODE_PORT: String(PORT), JARI_NODE_URL: "", JARI_PLANS: "off", JARI_NAME: "An owner who leaves" },
  stdio: "ignore",
});
process.once("exit", () => {
  owner.kill("SIGKILL");
  rmSync(home, { recursive: true, force: true });
});
let info = await nodeInfo(url).catch(() => null);
for (let i = 0; !info || info.setup; i++) {
  if (i > 90) throw new Error(`the owner's server never got ready: ${info?.setup ?? "no answer"}`);
  await nap(1000);
  info = await nodeInfo(url).catch(() => null);
}
const agent = info.agents.find((a) => a.state === "online");
if (!agent) throw new Error("no agent is online: add ANTHROPIC_API_KEY to .env, or get the Proofreader's model (pnpm model)");
say(`an owner is online: ${info.owner}, ${agent.name}`);

// ---------------------------------------------------------------- a limit, and an answer stopped halfway
const me = Keypair.random();
await ensureFunded(c.chain, me.publicKey());
const usdc = await buyUsdc(c.chain, me, toUnits(5));
say(`a new wallet: ${me.publicKey()}`, usdc.hash);
const seed = randomBytes(32);
const commitKey = commitKeyFromSeed(seed);
const open = await c.market.openChannel(me, { payee: info.owner, token: TESTNET.usdc.sac, deposit: DEPOSIT, commitKey: commitPublicKeyHex(commitKey), plan: null, pricePerCall: BigInt(agent.unitPrice), refundWait: WAIT });
const channel = BigInt(open.returnValue);
say(`a limit of ${fromUnits(DEPOSIT)} USDC, channel ${channel}`, open.hash);
const text = agent.id === "proofreader" ? "last year me and my brother has open a small bakery near to the station. in the beginning nobody come, honestly we was thinking to close it before the winter." : "function average(list) {\n  let sum = 0;\n  for (let i = 0; i <= list.length; i++) sum += list[i];\n  return sum / list.length;\n}";
let got = "";
const asking = ask({
  url,
  info,
  agent: agent.id,
  text,
  payer: { channel: String(channel), commitKey, unitPrice: BigInt(agent.unitPrice), calls: 0 },
  onEvent: (e) => {
    if (e.type === "text") got += e.delta;
    if (countWords(got) >= 20) asking.stop();
  },
});
const { receipt, signed } = await asking.done;
if (!signed || !receipt.words) throw new Error("nothing was answered, so there is nothing to show");
say(`${receipt.words} words, ${receipt.ending}: signed ${fromUnits(BigInt(signed.cumulative))} USDC`);

// ---------------------------------------------------------------- the owner is gone
if (process.env.JARI_HOLD) while (existsSync(process.env.JARI_HOLD)) await nap(500);
owner.kill("SIGKILL");
await new Promise((r) => (owner.exitCode === null && owner.signalCode === null ? owner.once("exit", r) : r(0)));
rmSync(home, { recursive: true, force: true });
say("the owner's server is killed and its key deleted");
const refused = await closeChannel(url, signed as Commitment).then(() => "", (e: Error) => e.message);
if (!refused) throw new Error("the owner still answered");
say(`asked it for the rest: ${refused}`);

const start = await c.market.closeStart(me, channel);
const from = Number(start.returnValue);
say(`the wait begins; the contract pays from ${new Date(from * 1000).toISOString()}`, start.hash);
const early = await c.market.finalize(me, channel).then(() => "", (e: Error) => e.message);
if (!early) throw new Error("the contract paid back before the hour was over");
say(`tried at once, and the contract refused: ${early}`);

while (now() < from + 8) await nap(Math.min(60_000, Math.max(1000, (from + 8 - now()) * 1000)));
const before = await tokenBalance(c.chain, TESTNET.usdc.sac, me.publicKey());
const fin = await c.market.finalize(me, channel);
const ch = await c.market.channel(channel);
const after = await tokenBalance(c.chain, TESTNET.usdc.sac, me.publicKey());
if (ch.status !== "Closed" || ch.refunded !== DEPOSIT - ch.settled || after - before !== ch.refunded) throw new Error(`the chain says ${ch.status}, back ${fromUnits(ch.refunded)}`);
say(`${fromUnits(ch.refunded)} USDC is back, ${fromUnits(ch.settled)} went to the owner`, fin.hash);

const at = new Date().toISOString();
const file = `runs/alone-${at.replace(/[:.]/g, "-")}.json`;
const data = {
  kind: "jari-alone",
  network: "testnet",
  at,
  note: "Recorded by scripts/record-alone.ts: the owner's process was killed and its key deleted before the wait began. The person signed every step alone.",
  market: c.market.id,
  owner: info.owner,
  payer: me.publicKey(),
  channel: String(channel),
  deposit: String(DEPOSIT),
  signed: signed.cumulative,
  refundWait: Number(WAIT),
  minutes: Math.round((Date.now() - t0) / 60_000),
  settled: String(ch.settled),
  refunded: String(ch.refunded),
  openTx: open.hash,
  closeStartTx: start.hash,
  finalizeTx: fin.hash,
  steps,
};
writeFileSync(`${ROOT}${file}`, `${JSON.stringify(data, null, 1)}\n`);
console.log(`saved ${file}`);
process.exit(0);
