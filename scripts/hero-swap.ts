/**
 * The hero run, live on testnet.
 *
 * Part A (hero): Ava, through her owner-capped budget, posts "swap 5 USDC ->
 * XLM". signed_min is Horizon's strict-send quote for exactly 5 USDC taken
 * now (raw JSON kept in runs/quotes/<sha256>.json; the sha256 is the on-chain
 * quote_hash). Hana (split) and Dul (graph), two separate pumasi-solver
 * processes with their own keys, bid; the best bid wins and settles.
 *
 * Part B (labelled refusals): user2 posts a direct 1 USDC intent. Hana runs
 * the `direct` strategy with a forced bid at the signed floor. Then, on chain
 * and on purpose: Dul (not the winner) tries to settle -> NotWinner; Hana
 * settles through the direct pair -> BelowReference. Both are sent without
 * simulating that exact call (simulation refuses a failing call), using the
 * footprint of a simulation of the winning route plus the direct pair's
 * entries. Then Hana settles with the split strategy, which passes.
 *
 * Everything is written to runs/hero-<timestamp>.json.
 *
 *   pnpm hero                      # full run
 *   pnpm hero --resume runs/x.json # finish a run whose part A already settled
 */
import { spawn } from "node:child_process";
import { writeFileSync, mkdirSync } from "node:fs";
import { Address, Contract, SorobanDataBuilder, rpc, scValToNative, xdr } from "@stellar/stellar-sdk";
import {
  TESTNET,
  explorer,
  fromUnits,
  sendUnsimulated,
  spendCalls,
  strictSendQuote,
  sv,
  toSwapSettled,
  toUnits,
  tokenBalance,
  txEvents,
  type Intent,
  type Leg,
} from "../packages/sdk/src/index.ts";
import { PairGraph, plan as planRoute } from "../packages/solver-sdk/src/index.ts";
import { existsSync } from "node:fs";
import { ROOT, atMost, pumasi, readJson, sleep, who, writeJson } from "./lib.ts";

const p = pumasi();
const d = p.deployment;
const USDC = d.tokens.usdc;
const XLM = d.tokens.xlm;
const usdcClassic = { code: TESTNET.usdc.code, issuer: TESTNET.usdc.issuer };
const resumeArg = process.argv.indexOf("--resume");
const resumeFile = resumeArg >= 0 ? process.argv[resumeArg + 1] : undefined;
if (resumeFile && !existsSync(resumeFile)) throw new Error(`no run file ${resumeFile}`);
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const runFile = resumeFile ?? `${ROOT}runs/hero-${stamp}.json`;
const BID_LEDGERS = 12;
const FILL_LEDGERS = 60;
const SOLVER_BPS = 3000;

const run: any = resumeFile ? readJson(resumeFile) : {
  kind: "pumasi-hero-swap",
  network: "testnet",
  startedAt: new Date().toISOString(),
  contracts: { registry: p.registry.id, intents: p.intents.id, budget: p.budget().id },
  soroswap: { router: d.external.soroswapRouter, factory: d.external.soroswapFactory },
  notes: [] as string[],
  txs: [] as { label: string; hash: string; ledger: number; expect: "success" | "failed"; reason?: string }[],
};
const save = () => writeJson(runFile, run);
const tx = (label: string, hash: string, ledger: number, expect: "success" | "failed" = "success", reason?: string) => {
  run.txs.push({ label, hash, ledger, expect, ...(reason ? { reason } : {}) });
  console.log(`  ${expect === "failed" ? "REFUSED " : ""}${label}: ${hash} (ledger ${ledger})`);
  save();
};

async function quote(amount: bigint) {
  const q = await strictSendQuote(usdcClassic, amount, "native");
  mkdirSync(`${ROOT}runs/quotes`, { recursive: true });
  writeFileSync(`${ROOT}runs/quotes/${q.sha256}.json`, q.raw);
  return q;
}

async function routerQuote(amount: bigint, path: string[]) {
  const outs = await p.chain.read(d.external.soroswapRouter, "router_get_amounts_out", [sv.i128(amount), sv.addresses(path)], (v) => (scValToNative(v) as bigint[]).map(BigInt));
  return outs[outs.length - 1];
}

