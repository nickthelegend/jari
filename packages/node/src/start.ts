/** Puts the pieces together and keeps them running. `main.ts` is the command; tests use this directly. */
import type { AddressInfo } from "node:net";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { connect, type Deployment } from "@jari/sdk";
import { jariAgents, type Agent } from "./agents.js";
import { Desk } from "./desk.js";
import { REPO, localDir, readPointedKey } from "./files.js";
import { Haiku, Spend } from "./haiku.js";
import { Owner, ownerKey } from "./owner.js";
import { LocalModel } from "./local-model.js";
import { Proofreader } from "./proofread.js";
import { serve } from "./server.js";
import { SIZE_LINE, WEIGHTS, Weights } from "./weights.js";

export interface StartOptions {
  port?: number;
  name?: string;
  /** Where others reach this server. With one, the owner is put in the public registry; without, only this computer can ask. */
  url?: string;
  runByTeam?: boolean;
  /** Sell answers by the word only, and list no plans (JARI_PLANS=off). */
  wordOnly?: boolean;
  /** false keeps this owner out of the public registry (tests). */
  listed?: boolean;
  log?: (s: string) => void;
}

export async function start(o: StartOptions = {}) {
  const log = o.log ?? ((s: string) => console.log(`${new Date().toTimeString().slice(0, 8)}  ${s}`));
  readPointedKey();
  const c = connect(JSON.parse(readFileSync(process.env.JARI_DEPLOYMENT ?? resolve(REPO, "deployments/testnet.json"), "utf8")) as Deployment);
  const weights = new Weights();
  const proof = new Proofreader(new LocalModel(weights));
  const haiku = new Haiku(new Spend(resolve(localDir(), "node/spend.json")));
  const agents: Agent[] = jariAgents(proof, haiku);
  const port = o.port ?? Number(process.env.JARI_NODE_PORT ?? 8790);
  const where = { name: o.name ?? process.env.JARI_NAME ?? "Jari", endpoint: (o.url ?? process.env.JARI_NODE_URL ?? "").replace(/\/$/, ""), runByTeam: o.runByTeam ?? process.env.JARI_TEAM === "1", wordOnly: o.wordOnly ?? process.env.JARI_PLANS === "off", log };
  const owner = new Owner(c, ownerKey(), where);
  const desk = new Desk(c, owner, agents, log);
  const server = serve(desk, weights);
  await new Promise<void>((ok, no) => server.once("error", no).listen(port, process.env.JARI_NODE_HOST ?? "127.0.0.1", ok));
  const here = `http://localhost:${(server.address() as AddressInfo).port}`;
  const open = Boolean(where.endpoint);
  where.endpoint ||= here;
  log(`your agents answer at ${here}, paid to ${owner.address}`);
  if (weights.state === "missing") log(`the Proofreader needs its model first: ${WEIGHTS.name}, ${SIZE_LINE}. Get it from the app's page or run: pnpm model`);
  if (!haiku.ready) log("the Page watcher and the Code reviewer are offline: no ANTHROPIC_API_KEY in .env");
  if (!open) log("only this computer can reach them. Set JARI_NODE_URL to the address others can use, and they are listed in the registry");

  let over = false;
  /** Account, listing and plans; a testnet hiccup is said and tried again. */
  const setUp = (async () => {
    for (let wait = 10_000; !over; wait = Math.min(wait * 2, 300_000)) {
      try {
        await owner.open();
        if (o.listed ?? open) await owner.list(agents);
        if (!where.wordOnly) for (const a of agents) if (a.state().state === "online" || a.id === agents[0].id) await owner.sell(a);
        return;
      } catch (e) {
        log(`Stellar testnet: ${(e as Error).message}. Trying again in ${wait / 1000} s.`);
        await new Promise((r) => setTimeout(r, wait).unref());
      }
    }
  })();
  let ticking = false;
  const timer = setInterval(async () => {
    if (ticking) return;
    ticking = true;
    await desk.tick().catch((e) => log(`could not read the chain: ${(e as Error).message}`));
    ticking = false;
  }, 30_000);
  void desk.tick().catch(() => {});

  return {
    c,
    desk,
    owner,
    agents,
    weights,
    proof,
    server,
    setUp,
    port: (server.address() as AddressInfo).port,
    stop: async () => {
      over = true;
      clearInterval(timer);
      server.closeAllConnections();
      await new Promise((r) => server.close(r));
      await proof.unload();
    },
  };
}
