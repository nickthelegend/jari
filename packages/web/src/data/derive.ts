/** View models: chain records joined with the labels and evidence of the recorded runs. */
import type { AgentRow, IntentFull, Job } from "./chain";
import type { RailMilestone } from "../ui/MilestoneRail";
import { AGENT_BY_ADDRESS, D, REC_INTENTS, REC_JOBS, chatRun, isTeam, nameOf, tokenName } from "./recorded";

/** Service lines and disclosures exactly as the agent server returned them in the recorded chat (list_providers). */
const LISTED: Record<string, { service?: string; disclosure?: string | null }> = (() => {
  const out: Record<string, any> = {};
  for (const e of chatRun?.data.events ?? []) if (e.event === "tool_result" && e.data.name === "list_providers") for (const p of e.data.result?.providers ?? []) out[p.address] = { service: p.service, disclosure: p.disclosure };
  return out;
})();
export const SETUP_ROWS: { name: string; model: string; env: string; note: string }[] = (() => {
  for (const e of chatRun?.data.events ?? [])
    if (e.event === "tool_result" && e.data.name === "list_providers")
      return [
        ...(e.data.result.setupRequired ?? []).map((s: any) => ({ name: s.name, model: s.model, env: s.env, note: `Listed, not run: no ${s.env} on this deployment. Pumasi never stands in a fake answer.` })),
        { name: "x402 rail (OZ Channels)", model: "x402 facilitator", env: "OZ_API_KEY", note: `${e.data.result.x402?.note ?? "MPP Charge is the live per-call rail"}. x402 stays off until an OZ Channels key exists.` },
      ];
  return [];
})();

export interface ProviderView {
  address: string;
  name: string;
  role: "Provider" | "Verifier" | "Reseller" | "Solver";
  model: string;
  endpoint: string;
  price: bigint;
  priceUnit: string;
  priceWhat: string;
  runByTeam: boolean;
  service?: string;
  disclosure?: string | null;
  passed: number;
  failed: number;
  wins?: number;
  royalties: bigint;
  surplusPaid?: bigint;
  registeredAt?: bigint;
}

const ROLE_NAME = ["Provider", "Solver", "Verifier", "Reseller"] as const;
export const roleName = (r: number) => ROLE_NAME[r] ?? "Agent";

export function providerView(a: AgentRow): ProviderView {
  const role = roleName(a.info.role) as ProviderView["role"];
  const listed = LISTED[a.info.who];
  const rec = AGENT_BY_ADDRESS[a.info.who];
  return {
    address: a.info.who,
    name: a.info.name,
    role,
    model: a.info.model,
    endpoint: a.info.endpoint,
    price: a.info.price,
    priceUnit: "USDC",
    priceWhat: role === "Verifier" ? "check" : role === "Reseller" ? "call" : role === "Solver" ? "bid" : "call",
    runByTeam: a.info.runByTeam,
    service: listed?.service ?? (role === "Verifier" ? `verifier: ${a.info.model}` : role === "Reseller" ? `${rec?.model ?? a.info.model}` : undefined),
    disclosure: listed?.disclosure ?? null,
    passed: a.rep.passed,
    failed: a.rep.failed,
    wins: a.rep.wins,
    royalties: a.rep.royalties,
    surplusPaid: a.rep.surplusPaid,
    registeredAt: a.info.registeredAt,
  };
}

export interface ReceiptData {
  id: string;
  status: string;
  tokenIn: string;
  tokenOut: string;
  amountIn: bigint;
  quote: bigint;
  signedMin: bigint;
  quoteHash?: string;
  reference: bigint;
  delivered: bigint;
  userOut: bigint;
  solverOut: bigint;
  solverBps: number;
  ledger: number;
  postedLedger?: number;
  solver?: string | null;
  solverName?: string;
  solverTeam?: boolean;
  user?: string;
  settleTx?: string;
  legs?: { amountIn: string; pairs: string[] }[];
  quotePath?: string[];
  promisedOut?: bigint;
  source?: string;
}

