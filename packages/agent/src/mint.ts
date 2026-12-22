/**
 * Identities for a machine that has an Anthropic key and nothing else.
 *
 * Ava, her owner, three providers, five verifiers, the reseller and a solver
 * each need a testnet account. On the first start without any key in .env this
 * makes them: new keys (kept in .pumasi/agents.env, gitignored, mode 600),
 * Friendbot money, USDC trustlines, a budget contract of their own on the
 * budget code that is already on chain, registry entries and one resale plan.
 * Everything public goes to .pumasi/deployment.json. Each step looks at the
 * chain first, so a start that was cut off carries on where it stopped.
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { Asset, BASE_FEE, Keypair, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { BudgetClient, Role, TESTNET, connect, demoCaps, deployBudgetContract, ensureFunded, explorer, toUnits, type Pumasi } from "@pumasi/sdk";
import { CATALOG, envName } from "./catalog.js";
import { REPO_ROOT, anthropicReady, loadEnv, loadEnvFile, localDir } from "./config.js";

export const ROLES = ["owner", "ava", "hana", ...CATALOG.map((c) => c.id)] as const;
/** Accounts and money the owner hands out in one transaction. */
/** Accounts that open jobs and settle swaps pay for the storage: 13 to 24 XLM each on Dec 22 2026. */
const START_XLM: Record<string, string> = { ava: "2000", hana: "1000" };
const startXlm = (r: string) => START_XLM[r] ?? "200";
const BUDGET_USDC = "20";
const FLOAT_USDC: Record<string, string> = { ava: "2", relay: "1" };

const keysFile = () => resolve(localDir(), "agents.env");
const deploymentPath = () => resolve(localDir(), "deployment.json");

/**
 * Where this server's keys come from: "env" = the environment has at least one
 * team key; "local" = an earlier start minted them; "mint" = an Anthropic key
 * and nothing else; "none" = no key at all, so the keyless parts run alone.
 */
export function identityMode(o: { env: Record<string, string | undefined>; anthropic: boolean; saved: boolean }): "env" | "local" | "mint" | "none" {
  if (ROLES.some((r) => o.env[envName(r)])) return "env";
  if (o.env.PUMASI_MINT === "off") return "none";
  if (o.saved) return "local";
  return o.anthropic ? "mint" : "none";
}

/** Read the saved keys, making the missing ones first. Only names are ever logged. */
export function localIdentities(file: string): Record<string, Keypair> {
  const have = new Map<string, string>();
  if (existsSync(file)) for (const l of readFileSync(file, "utf8").split("\n")) if (l.includes("=")) have.set(l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim());
  const out: Record<string, Keypair> = {};
  let made = false;
  for (const r of ROLES) {
    const n = envName(r);
    if (!have.get(n)) {
      have.set(n, Keypair.random().secret());
      made = true;
    }
    out[r] = Keypair.fromSecret(have.get(n)!);
  }
  if (made) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, [...have].map(([k, v]) => `${k}=${v}`).join("\n") + "\n", { mode: 0o600 });
    chmodSync(file, 0o600);
  }
  return out;
}

interface Step {
  label: string;
  hash: string;
  ledger: number;
}

async function strictReceive(usdc: string): Promise<{ sendMax: string; path: Asset[] }> {
  const q = new URLSearchParams({ source_assets: "native", destination_asset_type: "credit_alphanum4", destination_asset_code: TESTNET.usdc.code, destination_asset_issuer: TESTNET.usdc.issuer, destination_amount: usdc });
  const res = await fetch(`${TESTNET.horizonUrl}/paths/strict-receive?${q}`);
  if (!res.ok) throw new Error(`Horizon would not price ${usdc} USDC (HTTP ${res.status}). Try again in a minute.`);
  const recs = ((await res.json()) as { _embedded: { records: { source_amount: string; path: { asset_type: string; asset_code: string; asset_issuer: string }[] }[] } })._embedded.records;
  if (!recs.length) throw new Error("nobody on the testnet exchange sells USDC for XLM right now; try again later");
  const best = recs.reduce((a, b) => (Number(b.source_amount) < Number(a.source_amount) ? b : a));
  return { sendMax: (Number(best.source_amount) * 1.05 + 0.0000001).toFixed(7), path: best.path.map((p) => (p.asset_type === "native" ? Asset.native() : new Asset(p.asset_code, p.asset_issuer))) };
}

