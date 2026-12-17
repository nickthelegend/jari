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
 *
 * Exits 1 on any mismatch.
 */
import { readFileSync, existsSync } from "node:fs";
import { horizonTx, sha256Hex, toSwapSettled, txEvents, toUnits, fromUnits } from "../packages/sdk/src/index.ts";
import { ROOT, pumasi } from "./lib.ts";
import { recordedSettles, recordedTxs, type RecordedTx } from "./runs.ts";
import { checkPools } from "./pools-not-ours.ts";

const p = pumasi();
const d = p.deployment;
let failures = 0;
const fail = (m: string) => {
  failures++;
  console.log(`FAIL  ${m}`);
};

// ------------------------------------------------------------------ 1
console.log("== 1/3 transactions on Horizon testnet");
const claims: RecordedTx[] = [];
const seen = new Set<string>();
const add = (t: RecordedTx) => {
  if (seen.has(t.hash)) return;
  seen.add(t.hash);
  claims.push(t);
};
const contracts: [string, any][] = [
  ...(["registry", "escrow", "intents", "market"] as const).map((k) => [k, (d.contracts as any)[k]] as [string, any]),
  ...Object.entries(d.contracts.budgets).map(([n, b]) => [`budget:${n}`, b] as [string, any]),
];
for (const [name, c] of contracts) {
  add({ file: "deployments/testnet.json", label: `${name}: wasm upload`, hash: c.uploadTx, ledger: c.uploadLedger, expect: "success" });
  add({ file: "deployments/testnet.json", label: `${name}: deploy ${c.contract}`, hash: c.deployTx, ledger: c.deployLedger, expect: "success" });
}
for (const s of d.setup) add({ file: "deployments/testnet.json", label: s.label, hash: s.hash, ledger: s.ledger, expect: "success" });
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
    const want = /#(\d+)/.exec(c.reason)?.[1];
    const res = await p.chain.server.getTransaction(c.hash);
    if (res.status === "FAILED" && want) {
      const err = p.chain.chainError(res as any, "settle", p.intents.id);
      if (String(err.detail.code) !== want) {
        ok = false;
        why = ` (decoded ${err.detail.name ?? err.detail.code}, label says #${want})`;
      } else why = ` -> ${err.detail.kind}.${err.detail.name} (#${want}) from the tx's diagnostic events`;
    } else if (res.status === "NOT_FOUND") why = " (RPC no longer retains it; Horizon status stands)";
  }
  if (ok) okCount++;
  else failures++;
  const tag = c.expect === "failed" ? "refused on purpose" : c.expect;
  console.log(`${ok ? "ok  " : "FAIL"}  ${c.hash.slice(0, 10)}…  ${state.padEnd(26)} ${tag.padEnd(18)} ${c.label}${why}`);
}
console.log(`${okCount}/${claims.length} transactions match their labels`);

// ------------------------------------------------------------------ 2
console.log("\n== 2/3 settle receipts");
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
console.log("\n== 3/3 pools are not ours");
const pools = await checkPools((l) => console.log(l));
if (!pools.ok) failures += pools.rows.filter((r) => !r.ok).length;

console.log(failures ? `\n${failures} check(s) FAILED` : `\nall checks passed: ${claims.length} transactions, ${settles.length} settles, ${pools.rows.length} pairs`);
process.exit(failures ? 1 : 0);
