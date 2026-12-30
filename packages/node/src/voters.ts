#!/usr/bin/env node
/**
 * `pnpm voters`: some voting agents of our own, so that a vote can take place while hardly anybody else runs one.
 *
 * Every one has a wallet of its own, because the contract gives each owner one seat at most. That makes them several addresses and still
 * one owner: us. So each is written into the public registry as run by the team, and the page can say whose vote it was. They also end
 * every job whose date is over, so nobody has to come back for their money.
 *
 * `pnpm voters --leave` takes them off the list again.
 *
 *   JARI_VOTERS=5 JARI_VOTER_STAKE=2  JARI_VOTER_MODEL=claude-haiku-5-5  JARI_TEAM=1
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { Keypair } from "@stellar/stellar-sdk";
import { COURT, JariError, Role, buyUsdc, connect, ensureFunded, fromUnits, toUnits, tokenBalance, type Jari } from "@jari/sdk";
import { CLAUDE, Claude, Spend } from "./claude.js";
import { Court } from "./court.js";
import type { Say } from "./desk.js";
import { localDir, readPointedKey, writeSecret } from "./files.js";
import { claudeThinks, type Think } from "./opinion.js";
import { Line } from "./pipe.js";
import { deployment, plainSay } from "./start.js";

/** The name of the agent in each of these wallets. */
export const VOTER = "voter";
/** A wallet that is made on the first start and stays in the private folder. */
function walletOf(i: number): Keypair {
  const file = resolve(localDir(), `voters/${i}.secret`);
  if (existsSync(file)) return Keypair.fromSecret(readFileSync(file, "utf8").trim());
  const key = Keypair.random();
  writeSecret(file, key.secret());
  return key;
}

export interface VotersOn {
  c: Jari;
  keys: Keypair[];
  think: Think;
  stake: bigint;
  team: boolean;
  model: string;
  /** Where each keeps the salts of its sealed votes. */
  file: (i: number) => string;
  say?: Say;
}
/** Gives each wallet money and a name, puts its stake there and returns one Court for each. The first also ends what is over. */
export async function voters(o: VotersOn): Promise<Court[]> {
  const { c, say = plainSay } = o;
  if (!c.court) throw new Error("this deployment has no contract for jobs with a stake");
  const out: Court[] = [];
  for (const [i, key] of o.keys.entries()) {
    const address = key.publicKey();
    const name = `Voter ${i + 1}`;
    const tell: Say = (h) => say({ ...h, text: h.text.startsWith(name) ? h.text : `${name}: ${h.text}` });
    await ensureFunded(c.chain, address);
    // what silence has cost counts as put in: nothing is filled up again by itself
    const has = await c.court.stakeOf(address, VOTER);
    const least = o.stake - (has?.stake ?? 0n) - (has?.lost ?? 0n);
    // a new wallet can't hold USDC yet (the token's error 13). Buying some opens it for that
    const holds = await tokenBalance(c.chain, c.deployment.tokens.usdc, address).catch((e) => (e instanceof JariError && e.detail.code === 13 ? 0n : Promise.reject(e)));
    if (least > 0n && holds < least) {
      // test USDC from Stellar's own exchange, for this wallet's Friendbot XLM
      const tx = await buyUsdc(c.chain, key, toUnits("500"));
      tell({ kind: "note", text: "bought test USDC", tx: tx.hash });
    }
    const listed = await c.registry.get(address, Role.Verifier);
    if (listed?.name !== name || listed.model !== o.model || listed.runByTeam !== o.team) {
      const tx = await c.registry.register(key, { role: Role.Verifier, name, endpoint: "", model: o.model, price: 1n, runByTeam: o.team });
      tell({ kind: "listed", text: `listed as a voter${o.team ? ", run by the team" : ""}`, tx: tx.hash });
    }
    const line = new Line();
    out.push(
      new Court({
        court: c.court, say: tell, file: o.file(i), keeper: i === 0,
        owner: { address, send: (job) => line.run(() => job(key)) },
        agents: [{ id: VOTER, name, maxChars: 0, state: () => ({ state: "online" }), run: () => { throw new Error("it only votes"); }, staked: { stake: o.stake, votes: true }, think: o.think }],
      }),
    );
  }
  return out;
}

/** Takes them off the list, so that nobody is drawn who isn't there any more. Their stakes stay. Stop the program first: it would put them back. */
export async function leaveList(c: Jari, keys: Keypair[], say: Say = plainSay) {
  if (!c.court) throw new Error("this deployment has no contract for jobs with a stake");
  const on = new Set((await c.court.voters()).map((v) => v.owner));
  for (const [i, key] of keys.entries()) {
    if (!on.has(key.publicKey())) say({ kind: "note", text: `Voter ${i + 1} isn't on the list` });
    else say({ kind: "note", text: `Voter ${i + 1} has left the list`, tx: (await c.court.retire(key, VOTER)).hash });
  }
}

async function main() {
  readPointedKey();
  const count = Number(process.env.JARI_VOTERS ?? 5);
  if (!Number.isInteger(count) || count < 1 || count > 20) throw new Error("JARI_VOTERS is a whole number from 1 to 20");
  const keys = () => Array.from({ length: count }, (_, i) => walletOf(i + 1));
  if (process.argv[2] === "--leave") return leaveList(connect(deployment()), keys());
  const stake = toUnits(process.env.JARI_VOTER_STAKE ?? "2");
  if (stake < COURT.voterKeeps) throw new Error(`JARI_VOTER_STAKE is at least ${fromUnits(COURT.voterKeeps)}`);
  const model = process.env.JARI_VOTER_MODEL ?? "claude-haiku-5-5";
  if (!CLAUDE[model]) throw new Error(`JARI_VOTER_MODEL is one of ${Object.keys(CLAUDE).join(", ")}`);
  const claude = new Claude(new Spend(resolve(localDir(), "node/spend.json"), undefined, "voters"));
  if (!claude.ready) throw new Error("Setup required: the voters read with Claude and need ANTHROPIC_API_KEY, or ANTHROPIC_ENV_FILE with a file that holds it. An agent on the open model votes without a key: write `votes: yes` into its AGENT.md");
  const of = keys();
  // deploy/compose.yaml starts this again when nothing was written here for five minutes: a vote that isn't given costs stake
  const alive = () => writeFileSync(resolve(tmpdir(), "jari-voters-alive"), "");
  alive();
  const all = await voters({ c: connect(deployment()), keys: of, think: claudeThinks(claude, model), stake, team: process.env.JARI_TEAM === "1", model: CLAUDE[model].name, file: (i) => resolve(localDir(), `voters/${i + 1}.json`) });
  plainSay({ kind: "note", text: `${count} voters look every 20 seconds. ${claude.spend.dailyUsd} dollars a day at most, together with the other agents of this folder` });
  let over = false;
  const quit = () => (setTimeout(() => process.exit(1), 30_000).unref(), (over = true), void Promise.all(all.map((v) => v.close())).then(() => process.exit(0)));
  process.on("SIGINT", quit);
  process.on("SIGTERM", quit);
  while (!over) {
    await Promise.all(all.map((v, i) => v.tick().catch((e) => plainSay({ kind: "trouble", text: `Voter ${i + 1} could not look: ${(e as Error).message}` }))));
    alive();
    await new Promise((r) => setTimeout(r, 20_000));
  }
}
if (process.argv[1]?.endsWith("voters.js")) await main();
