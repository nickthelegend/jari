/**
 * Server configuration. Secrets come from the environment (the gitignored
 * .env that `pnpm run env` writes); they are read once and never logged.
 *
 * - JARI_<WHO>_SECRET     team keys (scout, coda, hazy, relay, ver*, ava, owner, ...)
 * - ANTHROPIC_API_KEY       or ANTHROPIC_ENV_FILE = path of a file with that line
 * - JARI_DEPLOYMENT       deployments JSON (default: repo deployments/testnet.json)
 * - JARI_BUDGET           budget contract Ava spends through (default: deployments `ava`)
 * - JARI_PUBLIC_URL       URL the registry endpoints point at (default http://localhost:8787)
 * - PORT                    default 8787
 *
 * With an Anthropic key and no team key, mint.ts makes testnet identities on
 * the first start (JARI_MINT=off turns that off).
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Keypair } from "@stellar/stellar-sdk";
import type { Deployment } from "@jari/sdk";
import { envName } from "./catalog.js";

export const PKG_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const REPO_ROOT = resolve(PKG_ROOT, "../..");

/** Load KEY=VALUE lines from a file into process.env (existing values win). */
export function loadEnvFile(file: string) {
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
    if (!m || m[2] === "") continue;
    const v = m[2].replace(/^["']|["']$/g, "");
    if (process.env[m[1]] === undefined || process.env[m[1]] === "") process.env[m[1]] = v;
  }
}

/** Private local files: worker keys, minted identities. Gitignored. */
export const localDir = () => process.env.JARI_LOCAL_DIR ?? resolve(REPO_ROOT, ".jari");

/** This project was called Pumasi until Dec 22 2026: a PUMASI_X setting still counts as JARI_X. */
export function adoptOldNames(env: NodeJS.ProcessEnv = process.env) {
  for (const [k, v] of Object.entries(env)) {
    const now = k.replace(/^PUMASI_/, "JARI_");
    if (now !== k && v && !env[now]) env[now] = v;
  }
}

let loaded = false;
export function loadEnv() {
  if (loaded) return;
  loaded = true;
  loadEnvFile(resolve(REPO_ROOT, ".env"));
  adoptOldNames();
  // Only ANTHROPIC_API_KEY is taken from the pointed-at file.
  const f = process.env.ANTHROPIC_ENV_FILE?.replace(/^~/, process.env.HOME ?? "~");
  if (!process.env.ANTHROPIC_API_KEY && f && existsSync(f)) {
    const m = /^\s*(?:export\s+)?ANTHROPIC_API_KEY\s*=\s*["']?([^"'\s]+)/m.exec(readFileSync(f, "utf8"));
    if (m) process.env.ANTHROPIC_API_KEY = m[1];
  }
}

export function deploymentFile(): string {
  loadEnv();
  return process.env.JARI_DEPLOYMENT ?? resolve(REPO_ROOT, "deployments/testnet.json");
}

export function readDeployment(): Deployment & { agents?: Record<string, any>; retired?: any[]; minted?: boolean; resalePlan?: string } {
  return JSON.parse(readFileSync(deploymentFile(), "utf8"));
}

export class SetupRequired extends Error {
  constructor(readonly env: string, what: string) {
    super(`Setup required: ${what} needs ${env}`);
    this.name = "SetupRequired";
  }
}

/** A team key by role stem (scout, verSchema, ava, owner, ...). */
export function teamKey(who: string): Keypair {
  loadEnv();
  const name = envName(who);
  const s = process.env[name];
  if (!s) throw new SetupRequired(name, `the ${who} key`);
  return Keypair.fromSecret(s);
}

export function hasKey(who: string): boolean {
  loadEnv();
  return Boolean(process.env[envName(who)]);
}

export function anthropicReady(): boolean {
  loadEnv();
  return Boolean(process.env.ANTHROPIC_API_KEY);
}

export const CONFIG = {
  get port() {
    return Number(process.env.PORT ?? 8787);
  },
  get publicUrl() {
    return (process.env.JARI_PUBLIC_URL ?? `http://localhost:${this.port}`).replace(/\/$/, "");
  },
  /** Server-side caps on what Ava's tools may spend, whatever the model says (7-decimal units). */
  caps: {
    jobTotal: 30_000_000n, // 3 USDC per job
    swapIn: 30_000_000n, // 3 USDC per swap intent
    channelDeposit: 10_000_000n, // 1 USDC per channel
    mppCall: 1_000_000n, // 0.1 USDC per paid call
    /** Daily spend across every chat session of this server. */
    daily: 100_000_000n, // 10 USDC
  },
  /** Chat rate limit per IP. */
  rate: { messages: 20, windowMs: 60 * 60 * 1000 },
};
