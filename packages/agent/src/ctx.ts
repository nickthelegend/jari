/**
 * Shared runtime: typed contract clients for the deployment, the content
 * store, team keys (loaded lazily from the environment), and a bus every
 * transaction is reported on (SSE, run files).
 */
import { EventEmitter } from "node:events";
import { Keypair } from "@stellar/stellar-sdk";
import { BudgetClient, connect, explorer, type Pumasi } from "@pumasi/sdk";
import { CATALOG, type AgentId } from "./catalog.js";
import { readDeployment, teamKey } from "./config.js";
import { ContentStore } from "./content.js";

export interface TxRecord {
  label: string;
  hash: string;
  ledger: number;
  latencyMs?: number;
  /** "success", or "failed" for a refusal sent on purpose (labelled). */
  expect: "success" | "failed";
  reason?: string;
  by?: string;
  at: string;
  explorer: string;
}

export class Ctx {
  readonly p: Pumasi;
  readonly d: ReturnType<typeof readDeployment>;
  readonly content = new ContentStore();
  readonly bus = new EventEmitter();
  readonly txs: TxRecord[] = [];
  /** The budget Ava spends through. */
  budgetId: string;

  constructor(o: { budget?: string } = {}) {
    this.d = readDeployment();
    this.p = connect(this.d);
    this.budgetId = o.budget ?? process.env.PUMASI_BUDGET ?? this.d.contracts.budgets.ava.contract;
    this.bus.setMaxListeners(100);
  }

  get budget(): BudgetClient {
    return new BudgetClient(this.p.chain, this.budgetId);
  }

  key(who: AgentId | "ava" | "owner" | "hana" | "dul" | "deployer" | "user2"): Keypair {
    return teamKey(who);
  }

  /** Public address of a team agent (from deployments, so no key is needed). */
  address(who: AgentId | "ava" | "owner" | "hana" | "dul"): string {
    const a = (this.d.accounts as Record<string, string>)[who] ?? this.d.agents?.[who]?.address;
    if (!a) throw new Error(`no address for ${who} in the deployment (run pnpm agents:setup)`);
    return a;
  }

  nameOf(address: string): string | null {
    const c = CATALOG.find((x) => this.d.agents?.[x.id]?.address === address);
    if (c) return c.name;
    for (const [k, v] of Object.entries(this.d.accounts)) if (v === address) return k[0].toUpperCase() + k.slice(1);
    if (address === this.budgetId) return "Ava's budget";
    return null;
  }

  record(t: Omit<TxRecord, "at" | "explorer" | "expect"> & { expect?: TxRecord["expect"] }): TxRecord {
    const r: TxRecord = { expect: "success", ...t, at: new Date().toISOString(), explorer: explorer.tx(t.hash) };
    this.txs.push(r);
    this.bus.emit("tx", r);
    return r;
  }
}

let shared: Ctx | null = null;
export function ctx(o?: { budget?: string }): Ctx {
  if (!shared || (o?.budget && o.budget !== shared.budgetId)) shared = new Ctx(o);
  return shared;
}
