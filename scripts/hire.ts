/**
 * The keyless hire path from a terminal, on testnet, with four fresh Friendbot
 * wallets and no .env: a buyer hires Quill and Smudge for both kinds of job,
 * and the referee contract pays or refunds each one. Then a stranger tries to
 * check a paid job again and is refused on chain. Writes runs/hire-*.json.
 *
 *   pnpm hire
 */
import { Keypair } from "@stellar/stellar-sdk";
import {
  RefereeWorker,
  SAMPLE_MATCH,
  SAMPLE_QUOTES,
  TESTNET,
  WORKERS,
  answerHash,
  ensureFunded,
  explorer,
  fromUnits,
  judge,
  sendUnsimulated,
  sv,
  taskHash,
  toUnits,
  tokenBalance,
  verdictHash,
  verdictText,
  type RefAnswer,
  type RefTask,
  type WorkerId,
} from "../packages/sdk/src/index.ts";
import { ROOT, pumasi, writeJson } from "./lib.ts";

const p = pumasi();
const started = new Date().toISOString();
const PAY = toUnits("25");
const txs: { label: string; hash: string; ledger: number; expect: string; reason?: string; by?: string }[] = [];
const rec = (label: string, r: { hash: string; ledger: number }, by: string) => {
  txs.push({ label, hash: r.hash, ledger: r.ledger, expect: "success", by });
  console.log(`  ${label}\n    ${explorer.tx(r.hash)}`);
};

const cost = { onCost: (c: bigint) => console.log(`  signing: the network takes about ${fromUnits(c)} XLM`) };

const [buyer, quill, smudge, stranger] = await Promise.all(
  [0, 1, 2, 3].map(async () => {
    const k = Keypair.random();
    await ensureFunded(p.chain, k.publicKey());
    return k;
  }),
);
const keys: Record<WorkerId, Keypair> = { quill, smudge };
console.log(`four Friendbot wallets: buyer ${buyer.publicKey().slice(0, 6)}…, Quill ${quill.publicKey().slice(0, 6)}…, Smudge ${smudge.publicKey().slice(0, 6)}…, stranger ${stranger.publicKey().slice(0, 6)}…`);

const handed = new Map<string, { hash: string; ledger: number; answer: RefAnswer }>();
const stop = new AbortController();
const loops = (Object.keys(keys) as WorkerId[]).map((w) =>
  new RefereeWorker({
    referee: p.referee,
    escrow: p.escrow,
    key: keys[w],
    worker: w,
    lookback: 5,
    onEvent: (e) => {
      if (e.type === "handed-in") handed.set(e.job.toString(), e);
      if (e.type === "error" || e.type === "cannot") console.log(`  ${WORKERS[w].name}: ${e.reason}`);
    },
  }).run(stop.signal),
);

const jobs: any[] = [];
let failures = 0;
const must = (ok: boolean, what: string) => {
  if (!ok) failures++;
  console.log(`  ${ok ? "ok  " : "FAIL"} ${what}`);
};
const plan: { w: WorkerId; name: string; task: RefTask }[] = [
  { w: "quill", name: "exact quotes", task: SAMPLE_QUOTES },
  { w: "smudge", name: "exact quotes", task: SAMPLE_QUOTES },
  { w: "quill", name: "match a payment to invoices", task: SAMPLE_MATCH },
  { w: "smudge", name: "match a payment to invoices", task: SAMPLE_MATCH },
];
for (const { w, name, task } of plan) {
  const who = WORKERS[w].name;
  console.log(`\n${name}, ${who}, ${fromUnits(PAY)} XLM`);
  const deadline = BigInt(Math.floor(Date.now() / 1000) + 3600);
  const post = await p.referee.post(buyer, { provider: keys[w].publicKey(), token: TESTNET.xlm, amount: PAY, task, deadline }, cost);
  const id = post.returnValue;
  rec(`referee.post job #${id}: ${name}, buyer locks ${fromUnits(PAY)} XLM for ${who}`, post, "buyer");
  for (let i = 0; !handed.has(id.toString()); i++) {
    if (i > 60) throw new Error(`${who} did not answer job #${id} in a minute`);
    await new Promise((r) => setTimeout(r, 1000));
  }
  const h = handed.get(id.toString())!;
  rec(`referee.hand_in job #${id}: ${who} hands in its answer`, h, who);

  const before = await tokenBalance(p.chain, TESTNET.xlm, keys[w].publicKey());
  const again = await p.chain.simulate(stranger.publicKey(), p.referee.op("check", [sv.u64(id), sv.u32(0)]));
  const check = await p.referee.check(stranger, id, 0, cost);
  const v = check.returnValue;
  rec(`referee.check job #${id}: the contract ${v.pass ? `pays ${who}` : "refunds the buyer"} (${verdictText(v, task)})`, check, "stranger");
  const [after, job] = await Promise.all([tokenBalance(p.chain, TESTNET.xlm, keys[w].publicKey()), p.escrow.job(id)]);

  const local = judge(task, h.answer);
  const m = job.milestones[0];
  must(v.pass === WORKERS[w].honest, `${who} ${WORKERS[w].honest ? "is paid" : "is refused"}`);
  must(verdictHash(local) === verdictHash(v) && m.attestations[0].reportHash === verdictHash(local), "the same check run here gives the verdict hash on chain");
  must(m.checkHash === taskHash(task) && m.resultHash === answerHash(h.answer), "task and answer hash to check_hash and result_hash");
  must(after - before === (v.pass ? PAY : 0n) && job.released === (v.pass ? PAY : 0n) && job.refunded === (v.pass ? 0n : PAY), `worker +${fromUnits(after - before)} XLM, released ${fromUnits(job.released)}, refunded ${fromUnits(job.refunded)}`);
  jobs.push({ job: id, kind: task.kind, worker: w, amount: PAY, verdict: v, says: verdictText(v, task), post: post.hash, handIn: h.hash, check: check.hash });

  if (jobs.length === 1) {
    if (!("transactionData" in again)) throw new Error("no footprint for the second check");
    const r = await sendUnsimulated(p.chain, stranger, p.referee.id, "check", [sv.u64(id), sv.u32(0)], again.transactionData.build(), "second check");
    const reason = r.error?.detail.name ? `${r.error.detail.kind}.${r.error.detail.name} (#${r.error.detail.code})` : r.error?.message;
    must(!r.successful, `a second check of job #${id} is refused on chain: ${reason}`);
    txs.push({ label: `referee.check job #${id} again: refused, the job was already paid`, hash: r.hash, ledger: r.ledger, expect: "failed", reason, by: "stranger" });
    console.log(`    ${explorer.tx(r.hash)}`);
  }
}
stop.abort();
await Promise.all(loops);

const file = `${ROOT}runs/hire-${started.replace(/[:.]/g, "-")}.json`;
if (!failures)
  writeJson(file, {
    kind: "pumasi-hire",
    network: "testnet",
    startedAt: started,
    note: "Fresh Friendbot wallets, no .env. Quill and Smudge are plain code (packages/sdk/src/worker.ts); Smudge gets one thing wrong on purpose.",
    contracts: { referee: p.referee.id, escrow: p.escrow.id },
    accounts: { buyer: buyer.publicKey(), quill: quill.publicKey(), smudge: smudge.publicKey(), stranger: stranger.publicKey() },
    jobs,
    txs,
  });
console.log(failures ? `\n${failures} check(s) FAILED, nothing recorded` : `\nwrote ${file.slice(ROOT.length)}`);
process.exit(failures ? 1 : 0);
