/**
 * Captures the SDK's unit-test fixtures from testnet (read-only: simulations
 * and lookups, nothing is sent). Re-run with: pnpm --filter @pumasi/sdk fixtures
 */
import { copyFileSync, readFileSync, writeFileSync } from "node:fs";
import { Keypair, hash, rpc } from "@stellar/stellar-sdk";
import { Chain, RegistryClient, Role } from "../src/index.js";

const dep = JSON.parse(readFileSync(new URL("../../../deployments/testnet.json", import.meta.url), "utf8"));
const run = JSON.parse(readFileSync(new URL("../../../runs/hero-2026-12-17T19-42-24-079Z.json", import.meta.url), "utf8"));
const chain = new Chain({ readAccount: dep.accounts.deployer });
const out = (name: string, v: unknown) => writeFileSync(new URL(`./fixtures/${name}`, import.meta.url), JSON.stringify(v, null, 2) + "\n");

// 1. a real auth entry for an address that is not the source. The address is a
//    throwaway key derived from a public string (never funded, never used on chain).
const seedText = "pumasi sdk test fixture key (never funded)";
const throwaway = Keypair.fromRawEd25519Seed(hash(Buffer.from(seedText)));
const registry = new RegistryClient(chain, dep.contracts.registry.contract);
const sim = await chain.simulate(
  dep.accounts.deployer,
  registry.op("register", registry.registerArgs(throwaway.publicKey(), { role: Role.Verifier, name: "fixture", runByTeam: false })),
);
if (rpc.Api.isSimulationError(sim)) throw new Error(sim.error);
out("auth-register-foreign.json", {
  note: "Auth entries testnet's simulateTransaction returned for registry.register(who = a throwaway key) with pumasi-deployer as the tx source. The throwaway key is derived from seedText; it holds nothing and was never used on chain.",
  seedText,
  who: throwaway.publicKey(),
  source: dep.accounts.deployer,
  registry: dep.contracts.registry.contract,
  latestLedger: sim.latestLedger,
  auth: (sim.result?.auth ?? []).map((a) => a.toXDR("base64")),
});

// 2. the hero swap.settled event, raw XDR
const settle = (await chain.server.getTransaction(run.partA.settleTx)) as rpc.Api.GetSuccessfulTransactionResponse;
const events: any[] = [];
for (const group of settle.events.contractEventsXdr) for (const ce of group as any[]) events.push(ce);
out("hero-settle-events.json", {
  note: "Contract events of the hero settle tx, raw XDR (ContractEvent).",
  tx: run.partA.settleTx,
  ledger: settle.ledger,
  intents: dep.contracts.intents.contract,
  events: events.map((e) => e.toXDR("base64")),
});

// 3. the error events of the on-chain BelowReference refusal
const failed = await chain.server.getTransaction(run.partB.refusals.find((r: any) => r.label === "BelowReference").hash);
const errs = rpc.inspectDiagnosticEvents(failed).filter((e) => (e.topics as unknown[])[0] === "error");
out("refusal-below-reference-diag.json", {
  note: "Diagnostic error events (rpc.inspectDiagnosticEvents) of the failed BelowReference settle on testnet.",
  tx: (failed as any).txHash,
  ledger: (failed as any).ledger,
  intents: dep.contracts.intents.contract,
  events: JSON.parse(JSON.stringify(errs, (_k, v) => (typeof v === "bigint" ? v.toString() : v instanceof Uint8Array ? Buffer.from(v).toString("hex") : v))),
});

// 4. the hero's Horizon quote, byte for byte
copyFileSync(new URL(`../../../${run.partA.horizonQuote.file}`, import.meta.url), new URL("./fixtures/horizon-strict-send-5usdc.json", import.meta.url));
console.log("fixtures written");