/** Make whatever is still missing on chain and write the local deployment file. */
export async function mintIdentities(o: { base: any; publicUrl: string; log?: (m: string) => void }): Promise<{ deployment: string; steps: Step[]; secs: number }> {
  const log = o.log ?? (() => {});
  const t0 = Date.now();
  const kp = localIdentities(keysFile());
  const file = deploymentPath();
  const d: any = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : { ...o.base, minted: true, accounts: { ...o.base.accounts }, contracts: { ...o.base.contracts, budgets: {} }, setup: [], retired: [], agents: {} };
  for (const r of ROLES) d.accounts[r] = kp[r].publicKey();
  const save = () => writeFileSync(file, JSON.stringify(d, (_k, v) => (typeof v === "bigint" ? v.toString() : v), 2) + "\n");
  const steps: Step[] = [];
  const add = (label: string, r: { hash: string; ledger: number }) => {
    const s = { label, hash: r.hash, ledger: r.ledger };
    steps.push(s);
    d.setup.push(s);
    save();
    log(`${label}: ${explorer.tx(r.hash)}`);
  };
  const p: Pumasi = connect(o.base);
  const chain = p.chain;
  const team = process.env.PUMASI_TEAM_RUN === "1";
  const tag = kp.owner.publicKey().slice(-4);
  const others = ROLES.filter((r) => r !== "owner");

  await ensureFunded(chain, kp.owner.publicKey());
  // one transaction opens every other account, gives each a USDC line and shares out the USDC
  const opened = await chain.server.getAccount(kp.ava.publicKey()).then(
    () => true,
    (e: Error) => {
      if (/not found/i.test(e.message)) return false;
      throw e;
    },
  );
  if (!opened) {
    const usdc = new Asset(TESTNET.usdc.code, TESTNET.usdc.issuer);
    const total = (Number(BUDGET_USDC) + Object.values(FLOAT_USDC).reduce((a, b) => a + Number(b), 0)).toFixed(7);
    const { sendMax, path } = await strictReceive(total);
    let b = new TransactionBuilder(await chain.server.getAccount(kp.owner.publicKey()), { fee: (Number(BASE_FEE) * 10).toString(), networkPassphrase: chain.net.passphrase })
      .addOperation(Operation.changeTrust({ asset: usdc }))
      .addOperation(Operation.pathPaymentStrictReceive({ sendAsset: Asset.native(), sendMax, destination: kp.owner.publicKey(), destAsset: usdc, destAmount: total, path }));
    for (const r of others) {
      b = b.addOperation(Operation.createAccount({ destination: kp[r].publicKey(), startingBalance: startXlm(r) })).addOperation(Operation.changeTrust({ asset: usdc, source: kp[r].publicKey() }));
      if (FLOAT_USDC[r]) b = b.addOperation(Operation.payment({ destination: kp[r].publicKey(), asset: usdc, amount: FLOAT_USDC[r] }));
    }
    const tx = b.setTimeout(120).build();
    tx.sign(...ROLES.map((r) => kp[r]));
    add(`open ${others.length} accounts with USDC lines, buy ${Number(total)} USDC`, await chain.send(tx, "open the accounts", undefined, Date.now()));
  }

  // every account below has its own sequence number, so these run side by side
  const budget = async () => {
    if (!d.contracts.budgets.ava) {
      const from = o.base.contracts.budgets.ava;
      const r = await deployBudgetContract(chain, kp.owner, { wasmHash: from.wasmHash, owner: kp.owner.publicKey(), agent: kp.ava.publicKey(), token: TESTNET.usdc.sac, caps: demoCaps() });
      d.contracts.budgets.ava = { contract: r.returnValue, wasmHash: from.wasmHash, uploadTx: from.uploadTx, uploadLedger: from.uploadLedger, deployTx: r.hash, deployLedger: r.ledger, deployedAt: new Date().toISOString(), owner: kp.owner.publicKey(), agent: kp.ava.publicKey(), token: TESTNET.usdc.sac, collect: true, version: 2 };
      add(`Ava's budget contract ${r.returnValue}`, r);
    }
    const b = new BudgetClient(chain, d.contracts.budgets.ava.contract);
    if (!d.contracts.budgets.ava.funded) {
      if ((await b.status()).balance === 0n) add(`the owner puts ${BUDGET_USDC} USDC in the budget`, await b.fund(kp.owner, toUnits(BUDGET_USDC)));
      d.contracts.budgets.ava.funded = toUnits(BUDGET_USDC).toString();
      save();
    }
  };
  const register = async (r: string, e: { role: number; name: string; endpoint: string; model: string; price: bigint }) => {
    if (!(await p.registry.is(kp[r].publicKey(), e.role))) add(`${e.name} joins the registry`, await p.registry.register(kp[r], { ...e, runByTeam: team }));
    d.agents[r] = { address: kp[r].publicKey(), ...e, price: e.price.toString() };
    save();
  };
  const plan = async () => {
    if (!d.resalePlan) {
      const r = await p.market.listPlan(kp.scout, { token: TESTNET.usdc.sac, name: `Scout ${tag} research calls`, callsPerPeriod: 20, pricePerPeriod: toUnits("0.1"), periodSecs: 600n, resale: true, wholesalePerCall: toUnits("0.01"), royaltyBps: 1000 });
      d.resalePlan = r.returnValue.toString();
      add(`Scout lists resale plan #${d.resalePlan}`, r);
    }
    if ((await p.market.allocation(kp.relay.publicKey(), BigInt(d.resalePlan))) === 0) add("Relay buys 50 of Scout's calls wholesale", await p.market.buyWholesale(kp.relay, BigInt(d.resalePlan), 50));
  };
  await Promise.all([
    budget(),
    register("hana", { role: Role.Solver, name: `Hana ${tag}`, endpoint: "", model: "solver: graph route search over Soroswap", price: 0n }),
    ...CATALOG.map((c) => register(c.id, { role: c.role, name: `${c.name} ${tag}`, endpoint: `${o.publicUrl}${c.path}`, model: c.model, price: c.price })),
  ]);
  await plan();
  d.ready = true;
  save();
  return { deployment: file, steps, secs: Math.round((Date.now() - t0) / 1000) };
}

/**
 * Called before the server starts. Leaves a machine with team keys alone;
 * otherwise loads the minted identities, minting them first when there is an
 * Anthropic key to make them useful.
 */
export async function ensureIdentities(o: { publicUrl: string; log?: (m: string) => void }): Promise<"env" | "local" | "mint" | "none"> {
  loadEnv();
  const base = resolve(REPO_ROOT, "deployments/testnet.json");
  const done = existsSync(deploymentPath()) && Boolean(JSON.parse(readFileSync(deploymentPath(), "utf8")).ready);
  const mode = identityMode({ env: process.env, anthropic: anthropicReady(), saved: done });
  if (mode === "env" || mode === "none") return mode;
  if (mode === "mint") {
    o.log?.("no agent keys here yet: making testnet identities (about a minute, once)");
    const r = await mintIdentities({ base: JSON.parse(readFileSync(base, "utf8")), publicUrl: o.publicUrl, log: o.log });
    o.log?.(`${ROLES.length} identities ready in ${r.secs} s, ${r.steps.length} transactions; keys in ${keysFile()} (never committed)`);
  }
  loadEnvFile(keysFile());
  process.env.PUMASI_DEPLOYMENT ??= deploymentPath();
  return mode;
}
