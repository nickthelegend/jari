/**
 * pnpm verify: no keys needed.
 *
 * 1. Every tx in deployments/testnet.json (wasm uploads, deploys, setup) and
 *    in runs/*.json is looked up on Horizon: claimed successes must be
 *    `successful: true` in the recorded ledger; labelled refusals must be on
 *    the ledger as failed (or absent where labelled so).
 * 2. Every recorded settle: the stored Horizon quote re-hashes to the
 *    on-chain quote_hash and its best path equals signed_min; the receipt's
 *    arithmetic holds (reference = max(quote, signed_min), solver_out =
 *    floor((delivered - reference) * bps / 10000), user_out = delivered -
 *    solver_out, delivered >= promised_out); the intent read live from the
 *    contract matches the record; the settle's token movements on Horizon
 *    match delivered / user_out / solver_out; and the `swap.settled` event
 *    (RPC, while it is retained) matches the record field by field.
 * 3. Every pair any recorded settle touched was created by an outside account,
 *    runs Soroswap's pair wasm, and none of our accounts holds its LP token.
 * 4. Every runs/e2e-*.json: each escrow job's money adds up on chain
 *    (released = passed milestones; refunded = failed + every later milestone
 *    + unused verifier fees; fees = fee x attestations; all three sum to the
 *    total), every Relay settle pays royalty = delta x bps / 10000 to the
 *    provider (checked against the settle's Horizon transfers), the
 *    subscription refund, purchase key, yield split and revoke amounts match
 *    the chain, and `verify:job` re-runs the recorded verifier checks.
 * 5. Every runs/hire-*.json job: task, answer and verdict are read back from
 *    the referee contract, hashed and judged again here, and compared with
 *    the hashes and the money in the escrow; every runs/solver-*.json intent
 *    has its floor record, reference and split worked out again.
 * 6. Every Jari run: verify-jari.ts.
 *
 * It ends with a warning, which fails nothing, when a contract's storage has to be paid for within 14 days.
 *
 * Labelled refusals are checked by their decoded contract error
 * (e.g. "budget.CapPerKind expected") while RPC retains the tx.
 *
 * Exits 1 on any mismatch.
 */
import { readFileSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { TESTNET, horizonTx, moneyChecks, refereeChecks, sha256Hex, verdictText, toSwapSettled, txEvents, toUnits, fromUnits } from "../packages/sdk/src/index.ts";
import { ROOT, jari, readJson } from "./lib.ts";
import { recordedSettles, recordedTxs, runFiles, type RecordedTx } from "./runs.ts";
import { DAY, dueOf, kept } from "./kept.ts";
import { checkPools } from "./pools-not-ours.ts";
import { jariTxs, verifyJari } from "./verify-jari.ts";

const p = jari();
// every budget a recorded run deployed is a Jari budget: name its errors
for (const f of runFiles()) {
  const b = readJson(f).budget?.contract;
  if (typeof b === "string" && b.startsWith("C")) p.chain.kinds.set(b, "budget");
}
for (const r of (p.deployment as any).retired ?? []) p.chain.kinds.set(r.contract, "budget");
const d = p.deployment;
let failures = 0;
const fail = (m: string) => {
  failures++;
  console.log(`FAIL  ${m}`);
};

// ------------------------------------------------------------------ 1
console.log("== 1/6 transactions on Horizon testnet");
const claims: RecordedTx[] = [];
const seen = new Set<string>();
const add = (t: RecordedTx) => {
  if (seen.has(t.hash)) return;
  seen.add(t.hash);
  claims.push(t);
};
const contracts: [string, any][] = [
  ...(["record", "split", "bond", "gain", "registry", "escrow", "intents", "market", "referee"] as const).filter((k) => (d.contracts as any)[k]).map((k) => [k, (d.contracts as any)[k]] as [string, any]),
  ...Object.entries(d.contracts.budgets).map(([n, b]) => [`budget:${n}`, b] as [string, any]),
];
for (const [name, c] of contracts) {
  add({ file: "deployments/testnet.json", label: `${name}: wasm upload`, hash: c.uploadTx, ledger: c.uploadLedger, expect: "success" });
  add({ file: "deployments/testnet.json", label: `${name}: deploy ${c.contract}`, hash: c.deployTx, ledger: c.deployLedger, expect: "success" });
}
for (const [n, b] of Object.entries<any>(d.contracts.budgets)) if (b.fundTx?.hash) add({ file: "deployments/testnet.json", label: `budget:${n}: ${b.fundTx.label ?? "fund"}`, hash: b.fundTx.hash, ledger: b.fundTx.ledger, expect: "success" });
for (const r of (d as any).retired ?? []) {
  add({ file: "deployments/testnet.json", label: `${r.name}: wasm upload`, hash: r.uploadTx, ledger: r.uploadLedger, expect: "success" });
  add({ file: "deployments/testnet.json", label: `${r.name}: deploy ${r.contract}`, hash: r.deployTx, ledger: r.deployLedger, expect: "success" });
  if (r.revoke) add({ file: "deployments/testnet.json", label: r.revoke.label, hash: r.revoke.hash, ledger: r.revoke.ledger, expect: "success" });
}
for (const s of d.setup) add({ file: "deployments/testnet.json", label: s.label, hash: s.hash, ledger: s.ledger, expect: "success" });
for (const a of Object.values<any>((d as any).agents ?? {})) if (a.register) add({ file: "deployments/testnet.json", label: a.register.label, hash: a.register.hash, ledger: a.register.ledger, expect: "success" });
for (const t of jariTxs()) add(t);
for (const t of recordedTxs()) add(t);

let okCount = 0;
for (const c of claims) {
  const h = await horizonTx(c.hash);
  let ok: boolean;
  let state: string;
  if (!h) {
    ok = c.expect === "absent";
    state = "absent";
  } else {
    state = `${h.successful ? "successful" : "failed"} @${h.ledger}`;
    const ledgerOk = !c.ledger || c.ledger === h.ledger;
    ok = ledgerOk && ((c.expect === "success" && h.successful) || (c.expect === "failed" && !h.successful));
    if (!ledgerOk) state += ` (recorded ledger ${c.ledger})`;
  }
  let why = "";
  if (ok && c.expect === "failed" && c.reason) {
    // while RPC retains the tx, its diagnostic events name the contract error
    const want = /(registry|escrow|intents|market|budget|referee|record|court|bond|split|gain)\.(\w+)/.exec(c.reason);
    const wantCode = /#(\d+)/.exec(c.reason)?.[1];
    const res = await p.chain.server.getTransaction(c.hash);
    if (res.status === "FAILED" && (want || wantCode)) {
      const err = p.chain.chainError(res as any, "refusal");
      const match = want ? err.detail.name === want[2] && (!err.detail.kind || err.detail.kind === want[1]) : String(err.detail.code) === wantCode;
      if (!match) {
        ok = false;
        why = ` (decoded ${err.detail.kind ?? "?"}.${err.detail.name ?? err.detail.code}, label says ${want ? want[0] : "#" + wantCode})`;
      } else why = ` -> ${err.detail.kind}.${err.detail.name} (#${err.detail.code}) from the tx's diagnostic events`;
    } else if (res.status === "NOT_FOUND") why = " (RPC no longer retains it; Horizon status stands)";
  }
  if (ok) okCount++;
  else failures++;
  const tag = c.expect === "failed" ? "refused on purpose" : c.expect;
  console.log(`${ok ? "ok  " : "FAIL"}  ${c.hash.slice(0, 10)}…  ${state.padEnd(26)} ${tag.padEnd(18)} ${c.label}${why}`);
}
console.log(`${okCount}/${claims.length} transactions match their labels`);

// ------------------------------------------------------------------ 2
console.log("\n== 2/6 settle receipts");
const settles = recordedSettles();
for (const s of settles) {
  const tagged = `${s.file} ${s.part} intent #${s.intentId}`;
  const r = s.receipt;
  const i = s.intent;
  if (!r || !i) {
    fail(`${tagged}: no receipt recorded`);
    continue;
  }
  const B = (x: any) => BigInt(x);
  // quote file
  if (!s.quoteFile || !existsSync(`${ROOT}${s.quoteFile}`)) fail(`${tagged}: quote file ${s.quoteFile} missing`);
  else {
    const raw = readFileSync(`${ROOT}${s.quoteFile}`);
    const sha = sha256Hex(raw);
    if (sha !== i.quoteHash) fail(`${tagged}: sha256(quote file) ${sha} != on-chain quote_hash ${i.quoteHash}`);
    const recs = JSON.parse(raw.toString())._embedded.records as { destination_amount: string }[];
    const best = recs.reduce((m, x) => (toUnits(x.destination_amount) > m ? toUnits(x.destination_amount) : m), 0n);
    if (best !== B(i.signedMin)) fail(`${tagged}: best path in the quote file ${best} != signed_min ${i.signedMin}`);
    else console.log(`ok    ${tagged}: quote file re-hashes to quote_hash ${sha.slice(0, 16)}…, best path ${fromUnits(best)} = signed_min`);
  }
  // arithmetic
  const quote = B(r.quote), signedMin = B(r.signedMin), reference = B(r.reference), delivered = B(r.delivered), userOut = B(r.userOut), solverOut = B(r.solverOut);
  const bps = BigInt(i.solverBps);
  const expRef = quote > signedMin ? quote : signedMin;
  const expSolver = ((delivered - expRef) * bps) / 10_000n;
  const arith = [
    [reference === expRef, `reference ${reference} = max(quote ${quote}, signed_min ${signedMin})`],
    [delivered >= reference, `delivered ${delivered} >= reference`],
    [delivered >= B(i.bestOut), `delivered >= promised_out ${i.bestOut}`],
    [solverOut === expSolver, `solver_out ${solverOut} = floor((delivered - reference) x ${bps} / 10000)`],
    [userOut === delivered - solverOut, `user_out ${userOut} = delivered - solver_out`],
  ] as const;
  for (const [ok, what] of arith) ok ? console.log(`ok    ${tagged}: ${what}`) : fail(`${tagged}: ${what}`);
  // live contract state
  const live = await p.intents.intent(BigInt(s.intentId));
  const liveOk = live.status === "Settled" && live.delivered === delivered && live.userOut === userOut && live.solverOut === solverOut && live.reference === reference && live.quote === quote;
  liveOk ? console.log(`ok    ${tagged}: intents.intent(${s.intentId}) on chain matches (status ${live.status}, winner ${live.winner})`) : fail(`${tagged}: live intent differs: ${JSON.stringify({ status: live.status, delivered: String(live.delivered), userOut: String(live.userOut) })}`);
  // Horizon token movements of the settle tx
  const ops = (await (await fetch(`${d.horizon}/transactions/${s.settleTx}/operations`)).json()) as any;
  const changes = ops._embedded.records.flatMap((o: any) => o.asset_balance_changes ?? []);
  const isOut = (c: any) => (i.tokenOut === d.tokens.xlm ? c.asset_type === "native" : c.asset_code === "USDC");
  const sum = (f: (c: any) => boolean) => changes.filter((c: any) => isOut(c) && f(c)).reduce((a: bigint, c: any) => a + toUnits(c.amount), 0n);
  const hDelivered = sum((c) => c.to === p.intents.id);
  const hUser = sum((c) => c.from === p.intents.id && c.to === i.user);
  const hSolver = sum((c) => c.from === p.intents.id && c.to === i.winner);
  const hOk = hDelivered === delivered && hUser === userOut && hSolver === solverOut;
  hOk
    ? console.log(`ok    ${tagged}: Horizon transfers in ${s.settleTx.slice(0, 10)}…: pairs -> intents ${fromUnits(hDelivered)}, -> user ${fromUnits(hUser)}, -> solver ${fromUnits(hSolver)}`)
    : fail(`${tagged}: Horizon transfers ${hDelivered}/${hUser}/${hSolver} != recorded ${delivered}/${userOut}/${solverOut}`);
  // RPC event (retained ~7 days)
  const evs = await txEvents(p.chain, s.settleTx);
  if (!evs) console.log(`skip  ${tagged}: RPC no longer retains ${s.settleTx.slice(0, 10)}… (Horizon check above stands)`);
  else {
    const e = evs.find((x) => x.name === "swap.settled");
    if (!e) fail(`${tagged}: no swap.settled event in ${s.settleTx}`);
    else {
      const ev = toSwapSettled(e);
      const rec = s.settledEvent ?? {};
      const fields = ["quote", "signedMin", "reference", "promisedOut", "delivered", "surplus", "userOut", "solverOut"] as const;
      const bad = fields.filter((f) => String((ev as any)[f]) !== String(rec[f] ?? (r as any)[f] ?? (f === "promisedOut" ? i.bestOut : f === "surplus" ? delivered - reference : undefined)));
      bad.length ? fail(`${tagged}: swap.settled differs in ${bad.join(", ")}`) : console.log(`ok    ${tagged}: swap.settled event on chain matches (${ev.legs} leg, ${ev.hops} hops)`);
    }
  }
}

// ------------------------------------------------------------------ 3
console.log("\n== 3/6 pools are not ours");
const pools = await checkPools((l) => console.log(l));
if (!pools.ok) failures += pools.rows.filter((r) => !r.ok).length;

// ------------------------------------------------------------------ 4
console.log("\n== 4/6 e2e runs: escrow, royalties, refunds, purchases, yield, revoke");
let e2eChecks = 0;
const check = (okv: boolean, what: string) => {
  e2eChecks++;
  okv ? console.log(`ok    ${what}`) : fail(what);
};
const usdcMoves = async (hash: string) => {
  const ops = (await (await fetch(`${d.horizon}/transactions/${hash}/operations`)).json()) as any;
  return ops._embedded.records.flatMap((o: any) => o.asset_balance_changes ?? []).filter((c: any) => c.asset_code === "USDC" && c.asset_issuer === TESTNET.usdc.issuer);
};
for (const f of runFiles().filter((x) => /\/e2e-[^/]+\.json$/.test(x))) {
  const r = readJson(f);
  const tag = f.slice(ROOT.length);
  const jobIds = new Set<string>();
  for (const t of r.txs ?? []) for (const m of String(t.label).matchAll(/job #(\d+)/g)) jobIds.add(m[1]);
  for (const id of [...jobIds].sort((a, b) => Number(a) - Number(b))) {
    const j = await p.escrow.job(BigInt(id));
    let rel = 0n, ref = 0n, fees = 0n;
    let failedAt = -1;
    j.milestones.forEach((m, i) => {
      const unused = m.fee * BigInt(m.verifiers.length - m.attestations.length);
      fees += m.fee * BigInt(m.attestations.length);
      if (m.status === "Released") {
        rel += m.amount;
        ref += unused;
      } else if (m.status === "Failed" || m.status === "Refunded") {
        ref += m.amount + unused;
        if (m.status === "Failed" && failedAt < 0) failedAt = i;
      }
    });
    const laterRefunded = failedAt < 0 || j.milestones.slice(failedAt + 1).every((m) => m.status === "Refunded");
    const terminal = j.milestones.every((m) => ["Released", "Failed", "Refunded"].includes(m.status));
    check(
      rel === j.released && ref === j.refunded && fees === j.feesPaid && laterRefunded && (!terminal || rel + ref + fees === j.total),
      `${tag} job #${id} (${j.status}): released ${fromUnits(j.released)} = passed milestones, refunded ${fromUnits(j.refunded)} = failed/later milestones + unused fees, fees ${fromUnits(j.feesPaid)} = fee x attestations${terminal ? `, sum = total ${fromUnits(j.total)}` : ""}`,
    );
  }
  // Relay settles: royalty = delta x bps / 10000, paid to the provider in the same tx
  const settles = [...(r.steps?.i?.settles ?? []), ...(r.steps?.m?.settleDuringWait ? [r.steps.m.settleDuringWait] : [])];
  for (const st of settles) {
    const ch = await p.market.channel(BigInt(st.channel));
    const delta = BigInt(st.delta);
    const royalty = (delta * BigInt(ch.royaltyBps)) / 10_000n;
    const moves = await usdcMoves(st.hash);
    const toProv = moves.filter((c: any) => c.from === p.market.id && c.to === ch.provider).reduce((a: bigint, c: any) => a + toUnits(c.amount), 0n);
    const toRelay = moves.filter((c: any) => c.from === p.market.id && c.to === ch.payee).reduce((a: bigint, c: any) => a + toUnits(c.amount), 0n);
    check(
      BigInt(st.royalty) === royalty && toProv === royalty && toRelay === delta - royalty,
      `${tag} channel #${st.channel} settle at ${st.calls} calls: royalty ${fromUnits(royalty)} = ${fromUnits(delta)} x ${ch.royaltyBps} / 10000 -> provider, ${fromUnits(delta - royalty)} -> Relay (Horizon ${st.hash.slice(0, 10)}…)`,
    );
  }
  if (settles.length) {
    const ch = await p.market.channel(BigInt(settles[0].channel));
    const sum = settles.reduce((a: bigint, s: any) => a + BigInt(s.delta), 0n);
    check(sum === ch.settled, `${tag} channel #${ch.id}: settled on chain ${fromUnits(ch.settled)} = sum of recorded settles; status ${ch.status}, refunded ${fromUnits(ch.refunded)} = deposit - settled`);
    if (ch.status === "Closed") check(ch.refunded === ch.deposit - ch.settled, `${tag} channel #${ch.id}: refund ${fromUnits(ch.refunded)} = deposit ${fromUnits(ch.deposit)} - settled`);
  }
  // subscription
  const sub = r.steps?.h?.sub;
  if (sub) {
    const live = await p.market.sub(BigInt(sub.id));
    check(live.status === "Cancelled" && live.refunded === BigInt(sub.refunded) && live.refunded === live.paid - live.pricePerPeriod * BigInt(live.periods), `${tag} sub #${sub.id}: paid ${fromUnits(live.paid)}, kept ${live.periods} begun period(s), cancel refunded ${fromUnits(live.refunded)} = paid - kept x ${fromUnits(live.pricePerPeriod)}`);
  }
  // purchase
  const pu = r.steps?.g?.purchase;
  if (pu) {
    const live = await p.escrow.purchase(BigInt(pu.id));
    check(live.status === pu.status && live.key === pu.key && sha256Hex(Buffer.from(live.key ?? "", "hex")) === live.keyHash, `${tag} purchase #${pu.id}: ${live.status}, revealed key hashes to key_hash ${live.keyHash.slice(0, 12)}…`);
    const ct = `${ROOT}runs/content/${live.ctHash}`;
    check(existsSync(ct) && sha256Hex(readFileSync(ct)) === live.ctHash, `${tag} purchase #${pu.id}: ciphertext in runs/content re-hashes to ct_hash`);
  }
  // yield
  const y = r.steps?.k?.closed;
  if (y) {
    const live = await p.intents.yieldIntent(BigInt(y.id));
    const surplus = live.got > live.benchmark ? live.got - live.benchmark : 0n;
    const solverOut = (surplus * BigInt(live.solverBps)) / 10_000n;
    check(
      live.status === "Closed" && live.surplus === surplus && live.solverOut === solverOut && live.userOut === live.got - solverOut && live.benchmark === (live.amount * live.benchRateEnd) / live.benchRateStart,
      `${tag} yield #${y.id}: benchmark ${fromUnits(live.benchmark)} = principal x b_rate end/start, got ${fromUnits(live.got)}, surplus ${fromUnits(surplus)}, solver ${fromUnits(solverOut)}, user ${fromUnits(live.userOut)}`,
    );
  }
  // revoke
  const m = r.steps?.m;
  if (m?.revoke) {
    const st = await new (await import("../packages/sdk/src/index.ts")).BudgetClient(p.chain, r.budget.contract).status();
    check(st.revoked && st.balance === 0n, `${tag} budget ${r.budget.contract.slice(0, 8)}…: revoked, balance 0 after revoke (returned ${m.revoke.returned}) and sweep (${fromUnits(BigInt(m.swept))} USDC)`);
  }
  // verify:job on the recorded verifier-checked jobs
  const checked: string[] = [];
  for (const id of jobIds) if ((await p.escrow.job(BigInt(id))).milestones.some((x) => x.kind !== 3 && x.attestations.length)) checked.push(id);
  if (checked.length) {
    let out = "";
    let code = 0;
    try {
      out = execFileSync(process.execPath, ["--import", "tsx", `${ROOT}scripts/verify-job.ts`, ...checked], { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    } catch (e: any) {
      code = e.status ?? 1;
      out = `${e.stdout ?? ""}${e.stderr ?? ""}`;
    }
    const n = (out.match(/^ok {4}/gm) ?? []).length;
    check(code === 0, `${tag} verify:job ${checked.join(" ")}: ${n} checks re-run from runs/content agree with the chain`);
    if (code) console.log(out);
  }
}
console.log(`${e2eChecks} e2e checks`);

// ------------------------------------------------------------------ 5
console.log("\n== 5/6 keyless runs: every referee job and guest solver intent re-derived from chain");
let refJobs = 0;
for (const f of runFiles().filter((x) => /\/hire-[^/]+\.json$/.test(x))) {
  for (const rj of readJson(f).jobs) {
    const id = BigInt(rj.job);
    const [j, task, answer, verdict] = await Promise.all([p.escrow.job(id), p.referee.task(id), p.referee.answer(id), p.referee.verdict(id)]);
    const all = [...refereeChecks(j, 0, p.referee.id, task, answer, verdict), ...moneyChecks(j, "XLM")];
    const wrong = all.filter((c) => !c.ok);
    const sums = task && answer && verdict && verdict.pass === rj.verdict.pass && (verdict.pass ? j.released : j.refunded) === BigInt(rj.amount);
    refJobs++;
    if (wrong.length || !sums) fail(`${f.slice(ROOT.length)} job #${id}: ${wrong.map((c) => `${c.claim}: here ${c.here}, chain ${c.chain}`).join("; ") || "verdict or amount differs from the record"}`);
    else console.log(`ok    job #${id}: ${all.length} checks redone from chain; ${rj.worker} ${verdict!.pass ? "paid" : "refused, buyer refunded"}: ${verdictText(verdict!, task!)}`);
  }
}

for (const f of runFiles().filter((x) => /\/solver-[^/]+\.json$/.test(x))) {
  const r = readJson(f);
  const i = await p.intents.intent(BigInt(r.intent));
  const floor = BigInt(JSON.parse(r.floorRecord).amountOut);
  const reference = i.quote > i.signedMin ? i.quote : i.signedMin;
  const cut = ((i.delivered - reference) * BigInt(i.solverBps)) / 10_000n;
  const ok = i.status === "Settled" && i.winner === r.solver.address && sha256Hex(r.floorRecord) === i.quoteHash && floor === i.signedMin && i.reference === reference && i.solverOut === cut && i.userOut === i.delivered - cut;
  const what = `intent #${i.id} by guest solver "${r.solver.name}": floor record hashes to quote_hash, solver_out ${fromUnits(i.solverOut)} = 30% of (${fromUnits(i.delivered)} - ${fromUnits(reference)}), user_out ${fromUnits(i.userOut)}`;
  ok ? console.log(`ok    ${what}`) : fail(`${f.slice(ROOT.length)} ${what}`);
}

// ------------------------------------------------------------------ 6
console.log("\n== 6/6 Jari: answers, signatures, seats and money");
let jariChecks = 0;
await verifyJari((ok, what) => {
  jariChecks++;
  ok ? console.log(`ok    ${what}`) : fail(what);
});

console.log("\n== storage on testnet");
for (const c of kept(d)) {
  const { ends, due } = await dueOf(p.chain, c);
  const date = (t: number) => new Date(t).toISOString().slice(0, 10);
  const what = c.early ? `${c.name}: the first call after ${date(due)} has to pay for 30 more days` : `${c.name}: kept until ${date(ends)}, and nobody can call it after that`;
  console.log(due - Date.now() < 14 * DAY ? `WARN  ${what}. Pay early with pnpm extend:storage` : `ok    ${what}`);
}

console.log(failures ? `\n${failures} check(s) FAILED` : `\nall checks passed: ${claims.length} transactions, ${settles.length} settles, ${pools.rows.length} pairs, ${refJobs} referee jobs, ${jariChecks} checks of Jari's runs`);
process.exit(failures ? 1 : 0);
