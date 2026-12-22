/**
 * pnpm e2e: the whole Pumasi loop, live on Stellar testnet, with real Claude
 * Haiku agents. Writes runs/e2e-<ts>.json (every tx hash, ledger, latency,
 * label, content hash) and runs/chat-<ts>.json (Ava's streamed transcript),
 * and copies every spec / schema / test file / result / report it used into
 * runs/content/<sha256>.
 *
 * Steps (Ava spends through a fresh budget unless a step says otherwise; the
 * budget contract can only pay, so steps where the buyer must also act later
 * as itself (accept, reject, cancel) use Ava's own wallet and say so):
 *   a  fresh budget, caps          b  Hazy research job, Schema check, 2 milestones
 *   a2 one MPP Charge paid call    c  Scout research job, quorum 2-of-3
 *   d  Coda code job, test runner  e  BuyerReview job (Ava's wallet)
 *   f  task bounty with dispute    g  buy a result (AES-256-GCM, key revealed on chain)
 *   h  subscription                i  resale through Relay over a channel + NotResellable
 *   j  swap intent + collect XLM   k  yield intent in Blend (start; closed after m)
 *   l  per-kind cap refusal        n  Ava chat (real Haiku tool use)
 *   m  revoke, settle in the wait, finalize, sweep, gateway refusal
 *   o  reputation of every agent
 *
 * Needs the PUMASI_*_SECRET keys in .env (pnpm run env) and ANTHROPIC_API_KEY
 * or ANTHROPIC_ENV_FILE. The agent server runs in this process on PORT
 * (default 8797 here) and is closed at the end; solver CLIs run as child
 * processes and are killed by PID.
 *
 * Partial runs: PUMASI_E2E_STEPS=a2,b (step a always runs), PUMASI_E2E_BUDGET
 * reuses a budget, PUMASI_E2E_FUND sets the fresh budget's funding in USDC
 * (default 6), PUMASI_E2E_OUT picks the output folder.
 */
import { spawn, execFileSync } from "node:child_process";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { Address, Asset, BASE_FEE, Contract, Horizon, Operation, SorobanDataBuilder, TransactionBuilder, rpc, scValToNative, xdr, type Keypair } from "@stellar/stellar-sdk";
import {
  BudgetClient,
  connect,
  MilestoneKind,
  TESTNET,
  explorer,
  fromUnits,
  sendUnsimulated,
  spendCalls,
  sv,
  toUnits,
  type Chain,
} from "../packages/sdk/dist/index.js";
import { startServer, teamKey, loadEnv, codaFile, schemaText, sha256, anthropicReady, type TxRecord } from "../packages/agent/src/index.ts";
import { deployBudget, demoCaps } from "./budgets.ts";
import { ROOT, atMost, readJson, sleep } from "./lib.ts";

loadEnv();
if (!anthropicReady()) {
  console.error("Setup required: ANTHROPIC_API_KEY (or ANTHROPIC_ENV_FILE pointing at a file that sets it)");
  process.exit(2);
}
const PORT = Number(process.env.PORT ?? 8797);
process.env.PORT = String(PORT);
const BLEND_USDC = "CAQCFVLOBK5GIULPNZRGATJJMIZL5BSP7X5YJVMGCPTUEPFM4AVSRCJU";
const BLEND_USDC_ASSET = new Asset("USDC", "GATALTGTWIOT6BUDBCZM3Q4OQ4BO2COLOAZ7IYSKPLC2PMSOPPGF5V56");
const BENCH_POOL = "CCEBVDYM32YNYCVNRXQKDFFPISJJCV557CDZEIRBEE4NCV4KHPQ44HGF";
const PAGE_A = process.env.PUMASI_E2E_URL ?? "https://en.wikipedia.org/wiki/Stellar_(payment_network)";
const PAGE_HARD = ["https://en.wikipedia.org/wiki/Byzantine_fault", "https://en.wikipedia.org/wiki/Ledger"];
const only = new Set((process.env.PUMASI_E2E_STEPS ?? "").split(",").filter(Boolean));
const want = (s: string) => only.size === 0 || only.has(s);

const ts = new Date().toISOString().replace(/[:.]/g, "-");
// partial runs (PUMASI_E2E_STEPS / PUMASI_E2E_BUDGET) write outside runs/ so only full runs are recorded
const outDir = process.env.PUMASI_E2E_OUT ?? (only.size || process.env.PUMASI_E2E_BUDGET ? `${ROOT}packages/agent/data/partial-runs/` : `${ROOT}runs/`);
const runFile = `${outDir}e2e-${ts}.json`;
const chatFile = `${outDir}chat-${ts}.json`;
const ser = (o: unknown) => JSON.parse(JSON.stringify(o, (_k, v) => (typeof v === "bigint" ? v.toString() : v)));
const d0 = readJson(`${ROOT}deployments/testnet.json`);
const run: any = {
  kind: "pumasi-e2e",
  network: "testnet",
  startedAt: new Date().toISOString(),
  model: "claude-haiku-5-5",
  contracts: { registry: d0.contracts.registry.contract, escrow: d0.contracts.escrow.contract, intents: d0.contracts.intents.contract, market: d0.contracts.market.contract },
  agentServer: `http://localhost:${PORT}`,
  notes: [] as string[],
  steps: {} as Record<string, any>,
  offChainRefusals: [] as any[],
  txs: [] as TxRecord[],
  content: [] as string[],
};
const save = () => {
  mkdirSync(outDir, { recursive: true });
  writeFileSync(runFile, JSON.stringify(ser(run), null, 2) + "\n");
};
const step = (k: string, v: any) => {
  run.steps[k] = { ...(run.steps[k] ?? {}), ...ser(v) };
  save();
};
const log = (m: string) => console.log(m);

