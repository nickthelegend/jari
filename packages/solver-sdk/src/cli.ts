#!/usr/bin/env node
/**
 * pumasi-solver --identity <stellar-cli-name> --name <label> [--strategy direct|split|graph]
 *               [--deployment deployments/testnet.json] [--intent <id>] [--from <id>] [--once]
 *               [--margin-bps 100] [--delay-ms 0] [--no-settle] [--plan-only] [--force-bid <units>]
 *
 * The key comes from the stellar CLI keystore (`stellar keys show`, never
 * printed) or, without --identity, from PUMASI_SOLVER_SECRET. Every step is
 * one JSON line on stdout.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Keypair } from "@stellar/stellar-sdk";
import { connect, type Deployment } from "@pumasi/sdk";
import { Solver } from "./solver.js";
import type { Strategy } from "./route.js";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const flag = (name: string) => process.argv.includes(`--${name}`);
function fail(msg: string): never {
  console.error(`pumasi-solver: ${msg}`);
  process.exit(2);
}

function loadKey(): Keypair {
  const id = arg("identity");
  if (id) {
    let out: string;
    try {
      out = execFileSync("stellar", ["keys", "show", id], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], env: { ...process.env, STELLAR_NO_UPDATE_CHECK: "1" } });
    } catch {
      fail(`stellar CLI identity "${id}" not found (stellar keys generate ${id} --network testnet --fund)`);
    }
    return Keypair.fromSecret(out.trim().split("\n").pop()!.trim());
  }
  const env = process.env.PUMASI_SOLVER_SECRET;
  if (!env) fail("Setup required: pass --identity <stellar-cli-name> or set PUMASI_SOLVER_SECRET");
  return Keypair.fromSecret(env);
}

const strategy = (arg("strategy") ?? "graph") as Strategy;
if (!["direct", "split", "graph"].includes(strategy)) fail(`unknown strategy ${strategy}`);
const depFile = resolve(arg("deployment") ?? "deployments/testnet.json");
let deployment: Deployment;
try {
  deployment = JSON.parse(readFileSync(depFile, "utf8"));
} catch {
  fail(`cannot read ${depFile} (pass --deployment)`);
}
const p = connect(deployment);
const keypair = loadKey();
const name = arg("name") ?? keypair.publicKey().slice(0, 6);
const solver = new Solver({
  chain: p.chain,
  intents: p.intents,
  keypair,
  name,
  strategy,
  factory: deployment.external.soroswapFactory,
  router: deployment.external.soroswapRouter,
  marginBps: arg("margin-bps") ? Number(arg("margin-bps")) : undefined,
  bidDelayMs: arg("delay-ms") ? Number(arg("delay-ms")) : undefined,
});

if (!(await p.registry.is(keypair.publicKey(), 1))) {
  solver.log("error", { message: `${keypair.publicKey()} is not registered as a Solver in ${p.registry.id}; register first (registry.register role 1)` });
  process.exit(1);
}

const intent = arg("intent");
if (intent !== undefined) {
  const id = BigInt(intent);
  if (flag("plan-only")) {
    const q = await solver.quote(await p.intents.intent(id));
    solver.log("plan", { intent: intent, strategy, ...solver.planLog(q) });
    process.exit(0);
  }
  const force = arg("force-bid");
  const r = await solver.handle(id, { forceBid: force ? BigInt(force) : undefined, settle: !flag("no-settle") });
  process.exit(r && "error" in r && r.error ? 1 : 0);
}
await solver.watch({ fromId: arg("from") ? BigInt(arg("from")!) : undefined, once: flag("once") });
