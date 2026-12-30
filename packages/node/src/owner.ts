/**
 * The owner's Stellar account. Its key is made here on the first start, kept in the private folder and never leaves it.
 * It is listed once in the registry with this server's address; each agent gets an hourly and a weekly plan.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { Keypair } from "@stellar/stellar-sdk";
import { Role, SPLIT, TESTNET, ensureFunded, fromUnits, trustUsdc, type Jari, type Submitted } from "@jari/sdk";
import { HOUR, WEEK, type Agent } from "./agents.js";
import { localDir, readJson, writeJson } from "./files.js";
import type { Say } from "./desk.js";
import { Home } from "./home.js";
import { Line } from "./pipe.js";

export interface PlanIds {
  hour?: string;
  week?: string;
}
interface Saved {
  plans: Record<string, PlanIds>;
}

/** The plans an owner's server has on sale for one agent, from the file it keeps in `dir`. */
export const planIds = (agent: string, dir = localDir()): PlanIds => readJson<Saved>(resolve(dir, "node/plans.json"))?.plans[agent] ?? {};

export function ownerKey(): Keypair {
  const file = resolve(localDir(), "node/owner.secret");
  if (existsSync(file)) return Keypair.fromSecret(readFileSync(file, "utf8").trim());
  if (process.env.JARI_WALLET === "moved")
    throw new Error(`No wallet has been moved into ${localDir()} yet, so nothing starts. A new one would be a second owner, with a second trading record beside the first. Move yours in: jari move | ssh <this computer> jari take. To begin with a new owner here on purpose: JARI_WALLET=new`);
  const kp = Keypair.random();
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, kp.secret(), { mode: 0o600 });
  return kp;
}

export class Owner {
  readonly address: string;
  /** The rule that this wallet runs in one place. */
  readonly home: Home;
  /** Set until the account can be paid. */
  setup: string | null = "Making its account on Stellar";
  private readonly file = resolve(localDir(), "node/plans.json");
  private readonly saved: Saved;
  /** One transaction at a time: they share the account's sequence number. */
  private readonly line = new Line();
  /** And one agent on sale at a time: asked twice at once, it would list the same plan twice. */
  private readonly shelf = new Line();
  constructor(
    readonly c: Jari,
    readonly key: Keypair,
    readonly o: { name: string; endpoint: string; runByTeam: boolean; wordOnly?: boolean; say: Say },
  ) {
    this.address = key.publicKey();
    this.home = new Home(c.chain, this.address, this.send);
    this.saved = readJson<Saved>(this.file) ?? { plans: {} };
  }
  send = <T>(job: (key: Keypair) => Promise<Submitted<T>>): Promise<Submitted<T>> => this.alone(job);
  /** The same line, for a transaction that somebody else's code sends. */
  alone = <T>(job: (key: Keypair) => Promise<T>): Promise<T> => this.line.run(() => job(this.key));
  plans(agent: string): PlanIds {
    return this.saved.plans[agent] ?? {};
  }

  /** An account that can hold USDC: after this, answers can be paid for. */
  async open() {
    this.setup = "Making its account on Stellar";
    try {
      if (await ensureFunded(this.c.chain, this.address)) this.o.say({ kind: "note", text: "made an account on Stellar testnet" });
      const lines = await fetch(`${TESTNET.horizonUrl}/accounts/${this.address}`).then((r) => (r.ok ? r.json() : null));
      const has = (lines as any)?.balances?.some((b: any) => b.asset_code === TESTNET.usdc.code && b.asset_issuer === TESTNET.usdc.issuer);
      if (!has) await this.send((k) => trustUsdc(this.c.chain, k));
      await this.home.enter(() => {
        this.setup = "Moving in. It opens in a minute";
        this.o.say({ kind: "note", text: "this wallet may still be running somewhere else, so it waits a minute for that to stop" });
      });
      this.setup = null;
    } catch (e) {
      this.setup = `Its account isn't ready: ${(e as Error).message}`;
      throw e;
    }
  }

  /** Puts the owner in the registry, or updates the address and models it shows. */
  async list(agents: Agent[]) {
    const answer = agents.filter((a) => !a.trades);
    const model = [...new Set((answer.length ? answer : agents).map((a) => a.model.name))].join(", ");
    const now = await this.c.registry.get(this.address, Role.Provider);
    if (now && now.name === this.o.name && now.endpoint === this.o.endpoint && now.model === model) return;
    const tx = await this.send((k) =>
      this.c.registry.register(k, { role: Role.Provider, name: this.o.name, endpoint: this.o.endpoint, model, price: answer[0]?.unitPrice ?? 1n, runByTeam: this.o.runByTeam }),
    );
    this.o.say({ kind: "listed", text: `listed as ${this.o.name}, ${this.o.endpoint}`, tx: tx.hash });
  }

  /** The contract can't change a plan, so new terms are a new plan. */
  sell = (agent: Agent) => this.shelf.run(() => this.putOut(agent));
  private async putOut(agent: Agent) {
    const ids = { ...this.plans(agent.id) };
    for (const [every, secs, t] of [["hour", HOUR, agent.hour], ["week", WEEK, agent.week]] as const) {
      const id = ids[every];
      const p = id === undefined ? null : await this.c.market.plan(BigInt(id));
      if (p && p.provider === this.address && p.pricePerPeriod === t.price && p.callsPerPeriod === t.calls && p.periodSecs === secs) continue;
      const tx = await this.send((k) =>
        this.c.market.listPlan(k, {
          token: TESTNET.usdc.sac,
          name: `${agent.name}, by the ${every}`,
          callsPerPeriod: t.calls,
          pricePerPeriod: t.price,
          periodSecs: secs,
          resale: false,
          wholesalePerCall: 0n,
          royaltyBps: 0,
        }),
      );
      ids[every] = String(tx.returnValue);
      this.saved.plans[agent.id] = ids;
      writeJson(this.file, this.saved);
      this.o.say({ kind: "listed", text: `${agent.name}, by the ${every}: ${fromUnits(t.price)} USDC, ${agent.trades ? "every call as it is sealed" : `${t.calls} answers`}`, tx: tx.hash });
    }
    await this.share(agent);
  }

  /** Friends can only split a plan its provider allows them to. The contract is asked first, so running this again costs nothing. */
  private async share(agent: Agent) {
    const { split } = this.c;
    if (!split) return;
    for (const id of Object.values(this.plans(agent.id))) {
      // every member of a trader's split sees every call; the answers of the others are divided
      const seats = agent.trades ? SPLIT.maxSeats : Math.min(SPLIT.maxSeats, (await this.c.market.plan(BigInt(id)))?.callsPerPeriod ?? 0);
      if (seats < SPLIT.minSeats || (await split.allowed(BigInt(id))) === seats) continue;
      const tx = await this.send((k) => split.allow(k, BigInt(id), seats));
      this.o.say({ kind: "listed", text: `${agent.name}: up to ${seats} people can split plan ${id}`, tx: tx.hash });
    }
  }
}
