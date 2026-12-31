/** Puts the pieces together and keeps them running. The `jari` command and the tests use this. */
import { readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { resolve } from "node:path";
import { buyUsdc, checkCall, connect, TESTNET, toUnits, tokenBalance, type Deployment, type Jari } from "@jari/sdk";
import { findAgents, makeAgent, type Agent } from "./agents.js";
import { Calls } from "./calls.js";
import { Claude, Spend } from "./claude.js";
import { Court } from "./court.js";
import { Desk, type Say } from "./desk.js";
import type { Hirer } from "./foreman.js";
import { GoneError, occupy } from "./home.js";
import { REPO, localDir, readPointedKey, writeSecret } from "./files.js";
import { LocalModel } from "./local-model.js";
import { Owner, ownerKey } from "./owner.js";
import { Runner } from "./runner.js";
import { Proofreader } from "./proofread.js";
import { serve } from "./server.js";
import { SettlementStore } from "./settlements.js";
import { Waits } from "./waits.js";
import { WEIGHTS, Weights } from "./weights.js";

export interface StartOptions {
  /** Agent folders, or folders of them. Default: the ones that come with Jari. */
  agents?: string[];
  /** 0 picks a free one. */
  port?: number;
  name?: string;
  /** Where others reach this server. With one, the owner is put in the public registry; without, only this computer can ask. */
  url?: string;
  runByTeam?: boolean;
  /** Sell answers by the word only, and list no plans (JARI_PLANS=off). */
  wordOnly?: boolean;
  /** The agent of which one place in a split always waits, paid by the owner (JARI_WAITS). Default: none. */
  waits?: string;
  /** false keeps this owner out of the public registry (tests). */
  listed?: boolean;
  /** Fetches the open model (1.28 GB) if an agent needs it and it isn't here. */
  getModel?: boolean;
  say?: Say;
  /** Makes the purse of an agent that hires others. Without it that agent is offline. */
  purse?: (c: Jari, agent: string) => Hirer;
}
export const deployment = () => JSON.parse(readFileSync(process.env.JARI_DEPLOYMENT ?? resolve(REPO, "deployments/testnet.json"), "utf8")) as Deployment;
export const plainSay: Say = (h) => console.log(`${new Date().toTimeString().slice(0, 8)}  ${h.text}${h.tx ? `  tx ${h.tx}` : ""}`);

export async function start(o: StartOptions = {}) {
  const say = o.say ?? plainSay;
  readPointedKey();
  const free = await occupy();
  try {
    return await open(o, say, free);
  } catch (e) {
    free();
    throw e;
  }
}
async function open(o: StartOptions, say: Say, free: () => void) {
  const c = connect(deployment());
  c.chain.onTopUp = (i, of) => say({ kind: "note", text: `Getting more test XLM${of > 1 ? `, ${i} of ${of}` : ""}` });
  const weights = new Weights();
  const local = new LocalModel(weights);
  const proof = new Proofreader(local);
  const claude = new Claude(new Spend(resolve(localDir(), "node/spend.json")));
  const runner = new Runner();
  const agents: Agent[] = findAgents(o.agents ?? [resolve(REPO, "agents")]).map((f) => makeAgent(f, { local, proof, claude, runner, ...(o.purse ? { hirer: { purse: (id: string) => o.purse!(c, id), owner: () => ownerKey().publicKey() } } : {}) })).filter((a) => !a.runs || runner.possible);
  await Promise.all(agents.map((a) => a.look?.()));
  if (o.getModel && agents.some((a) => a.model.id === WEIGHTS.id)) void weights.settled().then(() => weights.get()).then(() => say(weights.state === "ready" ? { kind: "note", text: `${WEIGHTS.name} is here` } : { kind: "trouble", text: `the model didn't arrive: ${weights.error}` }));
  const port = o.port ?? Number(process.env.JARI_NODE_PORT ?? 8790);
  const where = { name: o.name ?? process.env.JARI_NAME ?? "Jari", endpoint: (o.url ?? process.env.JARI_NODE_URL ?? "").replace(/\/$/, ""), runByTeam: o.runByTeam ?? process.env.JARI_TEAM === "1", wordOnly: o.wordOnly ?? process.env.JARI_PLANS === "off", say };
  const owner = new Owner(c, ownerKey(), where);
  await owner.home.look().catch((e) => {
    if (e instanceof GoneError) throw e;
  });
  const calls = c.record && agents.some((a) => a.trades) ? new Calls(owner.address, (m) => checkCall(c.chain, m)) : undefined;
  const desk = new Desk(c, owner, agents, say, undefined, calls);
  const waiting = o.waits ?? process.env.JARI_WAITS;
  const waits = agents.filter((a) => a.id === waiting && c.split).map((a) => new Waits(c.split!, owner, a, say))[0];
  if (waiting && !waits) say({ kind: "trouble", text: `JARI_WAITS=${waiting}: ${c.split ? "there is no such agent here" : "this deployment has no split contract"}` });
  const court = c.court && Court.wanted(agents) ? new Court({ court: c.court, owner, agents, say, file: resolve(localDir(), "node/court.json"), buy: (needs) => buyFor(c, owner, needs) }) : undefined;
  if (!c.court && Court.wanted(agents)) say({ kind: "trouble", text: "AGENT.md names a stake, and this deployment has no contract for it" });
  const settlements = where.runByTeam && c.chain.net.passphrase === TESTNET.passphrase ? new SettlementStore(c, say) : undefined;
  const server = serve(desk, weights, undefined, settlements);
  await new Promise<void>((ok, no) => server.once("error", no).listen(port, process.env.JARI_NODE_HOST ?? "127.0.0.1", ok));
  const here = `http://localhost:${(server.address() as AddressInfo).port}`;
  const outside = Boolean(where.endpoint);
  where.endpoint ||= here;
  // another program can hold the same port on this computer's other address, and would get the questions
  const mine = await fetch(`${here}/health`, { signal: AbortSignal.timeout(8000) }).then((r) => r.json() as Promise<{ owner?: string }>, () => null);
  if (mine?.owner !== owner.address) {
    await new Promise((r) => server.close(r));
    throw new Error(`${here} answers, but it's another program. Pick another port with --port.`);
  }
  // where the trading agents find it: `pnpm start` takes another port when 8790 is busy
  writeSecret(resolve(localDir(), "node/port"), String((server.address() as AddressInfo).port));

  let over = false;
  let leave!: (why: string) => void;
  const gone = new Promise<string>((r) => (leave = r));
  /** Account, listing and plans; a testnet hiccup is said and tried again. */
  const setUp = (async () => {
    for (let wait = 10_000; !over; wait = Math.min(wait * 2, 300_000)) {
      try {
        await owner.open();
        if (o.listed ?? outside) await owner.list(agents);
        // An agent that can't work yet isn't put on sale: a plan stays on Stellar for good, and others would see an agent that never answers.
        // One whose model comes later goes up then, below.
        if (!where.wordOnly) for (const a of agents) if (a.here() && a.state().state === "online") await owner.sell(a);
        return true;
      } catch (e) {
        if (e instanceof GoneError) {
          leave(e.message);
          return false;
        }
        say({ kind: "trouble", text: `Stellar testnet: ${(e as Error).message}. Trying again in ${wait / 1000} s.` });
        await new Promise((r) => setTimeout(r, wait).unref());
      }
    }
    return false;
  })();
  /** What an agent needs on Stellar for itself. If that fails, the others go on, and it is tried again. */
  const opened = new Set<Agent>();
  let opening = false;
  const openUp = async () => {
    if (opening) return;
    opening = true;
    for (const a of agents) {
      if (!a.open || opened.has(a)) continue;
      const note = (text: string, tx?: string) => say({ kind: "note", text: `${a.name}: ${text}`, ...(tx ? { tx } : {}) });
      await a.open(here, note).then((done) => done && opened.add(a), (e: Error) => say({ kind: "trouble", text: `${a.name} can't work yet: ${e.message}` }));
    }
    opening = false;
  };
  let ready = false;
  void setUp.then((ok) => {
    ready = ok;
    if (ok) void openUp();
  });
  let ticking = false;
  let judging = false;
  const timer = setInterval(async () => {
    if (ticking) return;
    ticking = true;
    if (!owner.setup && !(await owner.home.still().catch(() => true))) {
      owner.setup = "Its wallet runs somewhere else now";
      return leave(await owner.home.look().then(() => owner.setup!, (e: Error) => e.message));
    }
    await runner.look();
    if (ready) void openUp();
    await desk.tick().catch((e) => say({ kind: "trouble", text: `could not read the chain: ${(e as Error).message}` }));
    // a model that was switched on after the start: its plans go up now
    if (!where.wordOnly && !owner.setup) for (const a of agents) if (a.state().state === "online" && !owner.plans(a.id).week) await owner.sell(a).catch((e) => say({ kind: "trouble", text: `${a.name} isn't on sale yet: ${(e as Error).message}` }));
    // a vote takes its time to think, and nobody else should wait for that
    if (court && !owner.setup && !judging) {
      judging = true;
      void court.tick().catch((e) => say({ kind: "trouble", text: `could not look for staked jobs: ${(e as Error).message}` })).finally(() => (judging = false));
    }
    if (waits && !owner.setup) void waits.keep(() => desk.room(waits.agent));
    ticking = false;
  }, 30_000);
  void desk.tick().catch(() => {});

  return {
    c,
    desk,
    owner,
    agents,
    weights,
    claude,
    proof,
    server,
    here,
    /** Others can reach it. */
    open: outside,
    /** Resolves with the reason when this wallet started somewhere else: stop at once, and don't send anything more. */
    gone,
    setUp,
    port: (server.address() as AddressInfo).port,
    stop: async () => {
      over = true;
      clearInterval(timer);
      server.closeAllConnections();
      await new Promise((r) => server.close(r));
      await court?.close();
      await local.unload();
      if (!owner.setup) await owner.home.leave().catch(() => {});
      free();
    },
  };
}

/** Test USDC for a stake, from Stellar's own test exchange and the wallet's XLM, like everybody's here. null: the wallet has enough. */
export async function buyFor(c: Jari, owner: Pick<Owner, "address" | "send">, needs: bigint) {
  if ((await tokenBalance(c.chain, c.deployment.tokens.usdc, owner.address)) >= needs) return null;
  const xlm = needs * 12n;
  return owner.send((k) => buyUsdc(c.chain, k, xlm > toUnits(20) ? xlm : toUnits(20)));
}