// ------------------------------------------------------------------ a: fresh budget
const owner = teamKey("owner");
const deployer = teamKey("deployer");
const avaKp = teamKey("ava");
const known = d0.contracts.budgets.ava;
log("== a  fresh budget");
const reuse = process.env.PUMASI_E2E_BUDGET;
const nb: any = reuse
  ? { contract: reuse, reused: true }
  : await deployBudget(connect(d0).chain as any, {
      deployer,
      owner,
      agent: avaKp.publicKey(),
      token: TESTNET.usdc.sac,
      caps: demoCaps(),
      fund: toUnits(process.env.PUMASI_E2E_FUND ?? "6"),
      known: { wasmHash: known.wasmHash, uploadTx: known.uploadTx, uploadLedger: known.uploadLedger },
    });
const server = await startServer({ port: PORT, budget: nb.contract });
const c = server.ctx;
const p = c.p;
const chain: Chain = p.chain;
const tools = server.tools;
const relay = server.relay;
c.bus.on("tx", (t: TxRecord) => {
  if (!run.txs.some((x: TxRecord) => x.hash === t.hash)) run.txs.push(t);
  log(`  ${t.expect === "failed" ? "REFUSED " : ""}${t.label}\n      ${t.hash} @${t.ledger}${t.latencyMs ? ` ${t.latencyMs} ms` : ""}`);
  save();
});
const rec = (label: string, r: { hash: string; ledger: number; latencyMs?: number }, by?: string) => c.record({ label, hash: r.hash, ledger: r.ledger, latencyMs: r.latencyMs, by });
const refusal = (label: string, r: { hash: string; ledger: number }, reason: string, by?: string) => c.record({ label, hash: r.hash, ledger: r.ledger, expect: "failed", reason, by });
const used = new Set<string>();
const use = (...hs: (string | null | undefined)[]) => hs.forEach((h) => h && used.add(h));
/** Copy what was used into runs/content, plus the page text each verifier report names (verify:job re-runs the quote check on it). */
const publishUsed = () => {
  for (const h of [...used]) {
    if (!c.content.has(h)) continue;
    try {
      const t = c.content.getJson(h)?.check?.page?.textSha256;
      if (typeof t === "string") used.add(t);
    } catch {
      /* not JSON */
    }
  }
  return [...used].filter((h) => c.content.has(h)).map((h) => c.content.publish(h));
};

run.budget = reuse ? { contract: reuse, reused: true } : { contract: nb.contract, wasmHash: nb.wasmHash, owner: nb.owner, agent: nb.agent, caps: ser(nb.caps), funded: nb.funded };
if (reuse) run.notes.push(`partial run on the existing budget ${reuse} (PUMASI_E2E_BUDGET)`);
else if (nb.uploadTx !== known.uploadTx) rec(`budget wasm upload ${nb.wasmHash.slice(0, 10)}…`, { hash: nb.uploadTx, ledger: nb.uploadLedger });
if (!reuse) rec(`deploy a fresh budget ${nb.contract} (owner -> Ava, Circle USDC)`, { hash: nb.deployTx, ledger: nb.deployLedger }, "Deployer");
if (!reuse && nb.fundTx) rec(`owner funds the budget with ${fromUnits(BigInt(nb.funded!))} USDC`, nb.fundTx, "Owner");
step("a", { budget: run.budget, status: await tools.budgetStatus() });

// a2: one direct paid call (MPP Charge from Ava's own wallet; the request names the budget)
if (want("a2")) {
  log("== a2 MPP Charge paid call");
  const r: any = await tools.callProvider("hazy", { url: PAGE_A });
  step("a2", { note: "Direct call paid per call with MPP Charge: 402 challenge, Ava signs a USDC SAC transfer, Hazy's gateway verifies and broadcasts it, then works. Paid from Ava's own wallet (MPP pays from a key, not a contract); the request names the budget, and the gateway checks on chain that it is not revoked.", ...r });
  use(r.resultHash);
}

