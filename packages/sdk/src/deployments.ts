/** The shape of deployments/testnet.json and a loader for it. */
import { Chain } from "./tx.js";
import { RegistryClient } from "./contracts/registry.js";
import { EscrowClient } from "./contracts/escrow.js";
import { IntentsClient } from "./contracts/intents.js";
import { MarketClient } from "./contracts/market.js";
import { RefereeClient } from "./contracts/referee.js";
import { BudgetClient } from "./contracts/budget.js";
import { BondClient } from "./bond.js";
import { CourtClient } from "./court.js";
import { GainClient } from "./gain.js";
import { RecordClient } from "./record.js";
import { SplitClient } from "./split.js";
import type { NetworkConfig } from "./network.js";

export interface DeployedContract {
  contract: string;
  wasmHash: string;
  uploadTx: string;
  uploadLedger: number;
  deployTx: string;
  deployLedger: number;
  deployedAt: string;
}

export interface Deployment {
  network: "testnet";
  rpc: string;
  horizon: string;
  passphrase: string;
  /** Our accounts, public keys only. */
  accounts: Record<string, string>;
  tokens: { usdc: string; xlm: string; usdcClassic: string };
  external: { soroswapRouter: string; soroswapFactory: string; blendPoolFactory: string };
  contracts: {
    registry: DeployedContract;
    escrow: DeployedContract;
    intents: DeployedContract;
    market: DeployedContract;
    /** The keyless verifier contract. */
    referee: DeployedContract;
    /** owner -> agent budgets; `ava` is the demo budget. */
    budgets: Record<string, DeployedContract & { owner: string; agent: string; token: string }>;
    /** The trading agents' records. Its prices come from `feed`, Reflector's testnet contract. */
    record?: DeployedContract & { feed: string };
    /** Subscriptions that several people pay for together. */
    split?: DeployedContract;
    /** The money behind a trading agent that misses a call. */
    bond?: DeployedContract;
    /** "No gain, no rent": it holds the rents until the agent's calls are decided. */
    gain?: DeployedContract;
    /** Jobs with the agent's own money behind them, and the vote when somebody objects. */
    court?: DeployedContract;
  };
  /** Setup transactions after deploy (reporters, solver registrations, trustlines, funding). */
  setup: { label: string; hash: string; ledger: number }[];
  retired?: unknown[];
  /** The addresses of our own voting agents. The registry says only what an owner says about itself, so the page and the tools go by this list. */
  voters?: string[];
}

/** The owner whose agents are Jari's own. What an owner writes about itself in the registry isn't asked. */
export const OURS: readonly string[] = ["GB3T3ZH6GXEEN6CLTXQOQDLA6D7DYSDIS3E5O6X2H3J3KDUAFGWGC5NN"];

export async function loadDeployment(file: string): Promise<Deployment> {
  const { readFile } = await import("node:fs/promises");
  return JSON.parse(await readFile(file, "utf8")) as Deployment;
}

export interface Jari {
  chain: Chain;
  deployment: Deployment;
  registry: RegistryClient;
  escrow: EscrowClient;
  intents: IntentsClient;
  market: MarketClient;
  referee: RefereeClient;
  budget: (name?: string) => BudgetClient;
  /** Missing on a deployment without trading agents. */
  record?: RecordClient;
  /** Missing on a deployment without shared subscriptions. */
  split?: SplitClient;
  /** Missing on a deployment without bonded agents. */
  bond?: BondClient;
  /** Missing on a deployment without "No gain, no rent". */
  gain?: GainClient;
  /** Missing on a deployment without staked jobs. */
  court?: CourtClient;
}

/** Typed clients for every contract in a deployment. */
export function connect(deployment: Deployment, net: Partial<NetworkConfig> & { readAccount?: string } = {}): Jari {
  const chain = new Chain({ rpcUrl: deployment.rpc, horizonUrl: deployment.horizon, passphrase: deployment.passphrase, readAccount: deployment.accounts.deployer, ...net });
  return clients(deployment, chain);
}

/** Reuse a chain's payment history, with a guard specific to this action. */
export function clients(deployment: Deployment, chain: Chain): Jari {
  const c = deployment.contracts;
  const budgets = new Map<string, BudgetClient>();
  return {
    chain,
    deployment,
    registry: new RegistryClient(chain, c.registry.contract),
    escrow: new EscrowClient(chain, c.escrow.contract),
    intents: new IntentsClient(chain, c.intents.contract),
    market: new MarketClient(chain, c.market.contract),
    referee: new RefereeClient(chain, c.referee.contract),
    budget: (name = "ava") => {
      const b = c.budgets[name];
      if (!b) throw new Error(`no budget named ${name} in the deployment`);
      if (!budgets.has(name)) budgets.set(name, new BudgetClient(chain, b.contract));
      return budgets.get(name)!;
    },
    ...(c.record && { record: new RecordClient(chain, c.record.contract) }),
    ...(c.split && { split: new SplitClient(chain, c.split.contract) }),
    ...(c.bond && { bond: new BondClient(chain, c.bond.contract) }),
    ...(c.gain && { gain: new GainClient(chain, c.gain.contract) }),
    ...(c.court && { court: new CourtClient(chain, c.court.contract) }),
  };
}
