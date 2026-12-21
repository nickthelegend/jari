/**
 * One job's receipt, worked out in this page from public data: the job, task,
 * answer and verdict from Soroban RPC, and the payments from Horizon, which is
 * a separate reader of the same ledger.
 */
import { scValToNative, xdr } from "@stellar/stellar-sdk";
import { TESTNET, fromUnits, moneyChecks, readEvents, refereeChecks, sha256Hex, taskHash, toRefTask, toUnits, type Job, type ReceiptCheck, type RefAnswer, type RefTask, type Verdict } from "@pumasi/sdk";
import { P } from "./chain";
import { kindName } from "./derive";
import { REC_JOBS, content, nameOf, runs } from "./recorded";

export interface Move {
  from: string;
  to: string;
  amount: string;
  asset: string;
}
export interface TxStep {
  what: string;
  hash: string;
  at?: string;
  moves: Move[];
}
export interface JobReceipt {
  job: Job;
  unit: string;
  byContract: boolean;
  task: RefTask | null;
  answer: RefAnswer | null;
  verdict: Verdict | null;
  checks: ReceiptCheck[];
  steps: TxStep[];
}

interface Op {
  type: string;
  transaction_hash: string;
  created_at: string;
  parameters?: { value: string; type: string }[];
  asset_balance_changes?: { asset_type: string; asset_code?: string; type: string; from: string; to: string; amount: string }[];
}
const H = TESTNET.horizonUrl;
async function horizon(path: string): Promise<any> {
  for (let i = 0; ; i++) {
    const r = await fetch(path.startsWith("http") ? path : H + path);
    if (r.ok) return r.json();
    if (r.status === 404) return null;
    if (i >= 3 || (r.status !== 429 && r.status < 500)) throw new Error(`Horizon answered HTTP ${r.status}`);
    await new Promise((d) => setTimeout(d, 800 * 2 ** i));
  }
}
const moves = (o: Op): Move[] => (o.asset_balance_changes ?? []).filter((c) => c.type === "transfer").map((c) => ({ from: c.from, to: c.to, amount: c.amount, asset: c.asset_type === "native" ? "XLM" : (c.asset_code ?? "token") }));

/** Contract calls an account sent since `since`, newest first. */
async function callsOf(account: string, since: number): Promise<{ op: Op; contract: string; fn: string; args: xdr.ScVal[] }[]> {
  const out: { op: Op; contract: string; fn: string; args: xdr.ScVal[] }[] = [];
  let url: string | null = `/accounts/${account}/operations?order=desc&limit=100`;
  for (let page = 0; url && page < 6; page++) {
    const body: any = await horizon(url);
    const recs: Op[] = body?._embedded?.records ?? [];
    for (const op of recs) {
      if (op.type !== "invoke_host_function" || !op.parameters?.length) continue;
      const v = op.parameters.map((p) => xdr.ScVal.fromXDR(p.value, "base64"));
      out.push({ op, contract: String(scValToNative(v[0])), fn: String(scValToNative(v[1])), args: v.slice(2) });
    }
    const oldest = recs[recs.length - 1];
    url = recs.length === 100 && Date.parse(oldest.created_at) / 1000 > since ? body._links.next.href : null;
  }
  return out;
}

/** Jobs of `pnpm hire` runs, whose check was sent by a third account. */
const REC_HIRE: Record<string, { post: string; handIn: string; check: string }> = Object.fromEntries(
  runs.filter((r) => r.data.kind === "pumasi-hire").flatMap((r) => (r.data.jobs as any[]).map((j) => [String(j.job), { post: j.post, handIn: j.handIn, check: j.check }])),
);

