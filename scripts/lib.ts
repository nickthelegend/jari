/**
 * Script helpers: identities from the stellar CLI keystore (never printed),
 * deployments/testnet.json, classic USDC setup through Horizon.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { Asset, BASE_FEE, Horizon, Keypair, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { FEE_LIMIT, TESTNET, connect, type Deployment, type SavedEvent } from "../packages/sdk/src/index.ts";

export const ROOT = fileURLToPath(new URL("..", import.meta.url));
export const DEPLOYMENTS = `${ROOT}deployments/testnet.json`;

/** A generous fee offer that still fits a normal transaction. */
export const atMost = (fee: bigint) => (fee > FEE_LIMIT - 100n ? FEE_LIMIT - 100n : fee);

/** CLI identity names, by role. */
export const IDENTITIES = {
  deployer: "pumasi-deployer",
  owner: "pumasi-owner",
  ava: "pumasi-ava",
  hana: "pumasi-hana",
  dul: "pumasi-dul",
  user2: "pumasi-user2",
  // phase 3: team-run providers, verifiers and the reseller
  scout: "pumasi-scout",
  coda: "pumasi-coda",
  hazy: "pumasi-hazy",
  relay: "pumasi-relay",
  verSchema: "pumasi-ver-schema",
  verTests: "pumasi-ver-tests",
  ver1: "pumasi-ver-1",
  ver2: "pumasi-ver-2",
  ver3: "pumasi-ver-3",
} as const;
export type Who = keyof typeof IDENTITIES;

const cliEnv = { ...process.env, STELLAR_NO_UPDATE_CHECK: "1" };

/** Loads a CLI identity's key without printing it (stderr is dropped so errors cannot echo it). */
export function identity(name: string): Keypair {
  let out: string;
  try {
    out = execFileSync("stellar", ["keys", "show", name], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], env: cliEnv });
  } catch {
    throw new Error(`stellar CLI identity "${name}" is missing. Create it with: stellar keys generate ${name} --network testnet --fund`);
  }
  const secret = out.trim().split("\n").pop()!.trim();
  return Keypair.fromSecret(secret);
}

/** Public key of a CLI identity (no secret involved). */
export function publicKeyOf(name: string): string {
  return execFileSync("stellar", ["keys", "address", name], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], env: cliEnv }).trim();
}

export function who(w: Who): Keypair {
  return identity(IDENTITIES[w]);
}

export function readJson<T = any>(file: string): T {
  return JSON.parse(readFileSync(file, "utf8")) as T;
}

/** JSON with bigint as decimal strings. */
export function writeJson(file: string, v: unknown) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x), 2) + "\n");
}

export function readDeployment(): Deployment {
  if (!existsSync(DEPLOYMENTS)) throw new Error(`no ${DEPLOYMENTS}: run pnpm deploy:testnet first`);
  return readJson<Deployment>(DEPLOYMENTS);
}

/** Our own agents' owner: the wallet of `jari start`. (`accounts.owner` in the deployment is the one of the earlier work's demo.) */
export const OWNER = "GB3T3ZH6GXEEN6CLTXQOQDLA6D7DYSDIS3E5O6X2H3J3KDUAFGWGC5NN";
/** Our records' events, kept in the repository because public servers drop them after a week (`pnpm record:save`). */
export const copyFile = (agent: string) => `${ROOT}packages/web/public/records/${agent}.json`;
export const copyOf = (owner: string, agent: string): SavedEvent[] => (owner === OWNER && existsSync(copyFile(agent)) ? (readJson(copyFile(agent)) as { events: SavedEvent[] }).events : []);

export function jari() {
  return connect(readDeployment());
}

export const horizon = new Horizon.Server(TESTNET.horizonUrl);
export const USDC = new Asset(TESTNET.usdc.code, TESTNET.usdc.issuer);

export interface ClassicResult {
  label: string;
  hash: string;
  ledger: number;
}

async function classic(kp: Keypair, ops: ReturnType<typeof Operation.changeTrust>[], label: string): Promise<ClassicResult> {
  const account = await horizon.loadAccount(kp.publicKey());
  let b = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: TESTNET.passphrase });
  for (const op of ops) b = b.addOperation(op);
  const tx = b.setTimeout(120).build();
  tx.sign(kp);
  try {
    const res = await horizon.submitTransaction(tx);
    console.log(`  ${label}: ${res.hash} (ledger ${res.ledger})`);
    return { label, hash: res.hash, ledger: res.ledger };
  } catch (e: any) {
    const codes = e?.response?.data?.extras?.result_codes;
    throw new Error(`${label}: Horizon refused ${codes ? JSON.stringify(codes) : e?.message}`);
  }
}

export async function usdcBalance(account: string): Promise<{ trust: boolean; balance: string }> {
  const a = await horizon.loadAccount(account);
  const line = a.balances.find((b: any) => b.asset_code === TESTNET.usdc.code && b.asset_issuer === TESTNET.usdc.issuer) as any;
  return { trust: Boolean(line), balance: line?.balance ?? "0" };
}

/**
 * Give `kp` a USDC trustline (if missing) and buy exactly `usdc` USDC with
 * XLM through Horizon's best strict-receive path (classic SDEX/AMM; pools not ours).
 */
export async function ensureUsdc(kp: Keypair, usdc: string, label: string): Promise<ClassicResult[]> {
  const out: ClassicResult[] = [];
  const bal = await usdcBalance(kp.publicKey());
  if (!bal.trust) out.push(await classic(kp, [Operation.changeTrust({ asset: USDC })], `${label}: USDC trustline`));
  if (Number(bal.balance) >= Number(usdc)) return out;
  const q = new URLSearchParams({
    source_assets: "native",
    destination_asset_type: "credit_alphanum4",
    destination_asset_code: TESTNET.usdc.code,
    destination_asset_issuer: TESTNET.usdc.issuer,
    destination_amount: usdc,
  });
  const res = await fetch(`${TESTNET.horizonUrl}/paths/strict-receive?${q}`);
  if (!res.ok) throw new Error(`Horizon strict-receive: HTTP ${res.status}`);
  const recs = ((await res.json()) as any)._embedded.records as { source_amount: string; path: any[] }[];
  if (!recs.length) throw new Error("no XLM -> USDC path on Horizon");
  const best = recs.reduce((a, b) => (Number(b.source_amount) < Number(a.source_amount) ? b : a));
  const sendMax = (Number(best.source_amount) * 1.02 + 0.0000001).toFixed(7);
  const path = best.path.map((p: any) => (p.asset_type === "native" ? Asset.native() : new Asset(p.asset_code, p.asset_issuer)));
  out.push(
    await classic(
      kp,
      [Operation.pathPaymentStrictReceive({ sendAsset: Asset.native(), sendMax, destination: kp.publicKey(), destAsset: USDC, destAmount: usdc, path }) as any],
      `${label}: buy ${usdc} USDC for <= ${sendMax} XLM`,
    ),
  );
  return out;
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