/** Spawn the published CLI as its own process; collect its JSON lines. */
function solverProcess(name: string, args: string[]) {
  const lines: any[] = [];
  const child = spawn(process.execPath, [`${ROOT}packages/solver-sdk/dist/cli.js`, ...args], { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"] });
  let buf = "";
  child.stdout.on("data", (c) => {
    buf += c;
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 1);
      try {
        const j = JSON.parse(line);
        lines.push(j);
        console.log(`  [${name}] ${j.event}${j.hash ? " " + j.hash : ""}${j.reason ? " - " + j.reason : ""}${j.message ? " - " + j.message : ""}${j.promisedOut ? " promised " + fromUnits(j.promisedOut) : ""}${j.expectedOut && j.event === "plan" ? " plan " + fromUnits(j.expectedOut) : ""}`);
      } catch {
        lines.push({ raw: line });
      }
    }
  });
  let err = "";
  child.stderr.on("data", (c) => (err += c));
  const done = new Promise<{ code: number | null; lines: any[]; stderr: string }>((res) => child.on("exit", (code) => res({ code, lines, stderr: err.trim() })));
  return { pid: child.pid, done };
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

/** Soroban data for a refused call: a simulated winning settle's footprint + extra keys, resources doubled. */
function widen(sim: rpc.Api.SimulateTransactionSuccessResponse, extraRw: xdr.LedgerKey[]): xdr.SorobanTransactionData {
  const b = sim.transactionData;
  const key = (k: xdr.LedgerKey) => k.toXDR("base64");
  const rw = new Map(b.getReadWrite().map((k) => [key(k), k]));
  for (const k of extraRw) rw.set(key(k), k);
  const ro = b.getReadOnly().filter((k) => !rw.has(key(k)));
  const built: any = b.build();
  const r = built.resources;
  return new SorobanDataBuilder(built)
    .setFootprint(ro, [...rw.values()])
    .setResources(Math.min(Number(r.instructions) * 2, 100_000_000), Number(r.diskReadBytes) * 2 + 20_000, Number(r.writeBytes) * 2 + 5_000)
    .setResourceFee(atMost(BigInt(sim.minResourceFee) * 3n + 1_000_000n))
    .build();
}

const ser = (o: any) => JSON.parse(JSON.stringify(o, (_k, v) => (typeof v === "bigint" ? v.toString() : v)));

// ====================================================================== A
const budget = p.budget();
let heroId: bigint;
let h: { code: number | null; lines: any[]; stderr: string };
let u: { code: number | null; lines: any[]; stderr: string };
if (resumeFile && run.partA?.solvers) {
  console.log(`Part A: resuming ${resumeFile} (intent #${run.partA.intentId})`);
  heroId = BigInt(run.partA.intentId);
  ({ Hana: h, Dul: u } = run.partA.solvers);
} else {
  console.log("Part A: Ava swaps 5 USDC -> XLM through her budget");
  const ava = who("ava");
  const amountIn = toUnits("5");
  const st0 = await budget.status();
  if (st0.revoked) throw new Error("Ava's budget is revoked; deploy a fresh one");
  if (st0.balance < amountIn) throw new Error(`Ava's budget holds ${fromUnits(st0.balance)} USDC, needs 5`);
  run.budgetBefore = ser(st0);
  run.budgetXlmBefore = (await tokenBalance(p.chain, XLM, budget.id)).toString();

  const qA = await quote(amountIn);
  const rqA = await routerQuote(amountIn, [USDC, XLM]);
  run.partA = {
    amountIn: amountIn.toString(),
    horizonQuote: { destAmount: qA.destAmount.toString(), path: qA.path, sha256: qA.sha256, file: `runs/quotes/${qA.sha256}.json`, url: qA.url, fetchedAt: qA.fetchedAt, paths: qA.paths },
    soroswapRouterQuoteAtPost: rqA.toString(),
  };
  console.log(`  Horizon strict-send 5 USDC -> ${fromUnits(qA.destAmount)} XLM (path ${qA.path.join(" > ") || "direct"}), sha256 ${qA.sha256.slice(0, 16)}…`);
  console.log(`  Soroswap router quote on [USDC, XLM]: ${fromUnits(rqA)} XLM`);
  save();

  const startCount = await p.intents.count();
  const common = ["--from", startCount.toString(), "--once"];
  const hana = solverProcess("Hana", ["--identity", "pumasi-hana", "--name", "Hana", "--strategy", "split", "--margin-bps", "150", ...common]);
  const dul = solverProcess("Dul", ["--identity", "pumasi-dul", "--name", "Dul", "--strategy", "graph", "--margin-bps", "50", "--delay-ms", "15000", ...common]);
  run.partA.solverProcesses = {
    Hana: { pid: hana.pid, args: "--strategy split --margin-bps 150" },
    Dul: { pid: dul.pid, args: "--strategy graph --margin-bps 50 --delay-ms 15000" },
  };
  run.notes.push("Dul was started with --delay-ms 15000 so Hana's bid lands first and both bids reach the chain; the contract keeps the best bid.");
  await sleep(3000);

  const post = await budget.spend(
    ava,
    spendCalls.postSwap(budget.id, p.intents, {
      tokenIn: USDC,
      tokenOut: XLM,
      amountIn,
      signedMin: qA.destAmount,
      quoteHash: qA.sha256,
      refPath: [USDC, XLM],
      solverBps: SOLVER_BPS,
      bidLedgers: BID_LEDGERS,
      fillLedgers: FILL_LEDGERS,
    }),
    (o) => BigInt(o),
  );
  heroId = post.returnValue;
  tx(`budget.spend(swap) -> intents.post_swap #${heroId} (Ava, 5 USDC)`, post.hash, post.ledger);
  run.partA.intentId = heroId.toString();
  run.partA.postLatencyMs = post.latencyMs;


  [h, u] = await Promise.all([hana.done, dul.done]);
}
run.partA.solvers = { Hana: h, Dul: u };
for (const [n, r] of resumeFile ? [] : ([["Hana", h], ["Dul", u]] as const)) {
  for (const l of r.lines) {
    if (l.event === "bid") tx(`${n} bid ${fromUnits(l.promisedOut)} XLM on #${heroId}`, l.hash, l.ledger);
    if (l.event === "settle") tx(`${n} settle #${heroId}`, l.hash, l.ledger);
  }
  if (r.code !== 0) run.notes.push(`${n} exited with code ${r.code}${r.stderr ? ": " + r.stderr.slice(0, 300) : ""}`);
}

const iA = await p.intents.intent(heroId);
run.partA.intent = ser(iA);
run.partA.bids = ser(await p.intents.bids(heroId));
run.partA.receipt = ser(await p.intents.receipt(heroId));
const settleLine = [...h.lines, ...u.lines].find((l) => l.event === "settle");
if (settleLine) {
  const evs = await txEvents(p.chain, settleLine.hash);
  const settled = evs?.find((e) => e.name === "swap.settled");
  run.partA.settledEvent = settled ? ser(toSwapSettled(settled)) : null;
  run.partA.settleTx = settleLine.hash;
  run.partA.legs = settleLine.legs;
  run.partA.pairsUsed = [...new Set(settleLine.legs.flatMap((l: any) => l.pairs))];
  run.partA.winner = settleLine.solver;
}
run.budgetAfter = ser(await budget.status());
run.budgetXlmAfter = (await tokenBalance(p.chain, XLM, budget.id)).toString();
save();
if (iA.status !== "Settled") console.log(`  intent #${heroId} is ${iA.status} (not settled) - see ${runFile}`);
else
  console.log(
    `  settled: quote ${fromUnits(iA.quote)}, signed_min ${fromUnits(iA.signedMin)}, reference ${fromUnits(iA.reference)}, delivered ${fromUnits(iA.delivered)}, user ${fromUnits(iA.userOut)}, solver ${fromUnits(iA.solverOut)} XLM`,
  );

// ====================================================================== B
console.log("\nPart B: labelled refusals on a direct 1 USDC intent by user2");
const user2 = who("user2");
const hanaKp = who("hana");
const dulKp = who("dul");
const amountB = toUnits("1");
const qB = await quote(amountB);
const postB = await p.intents.postSwap(user2, {
  tokenIn: USDC,
  tokenOut: XLM,
  amountIn: amountB,
  signedMin: qB.destAmount,
  quoteHash: qB.sha256,
  refPath: [USDC, XLM],
  solverBps: SOLVER_BPS,
  bidLedgers: 8,
  fillLedgers: FILL_LEDGERS,
});
const idB = postB.returnValue;
tx(`intents.post_swap #${idB} (user2, 1 USDC, direct)`, postB.hash, postB.ledger);
run.partB = {
  intentId: idB.toString(),
  amountIn: amountB.toString(),
  horizonQuote: { destAmount: qB.destAmount.toString(), path: qB.path, sha256: qB.sha256, file: `runs/quotes/${qB.sha256}.json`, url: qB.url, fetchedAt: qB.fetchedAt },
  refusals: [] as any[],
};

const forced = solverProcess("Hana/direct", ["--identity", "pumasi-hana", "--name", "Hana", "--strategy", "direct", "--intent", idB.toString(), "--force-bid", qB.destAmount.toString(), "--no-settle"]);
const fr = await forced.done;
run.partB.forcedBid = fr;
for (const l of fr.lines) if (l.event === "bid") tx(`Hana forced bid ${fromUnits(l.promisedOut)} XLM on #${idB} (direct strategy, labelled)`, l.hash, l.ledger);
run.notes.push(`Hana's bid on #${idB} was forced to the signed floor with --force-bid so the direct-strategy refusal can be shown; a direct solver would not bid on its own (its route gives less than the floor).`);

let iB: Intent = await p.intents.intent(idB);
if (iB.winner !== hanaKp.publicKey()) throw new Error(`expected Hana to be the winner of #${idB}, got ${iB.winner}`);
while ((await p.chain.server.getLatestLedger()).sequence <= iB.bidUntil + 1) await sleep(2000);

// footprint of the winning route, simulated (not sent)
const graph = await new PairGraph(p.chain.server, d.external.soroswapFactory).load();
const good = planRoute(graph, "split", USDC, XLM, amountB, [USDC, XLM]);
const goodLegs: Leg[] = good.legs.map((l) => ({ amountIn: l.amountIn, pairs: l.pairs }));
const simGood = await p.chain.simulate(hanaKp.publicKey(), p.intents.settleOp(hanaKp.publicKey(), idB, goodLegs));
if (rpc.Api.isSimulationError(simGood)) throw p.chain.simError(simGood, "simulate Hana's split settle", p.intents.id);
const direct = graph.pairFor(USDC, XLM)!;
const extra = [new Contract(direct.pair).getFootprint(), balanceKey(USDC, direct.pair), balanceKey(XLM, direct.pair), balanceKey(USDC, p.intents.id), balanceKey(XLM, p.intents.id)];
const data = widen(simGood, extra);
run.partB.footprintSource = `simulation of Hana's split settle of #${idB} at ledger ${simGood.latestLedger}, plus the direct pair ${direct.pair} instance and the USDC/XLM balance entries of it and of the intents contract`;

// (b) Dul, not the winner
const nb = await sendUnsimulated(p.chain, dulKp, p.intents.id, "settle", p.intents.settleArgs(dulKp.publicKey(), idB, goodLegs), data, "Dul settle (not the winner)");
run.partB.refusals.push({ label: "NotWinner", who: "Dul", hash: nb.hash, ledger: nb.ledger, successful: nb.successful, decoded: nb.error?.message ?? null, code: nb.error?.detail.code ?? null });
tx(`Dul settle #${idB} while Hana is the winner`, nb.hash, nb.ledger, "failed", "intents.NotWinner (#12) expected");

// (a) Hana through the direct pair only
const directLegs: Leg[] = [{ amountIn: amountB, pairs: [direct.pair] }];
const dr = await sendUnsimulated(p.chain, hanaKp, p.intents.id, "settle", p.intents.settleArgs(hanaKp.publicKey(), idB, directLegs), data, "Hana direct settle");
run.partB.refusals.push({ label: "BelowReference", who: "Hana (direct strategy)", legs: ser(directLegs), hash: dr.hash, ledger: dr.ledger, successful: dr.successful, decoded: dr.error?.message ?? null, code: dr.error?.detail.code ?? null });
tx(`Hana settle #${idB} through the direct pair only`, dr.hash, dr.ledger, "failed", "intents.BelowReference (#17) expected");

// what simulation says about the same two calls, for the record (read-only)
for (const [label, kp, legs] of [["NotWinner", dulKp, goodLegs], ["BelowReference", hanaKp, directLegs]] as const) {
  const sim = await p.chain.simulate(kp.publicKey(), p.intents.settleOp(kp.publicKey(), idB, legs));
  const rec = run.partB.refusals.find((r: any) => r.label === label);
  rec.simulation = rpc.Api.isSimulationError(sim) ? { ledger: sim.latestLedger, error: p.chain.simError(sim, "settle", p.intents.id).message } : { ledger: sim.latestLedger, error: null };
}
save();

// then Hana settles with a route that clears the reference
const ok = solverProcess("Hana/split", ["--identity", "pumasi-hana", "--name", "Hana", "--strategy", "split", "--intent", idB.toString()]);
const okr = await ok.done;
run.partB.settle = okr;
for (const l of okr.lines) if (l.event === "settle") tx(`Hana settle #${idB} (split strategy)`, l.hash, l.ledger);
iB = await p.intents.intent(idB);
run.partB.intent = ser(iB);
run.partB.receipt = ser(await p.intents.receipt(idB));
const okLine = okr.lines.find((l) => l.event === "settle");
if (okLine) {
  run.partB.settleTx = okLine.hash;
  run.partB.legs = okLine.legs;
  run.partB.pairsUsed = [...new Set(okLine.legs.flatMap((l: any) => l.pairs))];
  const evs = await txEvents(p.chain, okLine.hash);
  const settled = evs?.find((e) => e.name === "swap.settled");
  run.partB.settledEvent = settled ? ser(toSwapSettled(settled)) : null;
}
run.rep = {
  Hana: ser(await p.registry.rep(hanaKp.publicKey())),
  Dul: ser(await p.registry.rep(dulKp.publicKey())),
};
run.finishedAt = new Date().toISOString();
save();
console.log(`\nwrote ${runFile}`);
for (const t of run.txs) console.log(`  ${t.expect === "failed" ? "x" : "+"} ${t.label}\n      ${explorer.tx(t.hash)}`);