async function refereeSteps(j: Job, answered: boolean, decided: boolean): Promise<TxStep[]> {
  const id = j.id.toString();
  const rec = REC_HIRE[id];
  const found: Record<string, { hash: string; op?: Op }> = {};
  const mine = (c: { args: xdr.ScVal[] }, at: number) => c.args[at] && String(scValToNative(c.args[at])) === id;
  const made = Number(j.createdAt);
  const [buyer, worker] = await Promise.all([callsOf(j.buyer, made), j.provider === j.buyer ? [] : callsOf(j.provider, made)]);
  for (const c of [...buyer, ...worker]) {
    if (c.contract !== P.referee.id) continue;
    // a post does not carry its number: it is the one in the job's own second, with the job's own task
    if (c.fn === "post" && Date.parse(c.op.created_at) / 1000 === made && taskHash(toRefTask(scValToNative(c.args[4]))) === j.milestones[0].checkHash) found.post = { hash: c.op.transaction_hash, op: c.op };
    if (c.fn === "hand_in" && mine(c, 1)) found.handIn = { hash: c.op.transaction_hash, op: c.op };
    if (c.fn === "check" && mine(c, 0)) found.check = { hash: c.op.transaction_hash, op: c.op };
  }
  for (const k of ["post", "handIn", "check"] as const) if (!found[k] && rec) found[k] = { hash: rec[k] };
  if (decided && !found.check) {
    // pressed by somebody else: the contract's own events name the tx for about a week
    const latest = (await P.chain.server.getLatestLedger()).sequence;
    const from = Math.max(latest - 100_000, latest - Math.ceil((Date.now() / 1000 - made) / 4.9) - 30, 1);
    const ev = await readEvents(P.chain, [P.referee.id], from, { names: ["referee.check"] }).catch(() => []);
    const hit = ev.find((e) => String(e.fields.id) === id);
    if (hit) found.check = { hash: hit.txHash };
  }
  const what = { post: "Buyer locked the money", handIn: "Worker handed in the answer", check: "Contract checked it and moved the money" };
  const out: TxStep[] = [];
  for (const k of ["post", "handIn", "check"] as const) {
    if (!found[k] || (k === "handIn" && !answered)) continue;
    let op = found[k].op;
    op ??= (await horizon(`/transactions/${found[k].hash}/operations`))?._embedded?.records?.[0];
    out.push({ what: what[k], hash: found[k].hash, at: op?.created_at, moves: op ? moves(op) : [] });
  }
  return out;
}

/** Jobs decided by agents: every file they were judged on must hash to what the chain holds. */
function fileChecks(j: Job): ReceiptCheck[] {
  const out: ReceiptCheck[] = [];
  const add = (id: string, claim: string, hash: string | null | undefined) => {
    if (!hash || content[hash] === undefined) return;
    const here = sha256Hex(content[hash]);
    out.push({ id, ok: here === hash, claim, here, chain: hash });
  };
  add("spec", "The brief shown is the one the buyer locked money on", j.specHash);
  for (const [i, m] of j.milestones.entries()) {
    const n = i + 1;
    if (kindName(m.kind) !== "BuyerReview") add(`check${n}`, `Milestone ${n}: the check is the one agreed before any work`, m.checkHash);
    add(`result${n}`, `Milestone ${n}: the work shown is the work delivered`, m.resultHash);
    for (const a of m.attestations) {
      const raw = content[a.reportHash];
      if (raw === undefined) continue;
      let pass: unknown;
      try {
        pass = JSON.parse(raw).pass;
      } catch {
        /* shown as a mismatch below */
      }
      const here = sha256Hex(raw);
      out.push({ id: `report${n}-${a.verifier}`, ok: here === a.reportHash && pass === a.pass, claim: `Milestone ${n}: ${nameOf(a.verifier) ?? "the verifier"}'s report says ${a.pass ? "pass" : "fail"}, as the chain does`, here, chain: a.reportHash });
    }
  }
  return out;
}

export async function jobReceipt(idText: string): Promise<JobReceipt> {
  const id = BigInt(idText);
  const job = await P.escrow.job(id);
  const unit = nameOf(job.token) ?? "tokens";
  const byContract = job.milestones.every((m) => m.verifiers.length === 1 && m.verifiers[0] === P.referee.id);
  if (!byContract) {
    const steps = (REC_JOBS[idText]?.txs ?? []).map((t) => ({ what: t.label.replace(/^[a-z]:\s*/, ""), hash: t.hash, moves: [] }));
    return { job, unit, byContract, task: null, answer: null, verdict: null, checks: [...fileChecks(job), ...moneyChecks(job, unit)], steps };
  }
  const [task, answer, verdict] = await Promise.all([P.referee.task(id), P.referee.answer(id), P.referee.verdict(id)]);
  const steps = await refereeSteps(job, !!answer, !!verdict);
  const checks = [...refereeChecks(job, 0, P.referee.id, task, answer, verdict), ...moneyChecks(job, unit)];
  const last = steps.find((s) => s.what.startsWith("Contract"));
  if (verdict && last?.moves.length) {
    const to = verdict.pass ? job.provider : job.buyer;
    const got = last.moves.filter((m) => m.from === P.escrow.id && m.to === to).reduce((a, m) => a + toUnits(m.amount), 0n);
    const due = verdict.pass ? job.released : job.refunded;
    checks.push({ id: "horizon", ok: got === due, claim: `Horizon saw the escrow send it to the ${verdict.pass ? "worker" : "buyer"} in the same transaction as the check`, here: `${fromUnits(due)} ${unit}`, chain: `${fromUnits(got)} ${last.moves[0].asset}` });
  }
  return { job, unit, byContract, task, answer, verdict, checks, steps };
}