// ------------------------------------------------------------------ helpers
async function job(id: string) {
  const s = await tools.jobStatus(id);
  const j = await p.escrow.job(BigInt(id));
  use(j.specHash, ...j.milestones.flatMap((m) => [m.checkHash, m.resultHash, ...m.attestations.map((a) => a.reportHash)]));
  return s;
}
function balanceKey(sac: string, holder: string) {
  return xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: new Address(sac).toScAddress(),
      key: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Balance"), new Address(holder).toScVal()]),
      durability: xdr.ContractDataDurability.persistent,
    }),
  );
}
function dataKey(contract: string, key: xdr.ScVal) {
  return xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({ contract: new Address(contract).toScAddress(), key, durability: xdr.ContractDataDurability.persistent }));
}
/** Soroban data for a refused call: a simulated similar call's footprint + extra keys, resources widened. */
function widen(sim: rpc.Api.SimulateTransactionSuccessResponse, extra: xdr.LedgerKey[] = []): xdr.SorobanTransactionData {
  const b = sim.transactionData;
  const key = (k: xdr.LedgerKey) => k.toXDR("base64");
  const rw = new Map(b.getReadWrite().map((k) => [key(k), k]));
  for (const k of extra) rw.set(key(k), k);
  const ro = b.getReadOnly().filter((k) => !rw.has(key(k)));
  const built: any = b.build();
  const r = built.resources;
  return new SorobanDataBuilder(built)
    .setFootprint(ro, [...rw.values()])
    .setResources(Math.min(Number(r.instructions) * 2, 100_000_000), Number(r.diskReadBytes) * 2 + 20_000, Number(r.writeBytes) * 2 + 5_000)
    .setResourceFee(atMost(BigInt(sim.minResourceFee) * 3n + 1_000_000n))
    .build();
}
async function simulate(source: string, op: xdr.Operation, label: string) {
  const sim = await chain.simulate(source, op);
  if (rpc.Api.isSimulationError(sim)) throw chain.simError(sim, label);
  return sim;
}
async function decodedFailure(r: { hash: string; error?: any }) {
  return r.error ? { message: r.error.message, kind: r.error.detail?.kind, name: r.error.detail?.name, code: r.error.detail?.code } : null;
}
/** A solver's tx that reached the ledger and failed (e.g. a bid that lost a race): record it as a labelled failure. */
async function solverFailures(name: string, lines: any[], what: string) {
  for (const l of lines) {
    const m = l.event === "error" && /\[tx ([0-9a-f]{64})\]/.exec(String(l.message ?? ""));
    if (!m) continue;
    const res: any = await chain.server.getTransaction(m[1]);
    const code = /\(Error\(Contract, #(\d+)\)\)/.exec(String(l.message))?.[1];
    const errName = /intents\.(\w+)/.exec(String(l.message))?.[1] ?? "error";
    refusal(`${name}'s ${what} failed on chain: ${String(l.message).replace(/ \[tx [0-9a-f]{64}\]/, "")} (a real race between the two solvers, not staged)`, { hash: m[1], ledger: res.ledger ?? 0 }, `intents.${errName}${code ? ` (#${code})` : ""}`, name);
  }
}
function solverProcess(name: string, args: string[]) {
  const lines: any[] = [];
  const child = spawn(process.execPath, [`${ROOT}packages/solver-sdk/dist/cli.js`, ...args], { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"] });
  let buf = "";
  child.stdout.on("data", (ch) => {
    buf += ch;
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 1);
      try {
        const j = JSON.parse(line);
        lines.push(j);
        log(`  [${name}] ${j.event}${j.hash ? " " + j.hash : ""}${j.reason ? " - " + j.reason : ""}${j.message ? " - " + j.message : ""}`);
      } catch {
        lines.push({ raw: line });
      }
    }
  });
  let err = "";
  child.stderr.on("data", (ch) => (err += ch));
  const done = new Promise<{ code: number | null; lines: any[]; stderr: string }>((res) => child.on("exit", (code) => res({ code, lines, stderr: err.trim().slice(-2000) })));
  return { pid: child.pid!, child, lines, done };
}
const children: { pid: number; name: string }[] = [];
// on any failure: stop the solver CLIs this run started (by PID) and keep what was recorded
process.on("exit", () => {
  for (const k of children) {
    try {
      process.kill(k.pid, "SIGTERM");
    } catch {
      /* exited already */
    }
  }
});
process.on("uncaughtException", (e) => {
  run.error = { message: (e as Error).message, detail: (e as any).detail ?? null };
  save();
  console.error(e);
  process.exit(1);
});

// ------------------------------------------------------------------ b: Hazy, Schema check, 2 milestones
if (want("b")) {
  log("== b  research job with Hazy, Schema check, 2 milestones");
  const attempts: any[] = [];
  for (const url of [PAGE_A, ...PAGE_HARD]) {
    const o: any = await tools.openJob({ provider: "hazy", verification: "schema", url, milestones: 2, amount_usdc: 0.2 });
    const m1: any = await tools.deliverAndVerify(o.job, 1);
    let m2: any = null;
    if (m1.jobStatus === "Open") m2 = await tools.deliverAndVerify(o.job, 2);
    const final = await job(o.job);
    attempts.push({ url, open: o, m1, m2, final });
    const ok = m1.verdicts[0]?.pass === true && m2 && m2.verdicts[0]?.pass === false;
    if (ok) break;
    run.notes.push(`b: Hazy on ${url}: m1 ${m1.verdicts[0]?.pass ? "passed" : "failed"}, m2 ${m2 ? (m2.verdicts[0]?.pass ? "passed" : "failed") : "not reached"}; not the m1-pass / m2-fail case, so the job was re-run on a harder page.`);
  }
  step("b", { goal: "m1 (outline) passes, m2 (facts with exact quotes) fails and is refunded; job Frozen", attempts });
}

// ------------------------------------------------------------------ c: Scout, quorum 2-of-3
let quorumJob: string | null = null;
if (want("c")) {
  log("== c  research job with Scout, quorum 2-of-3");
  const o: any = await tools.openJob({ provider: "scout", verification: "quorum", url: PAGE_A, instructions: "What Stellar is, who runs it, and key dates and numbers.", milestones: 1, amount_usdc: 0.3 });
  const m1: any = await tools.deliverAndVerify(o.job, 1);
  quorumJob = o.job;
  step("c", { open: o, m1, final: await job(o.job) });
}

// ------------------------------------------------------------------ d: Coda, test runner, verify:job
if (want("d")) {
  log("== d  code job with Coda, TestHash");
  const o: any = await tools.openJob({ provider: "coda", verification: "tests", milestones: 1, amount_usdc: 0.3 });
  const m1: any = await tools.deliverAndVerify(o.job, 1);
  const final = await job(o.job);
  publishUsed();
  let verifyJob = "";
  try {
    verifyJob = execFileSync(process.execPath, ["--import", "tsx", `${ROOT}scripts/verify-job.ts`, o.job], { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  } catch (e: any) {
    verifyJob = `FAILED (exit ${e.status}):\n${e.stdout ?? ""}${e.stderr ?? ""}`;
  }
  log(verifyJob.split("\n").map((l) => `  | ${l}`).join("\n"));
  step("d", { open: o, m1, final, verifyJob: verifyJob.trim().split("\n") });
}

// ------------------------------------------------------------------ e: BuyerReview (Ava's wallet)
if (want("e")) {
  log("== e  BuyerReview job (Ava's own wallet: the buyer must accept)");
  const spec = JSON.stringify({ kind: "research", url: PAGE_A, instructions: "Three facts about how Stellar reaches consensus.", milestones: [{ title: "facts, reviewed by the buyer" }] }, null, 2) + "\n";
  const specHash = c.content.put(spec);
  const checkHash = c.content.put(schemaText("research-facts"));
  const r = await p.escrow.openJob(avaKp, {
    provider: c.address("scout"),
    token: TESTNET.usdc.sac,
    specHash,
    milestones: [{ amount: toUnits("0.2"), kind: MilestoneKind.BuyerReview, checkHash, verifiers: [], threshold: 0, fee: 0n }],
    deadline: BigInt(Math.floor(Date.now() / 1000) + 3600),
  });
  const id = r.returnValue.toString();
  rec(`Ava (own wallet) opens BuyerReview job #${id} with Scout, 0.2 USDC`, r, "Ava");
  const w: any = await server.services.work("scout", id, 0);
  const acc = await p.escrow.accept(avaKp, BigInt(id), 0);
  rec(`Ava reviews Scout's delivery on job #${id} and accepts: 0.2 USDC to Scout`, acc, "Ava");
  step("e", { note: "BuyerReview needs the buyer to call accept, so Ava's own wallet is the buyer here (the budget contract can only pay).", job: id, delivered: { resultHash: w.resultHash, tx: w.deliverTx }, final: await job(id) });
}

// ------------------------------------------------------------------ f: task bounty, reject, dispute, arbiter
if (want("f")) {
  log("== f  task bounty: post, claim, submit, reject, dispute, resolve");
  const coda = teamKey("coda");
  const arbiter = teamKey("verTests");
  const spec = JSON.stringify({ kind: "code", name: "slugify", spec: codaFile("slugify.md"), testFile: "slugify.test.mjs", testSha256: sha256(codaFile("slugify.test.mjs")) }, null, 2) + "\n";
  const specHash = c.content.put(spec);
  c.content.put(codaFile("slugify.test.mjs"));
  use(specHash, sha256(codaFile("slugify.test.mjs")));
  const post = await p.escrow.postTask(avaKp, { token: TESTNET.usdc.sac, reward: toUnits("0.2"), specHash, freeSubmissions: 1, deposit: toUnits("0.05"), arbiter: arbiter.publicKey(), minPassed: 1, deadline: BigInt(Math.floor(Date.now() / 1000) + 3600) });
  const task = post.returnValue.toString();
  rec(`Ava (own wallet) posts task #${task}: slugify, reward 0.2 USDC, arbiter = Test runner, min 1 passed milestone to claim`, post, "Ava");
  const cl = await p.escrow.claimTask(coda, BigInt(task));
  rec(`Coda claims task #${task} (its passed milestones meet the on-chain minimum)`, cl, "Coda");
  const { code: write } = await import("../packages/agent/src/providers.ts");
  const out = await write({ spec: codaFile("slugify.md"), testFile: codaFile("slugify.test.mjs") });
  const { stripFence, testsCheck } = await import("../packages/agent/src/index.ts");
  const codeText = stripFence(out.code);
  const resultHash = c.content.put(codeText);
  use(resultHash);
  const sub = await p.escrow.submit(coda, BigInt(task), resultHash);
  rec(`Coda submits #${task}/0 (code ${resultHash.slice(0, 10)}…)`, sub, "Coda");
  const rej = await p.escrow.rejectSubmission(avaKp, BigInt(task), 0);
  rec(`Ava rejects submission #${task}/0 (on purpose, to exercise the dispute path)`, rej, "Ava");
  const dis = await p.escrow.dispute(coda, BigInt(task), 0);
  rec(`Coda disputes the rejection of #${task}/0 inside the window`, dis, "Coda");
  const t = await testsCheck(codeText, codaFile("slugify.test.mjs"));
  const report = { pumasiReport: 1, arbiter: "Test runner", task, sub: 0, check: t, decision: t.pass ? "worker wins: the committed tests pass" : "owner wins: the committed tests fail", at: new Date().toISOString() };
  const reportHash = c.content.putJson(report);
  use(reportHash);
  const res = await p.escrow.resolve(arbiter, BigInt(task), 0, t.pass);
  rec(`Arbiter (Test runner) resolves #${task}/0: ${t.pass ? "worker wins" : "owner wins"} after node --test (report ${reportHash.slice(0, 10)}…)`, res, "Test runner");
  step("f", { note: "Ava's own wallet owns the task (reject needs the owner's signature).", task, resultHash, arbiterReport: reportHash, testsPass: t.pass, final: ser(await p.escrow.task(BigInt(task))) });
}

// ------------------------------------------------------------------ g: buy a result
if (want("g") && quorumJob) {
  log("== g  buy a result through the budget");
  const scout = teamKey("scout");
  const j = await p.escrow.job(BigInt(quorumJob));
  const plain = c.content.get(j.milestones[0].resultHash!);
  const K = randomBytes(32);
  const iv = randomBytes(12);
  const ci = createCipheriv("aes-256-gcm", K, iv);
  const ct = Buffer.concat([ci.update(plain), ci.final()]);
  const blob = Buffer.concat([iv, ci.getAuthTag(), ct]);
  const ctHash = c.content.put(blob);
  const keyHash = createHash("sha256").update(K).digest("hex");
  use(ctHash);
  const call = spendCalls.lockPurchase(c.budgetId, p.escrow, { provider: scout.publicKey(), token: TESTNET.usdc.sac, amount: toUnits("0.05"), keyHash, ctHash, expiry: BigInt(Math.floor(Date.now() / 1000) + 1800) });
  const lock = await c.budget.spend(avaKp, call, (x) => BigInt(x));
  const pid = lock.returnValue.toString();
  rec(`Ava locks purchase #${pid} through the budget: 0.05 USDC for Scout's verified result of job #${quorumJob} (ct ${ctHash.slice(0, 10)}…)`, lock, "Ava");
  const rv = await p.escrow.reveal(scout, BigInt(pid), K.toString("hex"));
  rec(`Scout reveals the key for purchase #${pid}: 0.05 USDC released to Scout`, rv, "Scout");
  const pu = await p.escrow.purchase(BigInt(pid));
  const key = Buffer.from(pu.key!, "hex");
  const got = c.content.get(pu.ctHash);
  const de = createDecipheriv("aes-256-gcm", key, got.subarray(0, 12));
  de.setAuthTag(got.subarray(12, 28));
  const out = Buffer.concat([de.update(got.subarray(28)), de.final()]);
  const okKey = createHash("sha256").update(key).digest("hex") === pu.keyHash;
  const okCt = sha256(got) === pu.ctHash;
  const okPlain = sha256(out) === j.milestones[0].resultHash;
  step("g", { purchase: ser(pu), checks: { keyHashMatches: okKey, ctHashMatches: okCt, decryptedEqualsVerifiedResult: okPlain }, decryptedSha256: sha256(out) });
  if (!(okKey && okCt && okPlain)) throw new Error("g: decryption checks failed");
}

// ------------------------------------------------------------------ h: subscription
let scoutPlan: bigint | null = null;
let codaPlan: bigint | null = null;
if (want("h") || want("i")) {
  log("== h  plans and a subscription");
  const scout = teamKey("scout");
  const coda = teamKey("coda");
  const lp = await p.market.listPlan(scout, { token: TESTNET.usdc.sac, name: "Scout research calls", callsPerPeriod: 20, pricePerPeriod: toUnits("0.1"), periodSecs: 600n, resale: true, wholesalePerCall: toUnits("0.01"), royaltyBps: 1000 });
  scoutPlan = lp.returnValue;
  rec(`Scout lists plan #${scoutPlan}: 0.1 USDC per 600 s period, resale allowed, wholesale 0.01 USDC per call, royalty 10%`, lp, "Scout");
  const lc = await p.market.listPlan(coda, { token: TESTNET.usdc.sac, name: "Coda code calls", callsPerPeriod: 10, pricePerPeriod: toUnits("0.2"), periodSecs: 600n, resale: false, wholesalePerCall: 0n, royaltyBps: 0 });
  codaPlan = lc.returnValue;
  rec(`Coda lists plan #${codaPlan}: resale NOT allowed`, lc, "Coda");
  relay.scoutPlan = scoutPlan;
  if (want("h")) {
    const sb = await p.market.subscribe(avaKp, scoutPlan, 2);
    const sid = sb.returnValue;
    rec(`Ava (own wallet) subscribes to plan #${scoutPlan} for 2 periods: 0.2 USDC prepaid`, sb, "Ava");
    const w: any = await tools.callProvider("scout", { url: PAGE_A, instructions: "Two facts for the subscriber's first period." }).catch((e) => ({ error: (e as Error).message }));
    const receipt = { pumasiPeriodReceipt: 1, sub: sid.toString(), period: 0, delivered: w.resultHash ?? null, mppPayment: w.payment?.reference ?? null, at: new Date().toISOString() };
    const receiptHash = c.content.putJson(receipt);
    use(receiptHash, w.resultHash);
    const cp = await p.market.claimPeriod(scout, sid, 0, receiptHash);
    rec(`Scout claims period 0 of sub #${sid} with receipt ${receiptHash.slice(0, 10)}…: 0.1 USDC`, cp, "Scout");
    const cn = await p.market.cancelSub(avaKp, sid);
    rec(`Ava cancels sub #${sid}: the unbegun period is refunded (${fromUnits(cn.returnValue)} USDC)`, cn, "Ava");
    step("h", { note: "cancel_sub needs the subscriber's signature, so Ava's own wallet subscribes.", scoutPlan, codaPlan, sub: ser(await p.market.sub(sid)), refunded: cn.returnValue });
  }
}

// ------------------------------------------------------------------ i: resale through Relay
let channelId: string | null = null;
if (want("i") && scoutPlan !== null && codaPlan !== null) {
  log("== i  resale: Relay buys wholesale, Ava pays per call over a channel");
  const relayKp = teamKey("relay");
  const bw = await p.market.buyWholesale(relayKp, scoutPlan, 50);
  rec(`Relay buys 50 wholesale calls of plan #${scoutPlan}: 0.5 USDC to Scout`, bw, "Relay");
  relay.every = 6;
  const ch: any = await tools.openChannel(scoutPlan.toString(), 0.3);
  channelId = ch.channel;
  const calls: any[] = [];
  const nCalls = Number(process.env.PUMASI_E2E_CALLS ?? 12);
  for (let k = 0; k < nCalls; k++) {
    const r: any = await tools.callViaChannel(channelId!, { url: PAGE_A, instructions: `Metered call ${k + 1}: one short fact set.` });
    calls.push({ call: r.call, cumulative: r.cumulative, resultHash: r.resultHash, allocation: r.scoutAllocation, settle: r.settle ?? null });
    use(r.resultHash);
    log(`  call ${r.call}: ${r.cumulative}, Scout allocation ${JSON.stringify(r.scoutAllocation)}${r.settle ? `, settled ${r.settle.hash}` : ""}`);
  }
  const chain1 = ser(await p.market.channel(BigInt(channelId!)));
  // refusal: a channel reselling Coda's plan (resale false) through the budget
  const good = spendCalls.openChannel(c.budgetId, p.market, { payee: relayKp.publicKey(), token: TESTNET.usdc.sac, deposit: toUnits("0.3"), commitKey: "11".repeat(32), plan: scoutPlan, pricePerCall: toUnits("0.02"), refundWait: 120n });
  const bad = spendCalls.openChannel(c.budgetId, p.market, { payee: relayKp.publicKey(), token: TESTNET.usdc.sac, deposit: toUnits("0.3"), commitKey: "11".repeat(32), plan: codaPlan, pricePerCall: toUnits("0.02"), refundWait: 120n });
  const sim = await simulate(avaKp.publicKey(), c.budget.spendOp(good), "simulate the same channel on Scout's plan");
  const planKey = dataKey(p.market.id, xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Plan"), xdr.ScVal.scvU64(xdr.Uint64.fromString(codaPlan.toString()))]));
  const nr = await sendUnsimulated(chain, avaKp, c.budgetId, "spend", c.budget.spendArgs(bad), widen(sim, [planKey]), "channel reselling Coda's plan");
  refusal(`Ava opens a channel to Relay reselling Coda's plan #${codaPlan} (resale false) through the budget`, nr, "market.NotResellable expected", "Ava");
  const simBad = await chain.simulate(avaKp.publicKey(), c.budget.spendOp(bad));
  step("i", {
    wholesale: { plan: scoutPlan, calls: 50 },
    channel: ch,
    calls,
    settles: relay.state(channelId!).settles,
    royaltyRule: "royalty = delta x royalty_bps / 10000 (bps 1000)",
    channelOnChain: chain1,
    plan: ser(await p.market.plan(scoutPlan)),
    notResellable: { hash: nr.hash, ledger: nr.ledger, successful: nr.successful, decoded: await decodedFailure(nr), simulation: rpc.Api.isSimulationError(simBad) ? chain.simError(simBad, "spend", c.budgetId).message : "simulation passed (unexpected)", footprint: "simulation of the same spend on Scout's resale plan, plus Coda's Plan entry" },
  });
}

// ------------------------------------------------------------------ j: swap intent through the budget + collect
let swapId: string | null = null;
if (want("j")) {
  log("== j  swap intent through the budget, two team solvers");
  const ps: any = await tools.postSwap(1, { bidLedgers: 10, fillLedgers: 60 });
  swapId = ps.intent;
  const hana = solverProcess("Hana", ["--identity", "pumasi-hana", "--name", "Hana", "--strategy", "graph", "--intent", swapId!]);
  const dul = solverProcess("Dul", ["--identity", "pumasi-dul", "--name", "Dul", "--strategy", "split", "--intent", swapId!]);
  children.push({ pid: hana.pid, name: "Hana" }, { pid: dul.pid, name: "Dul" });
  const [hr, dr] = await Promise.all([hana.done, dul.done]);
  for (const [n, r] of [["Hana", hr], ["Dul", dr]] as const) for (const l of r.lines) if ((l.event === "bid" || l.event === "settle") && l.hash) rec(`${n} ${l.event}s on swap intent #${swapId}${l.promisedOut ? ` (promises ${fromUnits(BigInt(l.promisedOut))} XLM)` : ""}`, { hash: l.hash, ledger: l.ledger, latencyMs: l.latencyMs }, n);
  await solverFailures("Dul", dr.lines, `bid on #${swapId}`);
  await solverFailures("Hana", hr.lines, `bid on #${swapId}`);
  const st: any = await tools.settleStatus(swapId!, 60);
  const xlmBefore = await p.chain.read(d0.tokens.xlm, "balance", [sv.address(c.budgetId)], (v) => BigInt(scValToNative(v)));
  const col = await c.budget.collect(owner, d0.tokens.xlm);
  rec(`Owner collects ${fromUnits(col.returnValue)} XLM of swap output from the budget (collect, budget v2)`, col, "Owner");
  step("j", { post: ps, solvers: { Hana: hr, Dul: dr }, status: st, receipt: ser(await p.intents.receipt(BigInt(swapId!))), collect: { xlmInBudget: xlmBefore, collected: col.returnValue } });
}

// ------------------------------------------------------------------ k: yield (start)
let yieldId: bigint | null = null;
if (want("k")) {
  log("== k  yield intent in Blend (Ava's own wallet: Blend testnet USDC is not the budget token)");
  const horizon = new Horizon.Server(TESTNET.horizonUrl);
  const acct = await horizon.loadAccount(avaKp.publicKey());
  const hasTrust = acct.balances.some((b: any) => b.asset_code === "USDC" && b.asset_issuer === BLEND_USDC_ASSET.issuer);
  if (!hasTrust) {
    const t = new TransactionBuilder(acct, { fee: BASE_FEE, networkPassphrase: TESTNET.passphrase }).addOperation(Operation.changeTrust({ asset: BLEND_USDC_ASSET })).setTimeout(60).build();
    t.sign(avaKp);
    const r = await horizon.submitTransaction(t);
    rec("Ava trusts Blend testnet USDC (classic trustline)", { hash: r.hash, ledger: r.ledger });
  }
  const router = d0.external.soroswapRouter;
  const xlmIn = toUnits("25");
  const outs = await chain.read(router, "router_get_amounts_out", [sv.i128(xlmIn), sv.addresses([d0.tokens.xlm, BLEND_USDC])], (v) => (scValToNative(v) as bigint[]).map(BigInt));
  const minOut = (outs[1] * 99n) / 100n;
  const sw = await chain.submit(avaKp, chain.call(router, "swap_exact_tokens_for_tokens", [sv.i128(xlmIn), sv.i128(minOut), sv.addresses([d0.tokens.xlm, BLEND_USDC]), sv.address(avaKp.publicKey()), sv.u64(BigInt(Math.floor(Date.now() / 1000) + 300))]), { label: "soroswap swap XLM -> Blend USDC" });
  rec(`Ava swaps 25 XLM for >= ${fromUnits(minOut)} Blend testnet USDC on Soroswap (pools not ours)`, sw, "Ava");
  const bal = await chain.read(BLEND_USDC, "balance", [sv.address(avaKp.publicKey())], (v) => BigInt(scValToNative(v)));
  const amount = (bal / 10_000_000n) * 10_000_000n || bal;
  const py = await p.intents.postYield(avaKp, { token: BLEND_USDC, amount, benchPool: BENCH_POOL, solverBps: 3000, minSecs: 180n });
  yieldId = py.returnValue;
  rec(`Ava posts yield intent #${yieldId}: ${fromUnits(amount)} Blend USDC, benchmark TestnetV2, solver share 30% of surplus, min 180 s`, py, "Ava");
  const take = solverProcess("Hana/yield", ["--identity", "pumasi-hana", "--name", "Hana", "--yield", yieldId.toString(), "--pools", BENCH_POOL]);
  children.push({ pid: take.pid, name: "Hana/yield" });
  const tr = await take.done;
  for (const l of tr.lines) if (l.event === "yield_take") rec(`Hana takes yield intent #${yieldId} into Blend pool ${String(l.pool).slice(0, 6)}… (est. supply APR ${(l.supplyApr * 100).toFixed(2)}%)`, { hash: l.hash, ledger: l.ledger, latencyMs: l.latencyMs }, "Hana");
  step("k", { note: "Blend testnet USDC (CAQC…) is a different token from the budget's Circle USDC, so Ava's own wallet posts the yield intent. Candidate pools: only TestnetV2 (the benchmark), so surplus is expected to be ~0.", swapForBlendUsdc: { xlmIn, minOut, routerQuote: outs[1] }, posted: { id: yieldId, amount }, solver: tr, intent: ser(await p.intents.yieldIntent(yieldId)) });
}

// ------------------------------------------------------------------ l: per-kind cap refusal
if (want("l")) {
  log("== l  per-kind cap refusal through the budget");
  try {
    await tools.openJob({ provider: "scout", verification: "schema", url: PAGE_A, milestones: 1, amount_usdc: 3.5 });
    run.notes.push("l: the server-side cap did not refuse a 3.5 USDC job (unexpected)");
  } catch (e) {
    run.offChainRefusals.push({ label: "server-side cap: Ava asks for a 3.5 USDC job, the agent server refuses before any tx", code: (e as any).code, error: (e as Error).message });
  }
  const st = await c.budget.status();
  const onJob = await c.budget.spentOn("job");
  const capJob = st.caps.perKind.job!;
  const amount = capJob - onJob + toUnits("0.5");
  const specHash = c.content.put(JSON.stringify({ kind: "research", url: PAGE_A, instructions: "over-cap probe", milestones: [{ title: "facts" }] }, null, 2) + "\n");
  const checkHash = c.content.put(schemaText("research-facts"));
  const mk = (amt: bigint) =>
    spendCalls.openJob(c.budgetId, p.escrow, { provider: c.address("scout"), token: TESTNET.usdc.sac, specHash, milestones: [{ amount: amt, kind: MilestoneKind.Schema, checkHash, verifiers: [c.address("verSchema")], threshold: 1, fee: 100_000n }], deadline: BigInt(Math.floor(Date.now() / 1000) + 3600) });
  const sim = await simulate(avaKp.publicKey(), c.budget.spendOp(mk(toUnits("0.1"))), "simulate a small job with Scout");
  const over = mk(amount);
  const r = await sendUnsimulated(chain, avaKp, c.budgetId, "spend", c.budget.spendArgs(over), widen(sim), "over-cap job");
  refusal(`Ava opens a ${fromUnits(over.amount)} USDC job with Scout through the budget: jobs today ${fromUnits(onJob)} + ${fromUnits(over.amount)} > per-kind cap ${fromUnits(capJob)}`, r, "budget.CapPerKind expected", "Ava");
  step("l", { capJob, spentOnJobs: onJob, attempted: over.amount, tx: { hash: r.hash, ledger: r.ledger, successful: r.successful, decoded: await decodedFailure(r) }, footprint: "simulation of the same spend with a 0.1 USDC milestone" });
}

// ------------------------------------------------------------------ n: Ava chat
if (want("n")) {
  log("== n  Ava chat (Claude Haiku, real tool use)");
  const nextSwap = (await p.intents.count()).toString();
  const w1 = solverProcess("Hana/watch", ["--identity", "pumasi-hana", "--name", "Hana", "--strategy", "graph", "--from", nextSwap]);
  const w2 = solverProcess("Dul/watch", ["--identity", "pumasi-dul", "--name", "Dul", "--strategy", "split", "--from", nextSwap]);
  children.push({ pid: w1.pid, name: "Hana/watch" }, { pid: w2.pid, name: "Dul/watch" });
  const message = `Hi Ava. Please do this in order:
1. List the providers.
2. Get facts with exact quotes about ${PAGE_A}, schema-verified, one milestone of 0.2 USDC. Quote first and hire the cheapest provider that fits; if its work fails verification, re-hire a better one.
3. Swap 0.5 USDC to XLM with a swap intent and wait for it to settle.
4. Finish with my budget status.`;
  const transcript: any = { kind: "pumasi-chat", startedAt: new Date().toISOString(), endpoint: `${server.url}/api/chat`, model: "claude-haiku-5-5", budget: c.budgetId, message, events: [] as any[] };
  const res = await fetch(`${server.url}/api/chat`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message }) });
  if (!res.ok || !res.body) throw new Error(`chat HTTP ${res.status}: ${await res.text()}`);
  const dec = new TextDecoder();
  let buf = "";
  let text = "";
  for await (const chunk of res.body as any) {
    buf += dec.decode(chunk, { stream: true });
    let i;
    while ((i = buf.indexOf("\n\n")) >= 0) {
      const block = buf.slice(0, i);
      buf = buf.slice(i + 2);
      const ev = /^event: (.+)$/m.exec(block)?.[1];
      const data = /^data: (.*)$/m.exec(block)?.[1];
      if (!ev || data === undefined) continue;
      const parsed = JSON.parse(data);
      transcript.events.push({ t: Date.now(), event: ev, data: parsed });
      if (ev === "text") {
        text += parsed.delta;
        process.stdout.write(parsed.delta);
      } else if (ev === "tool_call") log(`\n  -> ${parsed.name} ${JSON.stringify(parsed.input)}`);
      else if (ev === "tool_result") log(`  <- ${parsed.name} ${parsed.ok ? "ok" : `FAILED ${parsed.code}: ${parsed.error}`} (${parsed.ms} ms)`);
      else if (ev === "error") log(`  !! ${parsed.code}: ${parsed.error}`);
    }
  }
  transcript.finishedAt = new Date().toISOString();
  transcript.assistantText = text;
  transcript.toolCalls = transcript.events.filter((e: any) => e.event === "tool_call").map((e: any) => e.data.name);
  transcript.txs = transcript.events.filter((e: any) => e.event === "tx").map((e: any) => e.data);
  writeFileSync(chatFile, JSON.stringify(transcript, null, 2) + "\n");
  for (const k of [w1, w2]) {
    try {
      process.kill(k.pid, "SIGTERM");
    } catch {
      /* already gone */
    }
  }
  await Promise.all([w1.done, w2.done]);
  for (const k of [w1, w2]) for (const l of k.lines) if ((l.event === "bid" || l.event === "settle") && l.hash) rec(`${l.solver} ${l.event}s on swap intent #${l.intent} (posted by Ava in the chat)`, { hash: l.hash, ledger: l.ledger, latencyMs: l.latencyMs }, l.solver);
  await solverFailures("Hana", w1.lines, "bid in the chat's swap");
  await solverFailures("Dul", w2.lines, "bid in the chat's swap");
  for (const t of transcript.txs) if (/opens job #(\d+)/.test(t.label)) await job(/opens job #(\d+)/.exec(t.label)![1]);
  const col = await c.budget.collect(owner, d0.tokens.xlm);
  if (col.returnValue > 0n) rec(`Owner collects ${fromUnits(col.returnValue)} XLM from the chat's swap`, col, "Owner");
  step("n", { file: chatFile.slice(ROOT.length), toolCalls: transcript.toolCalls, txs: transcript.txs.length, usage: transcript.events.find((e: any) => e.event === "done")?.data });
}

// ------------------------------------------------------------------ m: revoke
if (want("m") && channelId) {
  log("== m  revoke");
  const pre: any = await tools.callViaChannel(channelId, { url: PAGE_A, instructions: "Call 13, made before the revoke." });
  use(pre.resultHash);
  const before = await c.budget.status();
  // footprint for the post-revoke refusal, simulated while the budget is still live
  const probeSpec = c.content.put(JSON.stringify({ kind: "research", url: PAGE_A, instructions: "post-revoke probe", milestones: [{ title: "facts" }] }, null, 2) + "\n");
  const probe = spendCalls.openJob(c.budgetId, p.escrow, { provider: c.address("scout"), token: TESTNET.usdc.sac, specHash: probeSpec, milestones: [{ amount: toUnits("0.1"), kind: MilestoneKind.Schema, checkHash: c.content.put(schemaText("research-facts")), verifiers: [c.address("verSchema")], threshold: 1, fee: 100_000n }], deadline: BigInt(Math.floor(Date.now() / 1000) + 3600) });
  const probeSim = await simulate(avaKp.publicKey(), c.budget.spendOp(probe), "simulate a small job before the revoke");
  const rv: any = await tools.run("revoke_budget", {}, "owner");
  const chClosing = await p.market.channel(BigInt(channelId));
  const st = await relay.settle(channelId, "pre-revoke commitment, settled during the refund wait");
  let afterRevoke: any = null;
  try {
    await tools.callProvider("scout", { url: PAGE_A });
    afterRevoke = { unexpected: "the gateway served a call for a revoked budget" };
  } catch (e) {
    afterRevoke = { code: (e as any).code, error: (e as Error).message };
    run.offChainRefusals.push({ label: "after revoke: Ava's paid call names the revoked budget; Scout's gateway refuses before any 402/payment", ...afterRevoke });
  }
  let agentAfter: any = null;
  try {
    await tools.openJob({ provider: "scout", verification: "schema", url: PAGE_A, milestones: 1, amount_usdc: 0.1 });
  } catch (e) {
    agentAfter = { code: (e as any).code ?? (e as any).detail?.name, error: (e as Error).message };
  }
  const rr = await sendUnsimulated(chain, avaKp, c.budgetId, "spend", c.budget.spendArgs(probe), widen(probeSim), "spend after revoke");
  refusal(`Ava tries to open a 0.11 USDC job through the revoked budget`, rr, "budget.Revoked expected", "Ava");
  agentAfter = { ...agentAfter, onChain: { hash: rr.hash, ledger: rr.ledger, successful: rr.successful, decoded: await decodedFailure(rr) } };
  const waitUntil = Number(chClosing.closingAt);
  log(`  waiting for the channel's refund wait (closing_at ${new Date(waitUntil * 1000).toISOString()})`);
  while (Date.now() / 1000 < waitUntil + 6) await sleep(5000);
  const fin = await p.market.finalize(owner, BigInt(channelId));
  rec(`Finalize channel #${channelId} after the refund wait: unsettled deposit back to the budget`, fin, "Owner");
  const sw = await c.budget.sweep(owner);
  rec(`Sweep the revoked budget: ${fromUnits(sw.returnValue)} USDC refunded from the channel goes to the owner`, sw, "Owner");
  step("m", { balanceBefore: before.balance, revoke: rv, channelAtRevoke: ser(chClosing), settleDuringWait: st, gatewayAfterRevoke: afterRevoke, agentSpendAfterRevoke: agentAfter, finalChannel: ser(await p.market.channel(BigInt(channelId))), swept: sw.returnValue, statusAfter: ser(await c.budget.status()) });
}

// ------------------------------------------------------------------ k: close the yield
if (want("k") && yieldId !== null) {
  const y = await p.intents.yieldIntent(yieldId);
  const until = Number(y.startedAt + y.minSecs);
  while (Date.now() / 1000 < until + 8) await sleep(5000);
  const cl = await p.intents.closeYield(avaKp, yieldId);
  const yc = await p.intents.yieldIntent(yieldId);
  rec(`Ava closes yield intent #${yieldId} after ${Number(yc.closedAt - yc.startedAt)} s: got ${fromUnits(yc.got)} vs benchmark ${fromUnits(yc.benchmark)} Blend USDC, solver ${fromUnits(yc.solverOut)}`, cl, "Ava");
  step("k", { closed: ser(yc), benchmarkVsGot: { principal: yc.amount, got: yc.got, benchmark: yc.benchmark, surplus: yc.surplus, userOut: yc.userOut, solverOut: yc.solverOut, secs: yc.closedAt - yc.startedAt } });
}

// ------------------------------------------------------------------ o: reputation
// a partial run that skipped m leaves no money behind: the owner revokes its fresh budget
if (!reuse && !(want("m") && channelId)) {
  log("== end: revoke the partial run's budget (m was not run)");
  step("end", { revoke: await tools.run("revoke_budget", {}, "owner") });
}
log("== o  reputation");
const repOf: Record<string, any> = {};
for (const who of ["scout", "coda", "hazy", "relay", "verSchema", "verTests", "ver1", "ver2", "ver3"] as const) repOf[who] = ser(await p.registry.rep(c.address(who)));
for (const who of ["hana", "dul"] as const) repOf[who] = ser(await p.registry.rep(c.address(who)));
step("o", { reputation: repOf });

// ------------------------------------------------------------------ content, close
run.content.push(...publishUsed());
run.finishedAt = new Date().toISOString();
save();
for (const k of children) {
  try {
    process.kill(k.pid, 0);
    process.kill(k.pid, "SIGTERM");
    log(`  stopped ${k.name} (pid ${k.pid})`);
  } catch {
    /* exited already */
  }
}
await server.close();
log(`\nwrote ${runFile.slice(ROOT.length)}${want("n") ? ` and ${chatFile.slice(ROOT.length)}` : ""}`);
for (const t of run.txs) log(`  ${t.expect === "failed" ? "x" : "+"} ${t.label}\n      ${explorer.tx(t.hash)}`);
process.exit(0);
