/**
 * Uploads and deploys registry, escrow, intents, market, the referee and Ava's budget to
 * testnet, wires them together, registers the team-run solvers, and records
 * every transaction in deployments/testnet.json. Idempotent: contracts and
 * setup steps already on chain are skipped.
 *
 *   pnpm build:contracts && pnpm deploy:testnet
 */
import { createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { Address, Operation, xdr } from "@stellar/stellar-sdk";
import {
  BudgetClient,
  Chain,
  IntentsClient,
  RegistryClient,
  Role,
  TESTNET,
  capsScVal,
  sv,
  toUnits,
  tokenBalance,
  type Caps,
  type DeployedContract,
  type Deployment,
} from "../packages/sdk/src/index.ts";
import { DEPLOYMENTS, IDENTITIES, ROOT, ensureUsdc, publicKeyOf, readJson, who, writeJson } from "./lib.ts";

const wasmDir = `${ROOT}packages/contracts/target/wasm32v1-none/release/`;
const chain = new Chain();
const deployer = who("deployer");
const accounts = Object.fromEntries(Object.entries(IDENTITIES).map(([w, n]) => [w, publicKeyOf(n)])) as Record<string, string>;

const d: Deployment = existsSync(DEPLOYMENTS)
  ? readJson<Deployment>(DEPLOYMENTS)
  : ({
      network: "testnet",
      rpc: TESTNET.rpcUrl,
      horizon: TESTNET.horizonUrl,
      passphrase: TESTNET.passphrase,
      accounts: {},
      tokens: { usdc: TESTNET.usdc.sac, xlm: TESTNET.xlm, usdcClassic: `${TESTNET.usdc.code}:${TESTNET.usdc.issuer}` },
      external: { soroswapRouter: TESTNET.soroswap.router, soroswapFactory: TESTNET.soroswap.factory, blendPoolFactory: TESTNET.blend.poolFactory },
      contracts: { budgets: {} } as any,
      setup: [],
    } as Deployment);
d.accounts = accounts;
const save = () => writeJson(DEPLOYMENTS, d);

const uploaded = new Map<string, { hash: string; tx: string; ledger: number }>();
async function upload(name: string) {
  const wasm = readFileSync(`${wasmDir}pumasi_${name}.wasm`);
  const wasmHash = createHash("sha256").update(wasm).digest("hex");
  if (uploaded.has(wasmHash)) return uploaded.get(wasmHash)!;
  const up = await chain.submit(deployer, Operation.uploadContractWasm({ wasm }), { label: `${name}: upload wasm` });
  console.log(`  ${name}: wasm ${wasmHash.slice(0, 12)}… uploaded in ${up.hash} (ledger ${up.ledger})`);
  const r = { hash: wasmHash, tx: up.hash, ledger: up.ledger };
  uploaded.set(wasmHash, r);
  return r;
}

async function deploy(name: string, args: xdr.ScVal[]): Promise<DeployedContract> {
  const up = await upload(name);
  const dep = await chain.submit(
    deployer,
    Operation.createCustomContract({ address: new Address(deployer.publicKey()), wasmHash: Buffer.from(up.hash, "hex"), salt: randomBytes(32), constructorArgs: args }),
    { label: `${name}: deploy` },
  );
  const contract = Address.fromScVal(dep.returnValue).toString();
  console.log(`  ${name}: ${contract} deployed in ${dep.hash} (ledger ${dep.ledger})`);
  return { contract, wasmHash: up.hash, uploadTx: up.tx, uploadLedger: up.ledger, deployTx: dep.hash, deployLedger: dep.ledger, deployedAt: new Date().toISOString() };
}

function step(label: string, r: { hash: string; ledger: number }) {
  d.setup.push({ label, hash: r.hash, ledger: r.ledger });
  save();
}

const admin = sv.address(deployer.publicKey());
const c = d.contracts as any;
console.log("contracts:");
c.registry ??= await deploy("registry", [admin]);
save();
const reg = sv.address(c.registry.contract);
c.escrow ??= await deploy("escrow", [admin, reg]);
save();
c.intents ??= await deploy("intents", [admin, reg, sv.address(TESTNET.soroswap.router)]);
save();
c.market ??= await deploy("market", [admin, reg]);
save();
c.referee ??= await deploy("referee", [sv.address(c.escrow.contract)]);
save();

const U = (s: string) => toUnits(s);
const caps: Caps = {
  perDay: U("50"),
  perProviderDay: U("20"),
  perKind: { job: U("20"), swap: U("10"), channel: U("10"), sub: U("10"), task: U("10"), buy: U("5") },
};
c.budgets ??= {};
if (!c.budgets.ava) {
  const b = await deploy("budget", [sv.address(accounts.owner), sv.address(accounts.ava), sv.address(TESTNET.usdc.sac), capsScVal(caps), sv.void()]);
  c.budgets.ava = { ...b, owner: accounts.owner, agent: accounts.ava, token: TESTNET.usdc.sac };
  save();
}

const registry = new RegistryClient(chain, c.registry.contract);
const intents = new IntentsClient(chain, c.intents.contract);
const budget = new BudgetClient(chain, c.budgets.ava.contract);

console.log("wiring:");
for (const k of ["escrow", "intents", "market"]) {
  if (await registry.isReporter(c[k].contract)) continue;
  const r = await registry.setReporter(deployer, c[k].contract, true);
  console.log(`  registry.set_reporter(${k}): ${r.hash}`);
  step(`registry.set_reporter(${k})`, r);
}
if ((await intents.blendFactory()) !== TESTNET.blend.poolFactory) {
  const r = await intents.setBlendFactory(deployer, TESTNET.blend.poolFactory);
  console.log(`  intents.set_blend_factory: ${r.hash}`);
  step("intents.set_blend_factory(Blend v2 testnet pool factory)", r);
}

console.log("team-run solvers:");
const solvers = [
  { w: "hana" as const, name: "Hana", model: "strategy: split (direct pair + best 1-2 hop routes)" },
  { w: "dul" as const, name: "Dul", model: "strategy: graph (best path up to 3 hops + split)" },
];
for (const s of solvers) {
  const kp = who(s.w);
  if (await registry.is(kp.publicKey(), Role.Solver)) {
    console.log(`  ${s.name} already registered`);
    continue;
  }
  const r = await registry.register(kp, { role: Role.Solver, name: s.name, endpoint: "jari-solver CLI (@jari/solver-sdk)", model: s.model, price: 0n, runByTeam: true });
  console.log(`  registry.register(${s.name}, Solver, run_by_team=true): ${r.hash}`);
  step(`registry.register(${s.name}, Solver, run_by_team=true)`, r);
}

console.log("USDC (Circle testnet, bought with XLM on Horizon's classic paths):");
for (const [w, amt] of [["owner", "40"], ["user2", "10"]] as const) {
  for (const r of await ensureUsdc(who(w), amt, w)) step(r.label, r);
}

const target = U("30");
const have = await tokenBalance(chain, TESTNET.usdc.sac, budget.id);
if (have < target && !(await budget.isRevoked())) {
  const r = await budget.fund(who("owner"), target - have);
  console.log(`  budget.fund(owner, ${(target - have) / 10_000_000n} USDC): ${r.hash}`);
  step(`budget.fund(owner -> Ava's budget, ${(target - have).toString()} units)`, r);
}
save();
console.log(`\nwrote ${DEPLOYMENTS}`);
for (const k of ["registry", "escrow", "intents", "market", "referee"]) console.log(`  ${k.padEnd(9)} ${c[k].contract}`);
console.log(`  budget    ${c.budgets.ava.contract} (owner ${accounts.owner.slice(0, 6)}…, agent Ava ${accounts.ava.slice(0, 6)}…)`);
