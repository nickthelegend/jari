/** Puts the pieces together: the owner's wallet, the record contract, the agents, and one folder for each of them. */
import { existsSync, readFileSync, writeSync } from "node:fs";
import { resolve } from "node:path";
import { Keypair } from "@stellar/stellar-sdk";
import { connect, type Deployment } from "@jari/sdk";
import { deployment, isHome, localDir, occupy, planIds } from "@jari/node";
import { Prices } from "./prices.js";
import { AGENTS, type Agent } from "./rules.js";
import { Store } from "./store.js";
import { callsUrl, post, tell } from "./tell.js";
import { Trader } from "./trader.js";

const LOOK_MS = 20_000;

export interface StartOptions {
  /** Names from rules.ts. Default: all that aren't marked off. */
  names?: string[];
  dir?: string;
  deployment?: Deployment;
  /** The agents that can be rented with "No gain, no rent". Default: the ones JARI_GAIN names. */
  gain?: string[];
  /** Where the owner's server takes calls. */
  url?: string;
  say?: (text: string, tx?: string) => void;
}
/**
 * A line in the log. When the disk is full the line is lost and the next one is tried again: a log must never end a
 * program that has calls to open, and `console.log` stays silent for good after one failed write.
 */
export function plainSay(text: string, tx?: string) {
  try {
    writeSync(1, `${new Date().toISOString().slice(0, 19)}Z  ${text}${tx ? `  tx ${tx}` : ""}\n`);
  } catch {
    /* nowhere left to say it */
  }
}

/** The owner's wallet, the one the server uses. It is never made here. */
export function ownerOf(dir: string): Keypair {
  const f = resolve(dir, "node/owner.secret");
  if (!existsSync(f)) throw new Error(`There is no owner's wallet in ${dir} yet. Start the agents' server once, it makes one: pnpm agents`);
  return Keypair.fromSecret(readFileSync(f, "utf8").trim());
}

export async function start(o: StartOptions = {}) {
  const dir = o.dir ?? localDir();
  const d = o.deployment ?? deployment();
  const say = o.say ?? plainSay;
  const { chain, record, bond, market, gain } = connect(d);
  if (!record || !d.contracts.record) throw new Error("this deployment has no record contract");
  const agents = (o.names?.length ? o.names : AGENTS.filter((a) => !a.off).map((a) => a.name)).map((n) => AGENTS.find((a) => a.name === n) ?? unknown(n));
  for (const a of agents) if (a.needs && !process.env[a.needs]) throw new Error(`Setup required: ${a.name} needs ${a.needs}. Nothing was started.`);
  for (const a of agents) if (a.stake && !bond) throw new Error(`${a.name} has money behind its calls, and this deployment has no contract for that. Nothing was started.`);
  const offered = o.gain ?? (process.env.JARI_GAIN ?? "").split(/\s+/).filter(Boolean);
  for (const n of offered) if (!AGENTS.find((a) => a.name === n)?.gain) throw new Error(`JARI_GAIN names ${n}, and rules.ts says no price for it. Nothing was started.`);
  if (offered.length && !gain) throw new Error("this deployment has no contract for \"No gain, no rent\". Nothing was started.");
  const owner = ownerOf(dir);
  const address = owner.publicKey();
  const prices = new Prices(chain, d.contracts.record.feed);

  let over = false;
  let wake: () => void = () => {};
  const asleep = new Set<() => void>();
  const pause = () =>
    new Promise<void>((r) => {
      const go = () => (clearTimeout(t), asleep.delete(go), r());
      const t = setTimeout(go, over ? 0 : LOOK_MS);
      asleep.add(go);
    });
  wake = () => asleep.forEach((go) => go());

  /** Until it is told to stop, or the work is done. Trouble is said once and tried again. */
  async function keepAt(name: string, job: () => Promise<boolean>) {
    for (let last = ""; !over; await pause()) {
      try {
        if (!(await job())) return;
        last = "";
      } catch (e) {
        const why = (e as Error).message;
        if (why !== last) say(`${name}  trouble: ${why}`);
        last = why;
      }
    }
  }
  const run = async (agent: Agent) => {
    const store = new Store(resolve(dir, "trader", agent.name));
    const free = await occupy(store.dir);
    const say1 = (text: string, tx?: string) => say(`${agent.name}  ${text}`, tx);
    const t = new Trader(agent, {
      record, prices, store, owner: address, isHome: () => isHome(chain, address, dir), say: say1,
      ...(bond && { bond: { client: bond, market, owner, token: d.tokens.usdc, plans: () => Object.values(planIds(agent.name, dir)).map(BigInt) } }),
      ...(gain && { gain: { client: gain, owner, off: !offered.includes(agent.name) } }),
    });
    let done = false;
    try {
      const telling = keepAt(agent.name, async () => {
        const a = await tell(store, (m) => post(m, dir, o.url ?? callsUrl(dir)), say1);
        if (a?.is === "later" && !done) throw new Error(`a call waits for the renters: ${a.why}`);
        return !done;
      });
      await keepAt(agent.name, async () => {
        if (!(await t.find()) && (await isHome(chain, address, dir))) await t.open(owner);
        return false;
      });
      await keepAt(agent.name, () => t.step());
      done = true;
      wake();
      await telling;
      if (!over) say1("nothing left to do on this computer");
    } finally {
      free();
    }
  };
  const all = Promise.all(agents.map(run)).then(() => {});
  return {
    owner: address,
    agents: agents.map((a) => a.name),
    all,
    /** Lets a step that is under way finish. */
    stop: async () => {
      over = true;
      wake();
      await all;
    },
  };
}
function unknown(name: string): never {
  throw new Error(`there is no agent called ${name}. There are: ${AGENTS.map((a) => a.name).join(", ")}`);
}
