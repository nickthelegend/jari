/**
 * Quill and Smudge: two workers with no model behind them, so anyone can hire
 * on Pumasi without an API key. Their keys are made on first start and kept in
 * .pumasi/workers.json (gitignored, mode 600); Friendbot pays their fees.
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { Keypair } from "@stellar/stellar-sdk";
import { RefereeWorker, WORKERS, ensureFunded, explorer, type WorkerEvent, type WorkerId } from "@pumasi/sdk";
import { REPO_ROOT } from "./config.js";
import type { Ctx } from "./ctx.js";

export const LOCAL_DIR = () => process.env.PUMASI_LOCAL_DIR ?? resolve(REPO_ROOT, ".pumasi");

/** Read or create a private JSON file of name -> secret. Never logs a value. */
export function localKeys<T extends string>(file: string, names: readonly T[]): Record<T, Keypair> {
  const saved: Record<string, string> = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
  const out = {} as Record<T, Keypair>;
  let made = false;
  for (const n of names) {
    if (saved[n]) out[n] = Keypair.fromSecret(saved[n]);
    else {
      out[n] = Keypair.random();
      saved[n] = out[n].secret();
      made = true;
    }
  }
  if (made) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(saved, null, 2) + "\n", { mode: 0o600 });
    chmodSync(file, 0o600);
  }
  return out;
}

export interface WorkerInfo {
  id: WorkerId;
  name: string;
  honest: boolean;
  line: string;
  address: string;
  state: "funding" | "ready" | "error";
  error?: string;
  answered: number;
  /** Jobs this worker gave up on, with the reason. */
  gaveUp: Record<string, string>;
}

export class Workers {
  readonly list: WorkerInfo[];
  private readonly stop = new AbortController();
  private loops: Promise<void>[] = [];

  constructor(
    readonly c: Ctx,
    readonly quiet = false,
  ) {
    const ids = Object.keys(WORKERS) as WorkerId[];
    const keys = localKeys(resolve(LOCAL_DIR(), "workers.json"), ids);
    this.list = ids.map((id) => ({ ...WORKERS[id], address: keys[id].publicKey(), state: "funding", answered: 0, gaveUp: {} }));
    this.loops = this.list.map((w) => this.run(w, keys[w.id]));
  }

  private say(w: WorkerInfo, m: string) {
    if (!this.quiet) console.log(`[${w.name}] ${m}`);
  }

  private async run(w: WorkerInfo, key: Keypair) {
    while (!this.stop.signal.aborted) {
      try {
        await ensureFunded(this.c.p.chain, w.address);
        break;
      } catch (e) {
        w.state = "error";
        w.error = (e as Error).message;
        this.say(w, w.error);
        await new Promise((r) => setTimeout(r, 10_000).unref());
      }
    }
    w.state = "ready";
    w.error = undefined;
    const onEvent = (e: WorkerEvent) => {
      if (e.type === "saw") this.say(w, `job #${e.job}: working`);
      if (e.type === "cannot") {
        w.gaveUp[e.job.toString()] = e.reason;
        this.say(w, `job #${e.job}: cannot do it, ${e.reason}`);
      }
      if (e.type === "error") this.say(w, `${e.job === undefined ? "" : `job #${e.job}: `}${e.reason}`);
      if (e.type === "handed-in") {
        w.answered++;
        this.say(w, `job #${e.job}: handed in, ${explorer.tx(e.hash)}`);
        this.c.record({ label: `job #${e.job}: ${w.name} hands in its answer`, hash: e.hash, ledger: e.ledger, by: w.name });
      }
    };
    await new RefereeWorker({ referee: this.c.p.referee, escrow: this.c.p.escrow, key, worker: w.id, onEvent }).run(this.stop.signal);
  }

  async close() {
    this.stop.abort();
    await Promise.race([Promise.all(this.loops), new Promise((r) => setTimeout(r, 1500).unref())]);
  }
}