export function receiptFrom(f: IntentFull): ReceiptData {
  const i = f.intent;
  const rec = REC_INTENTS[i.id.toString()];
  const rc = f.receipt;
  const settled = i.status === "Settled" && rc;
  const winnerBid = f.bids.find((b) => b.solver === i.winner);
  return {
    id: i.id.toString(),
    status: i.status,
    tokenIn: tokenName(i.tokenIn),
    tokenOut: tokenName(i.tokenOut),
    amountIn: i.amountIn,
    quote: settled ? rc.quote : i.quote,
    signedMin: i.signedMin,
    quoteHash: i.quoteHash,
    reference: settled ? rc.reference : i.reference,
    delivered: settled ? rc.delivered : i.delivered,
    userOut: settled ? rc.userOut : i.userOut,
    solverOut: settled ? rc.solverOut : i.solverOut,
    solverBps: i.solverBps,
    ledger: settled ? rc.ledger : i.status === "Open" ? i.fillUntil : i.settledLedger,
    postedLedger: i.postedLedger,
    solver: i.winner,
    solverName: i.winner ? nameOf(i.winner) : undefined,
    solverTeam: i.winner ? isTeam(i.winner) : false,
    user: i.user,
    settleTx: rec?.settleTx ?? rec?.txs.find((t) => /settles? /i.test(t.label) && t.expect === "success")?.hash,
    legs: rec?.legs,
    promisedOut: winnerBid?.promisedOut ?? i.bestOut,
  };
}

const KIND = ["TestHash", "Schema", "Quorum", "BuyerReview"];
export const kindName = (k: number) => KIND[k] ?? `kind ${k}`;

export function jobTitle(id: string) {
  const r = REC_JOBS[id];
  if (!r?.milestones.length) return null;
  const t = r.milestones.map((m) => m.title).join(" + ");
  return t.charAt(0).toUpperCase() + t.slice(1);
}

export function railFrom(j: Job): RailMilestone[] {
  const rec = REC_JOBS[j.id.toString()];
  return j.milestones.map((m, idx) => {
    const n = idx + 1;
    const rm = rec?.milestones.find((x) => x.n === n);
    const del = rec?.deliveries[n];
    const verdicts = m.attestations.map((a) => {
      const rv = del?.verdicts.find((v) => v.reportHash === a.reportHash);
      return { verifier: nameOf(a.verifier) ?? a.verifier.slice(0, 6), pass: a.pass, reportHash: a.reportHash, why: rv?.why, tx: rv?.tx?.hash ?? rec?.txs.find((t) => t.label.includes(`attests job #${j.id} milestone ${n}`) && t.by === nameOf(a.verifier))?.hash };
    });
    const kind = kindName(m.kind);
    const vlabel = kind === "Quorum" ? `quorum ${m.threshold}/${m.verifiers.length}` : kind === "BuyerReview" ? "buyer review" : m.verifiers.map((v) => nameOf(v) ?? v.slice(0, 6)).join(", ");
    return {
      n,
      title: rm?.title ?? (kind === "BuyerReview" ? "delivery reviewed by the buyer" : `milestone ${n}`),
      amount: m.amount,
      kind: kind === "TestHash" ? "test-hash" : kind.toLowerCase(),
      verifierLabel: vlabel,
      status: m.status,
      checkHash: m.checkHash,
      resultHash: m.resultHash,
      deliverTx: del?.deliverTx?.hash ?? rec?.txs.find((t) => t.label.includes(`delivers job #${j.id} milestone ${n}`))?.hash,
      verdicts,
    };
  });
}

export const usdcOf = (token: string) => tokenName(token);
export const D_ = D;

/** The hero swap's receipt exactly as its settled event recorded it (runs/hero-*.json). */
export function recordedReceipt(id: string): ReceiptData | null {
  const r = REC_INTENTS[id];
  const e = r?.settledEvent;
  if (!e) return null;
  return {
    id,
    status: "Settled",
    tokenIn: tokenName(e.tokenIn),
    tokenOut: tokenName(e.tokenOut),
    amountIn: BigInt(e.amountIn),
    quote: BigInt(e.quote),
    signedMin: BigInt(e.signedMin),
    quoteHash: r.quote?.sha256,
    reference: BigInt(e.reference),
    delivered: BigInt(e.delivered),
    userOut: BigInt(e.userOut),
    solverOut: BigInt(e.solverOut),
    solverBps: e.solverBps,
    ledger: e.ledger,
    solver: e.solver,
    solverName: nameOf(e.solver),
    solverTeam: isTeam(e.solver),
    user: e.user,
    settleTx: e.txHash,
    legs: r.legs,
    promisedOut: BigInt(e.promisedOut),
  };
}
