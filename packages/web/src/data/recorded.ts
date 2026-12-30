/**
 * The committed recorded runs (runs/*.json) and deployments/testnet.json, bundled at
 * build time. Everything here was produced by a real testnet run; the chain is the
 * source for live state (data/chain.ts), these files are the receipts and labels.
 */
import { runs, quotes, content, deployment, type RunFile } from "virtual:jari-runs";
import { jariRunTxs } from "../../../../scripts/jari-txs";
import ledgers from "../../../../runs/ledgers/jari.json";
import type { GainEnd } from "@jari/sdk";
import { parseAmount } from "./format";

export { runs, quotes, content, deployment };
export type { RunFile };

export const D = deployment as any;
export const EXPLORER = "https://stellar.expert/explorer/testnet";
export const txUrl = (h: string) => `${EXPLORER}/tx/${h}`;
export const accountUrl = (a: string) => `${EXPLORER}/account/${a}`;
export const contractUrl = (a: string) => `${EXPLORER}/contract/${a}`;
export const addrUrl = (a: string) => (a.startsWith("C") ? contractUrl(a) : accountUrl(a));

export const heroRun = runs.find((r) => r.data.kind === "pumasi-hero-swap")!;
export const e2eRuns = runs.filter((r) => r.data.kind === "pumasi-e2e");
export const chatRun = runs.find((r) => r.data.kind === "pumasi-chat")!;
export const poolsRun = runs.find((r) => r.data.kind === "pumasi-pools-check");
export const mainE2E = e2eRuns.find((r) => r.data.steps?.i) ?? e2eRuns[0];

// ------------------------------------------------------------------ names
const ACCOUNT_NAMES: Record<string, string> = {
  deployer: "Deployer",
  owner: "Owner",
  ava: "Ava",
  hana: "Hana",
  dul: "Dul",
  user2: "user2",
  scout: "Scout",
  coda: "Coda",
  hazy: "Hazy",
  relay: "Relay",
  verSchema: "Schema check",
  verTests: "Test runner",
  ver1: "Quorum 1",
  ver2: "Quorum 2",
  ver3: "Quorum 3",
};
export const NAMES: Record<string, string> = {};
export const TEAM = new Set<string>();
for (const [k, a] of Object.entries<string>(D.accounts)) {
  NAMES[a] = ACCOUNT_NAMES[k] ?? k;
  TEAM.add(a);
}
export const CONTRACT_KEYS = ["record", "split", "bond", "gain", "court", "market", "registry", "escrow", "intents", "referee"].filter((k) => D.contracts[k]);
for (const k of CONTRACT_KEYS) NAMES[D.contracts[k].contract] = `${k} contract`;
export const AVA_BUDGET: string = D.contracts.budgets.ava.contract;
NAMES[AVA_BUDGET] = "Ava's budget";
for (const r of D.retired ?? []) NAMES[r.contract] = "Ava's budget v1 (retired)";
e2eRuns.forEach((r, i) => {
  const b = r.data.steps?.a?.budget?.contract;
  if (b) NAMES[b] = `e2e budget ${i + 1} (revoked)`;
});
NAMES[D.tokens.usdc] = "USDC";
NAMES[D.tokens.xlm] = "XLM";
NAMES["CAQCFVLOBK5GIULPNZRGATJJMIZL5BSP7X5YJVMGCPTUEPFM4AVSRCJU"] = "Blend USDC";
NAMES[D.external.soroswapRouter] = "Soroswap router";
NAMES[D.external.soroswapFactory] = "Soroswap factory";

/** Our own test of "No gain, no rent" (`pnpm record:gain`): new wallets of ours, one after the other. */
export const gainRuns = runs
  .filter((r) => r.data.kind === "jari-gain")
  .map(({ data: d }) => ({
    owner: d.record.owner as string,
    n: d.record.n as number,
    ended: (d.rentals as any[]).flatMap((r): GainEnd[] =>
      r.settled ? [{ who: r.who, k: r.k, earned: r.settled.earned, price: BigInt(d.offer.price), gain: BigInt(r.settled.gain), size: BigInt(r.settled.size), tx: r.settled.tx, at: Date.parse(r.settled.at) / 1000 }] : [],
    ),
    wallets: (d.rentals as any[]).map((r) => r.who as string),
  }));
for (const w of gainRuns.flatMap((r) => r.wallets)) TEAM.add(w);

export const nameOf = (a: string | null | undefined) => (a ? NAMES[a] : undefined);
export const tokenName = (a: string) => NAMES[a] ?? "token";
export const isTeam = (a: string) => TEAM.has(a);

/** Short descriptions for team-run agents, from the agent package's catalog (also on chain as model). */
export const AGENT_BY_ADDRESS: Record<string, any> = Object.fromEntries(Object.entries<any>(D.agents ?? {}).map(([id, a]) => [a.address, { id, ...a }]));

// ------------------------------------------------------------------ proof rows
export type Area = "Calls" | "Rentals" | "No gain, no rent" | "Splits" | "Staked jobs" | "Visits" | "Escrow" | "Swap" | "Plans" | "Budget" | "Paid calls" | "Setup";
export interface ProofRow {
  source: string;
  label: string;
  hash: string;
  ledger: number;
  expect: string;
  reason?: string;
  by?: string;
  at?: string;
  area: Area;
  contract?: string;
  amount?: { value: string; unit: string } | null;
}

function areaOf(label: string): Area {
  const l = label.toLowerCase();
  if (/^(record|split|bond|gain|court)(, first version)?: /.test(l)) return "Setup";
  if (/mpp charge|per call with mpp/.test(l)) return "Paid calls";
  if (/wasm upload|deploy |joins the registry|accounts with usdc|trustline|register\(|set_reporter|set_blend|: buy \d/.test(l)) return "Setup";
  if (/revoke|sweep the revoked|funds the budget|budget\.fund|: fund \(/.test(l)) return "Budget";
  if (/channel|plan #|lists plan|wholesale|subscribes|sub #|cancels sub|royalt/.test(l)) return "Plans";
  if (/job #|milestone|attests|task #|submission|purchase|delivers|arbiter|buyerreview/.test(l)) return "Escrow";
  if (/intent|bid |bid$| bids|settle|swap|yield/.test(l)) return "Swap";
  return "Budget";
}

function contractFor(area: Area, label: string, runBudget?: string): string | undefined {
  switch (area) {
    case "Calls":
      return D.contracts.record.contract;
    case "Splits":
      return D.contracts.split.contract;
    case "No gain, no rent":
      return D.contracts.gain.contract;
    case "Staked jobs":
      return D.contracts.court.contract;
    case "Rentals":
    case "Visits":
      return D.contracts.market.contract;
    case "Escrow":
      return D.contracts.escrow.contract;
    case "Swap":
      return /yield|blend/i.test(label) && /swaps 25 xlm/i.test(label) ? D.external.soroswapRouter : D.contracts.intents.contract;
    case "Plans":
      return D.contracts.market.contract;
    case "Paid calls":
      return D.tokens.usdc;
    case "Budget": {
      const m = /\b(C[A-Z0-9]{55})\b/.exec(label);
      if (m) return m[1];
      if (/v1/.test(label)) return D.retired?.[0]?.contract;
      return runBudget ?? AVA_BUDGET;
    }
    case "Setup": {
      const m = /\b(C[A-Z0-9]{55})\b/.exec(label);
      if (m) return m[1];
      const own = CONTRACT_KEYS.find((k) => label.startsWith(`${k}: `));
      if (own) return D.contracts[own].contract;
      if (/register|reporter/.test(label)) return D.contracts.registry.contract;
      if (/blend/i.test(label)) return D.contracts.intents.contract;
      return undefined;
    }
  }
}

function amountOf(label: string) {
  const a = parseAmount(label);
  if (a) return a;
  const u = /(\d{5,}) units/.exec(label);
  if (u) {
    const v = BigInt(u[1]);
    const w = v / 10_000_000n;
    const f = (v % 10_000_000n).toString().padStart(7, "0").replace(/0+$/, "");
    return { value: `${w}${f ? "." + f : ""}`, unit: "USDC" };
  }
  return null;
}

/** Labels state some amounts as 7-decimal integers ("120000 units"); the web shows them in USDC (every such label is a USDC amount). */
const unitText = (label: string) =>
  label.replace(/(\d{4,}) units/g, (_, n: string) => {
    const v = BigInt(n);
    const f = (v % 10_000_000n).toString().padStart(7, "0").replace(/0+$/, "");
    return `${v / 10_000_000n}${f ? "." + f : ""} USDC`;
  });

function buildProof(): ProofRow[] {
  const rows: ProofRow[] = [];
  const add = (source: string, label: string, hash: string | undefined, ledger: number | undefined, extra: Partial<ProofRow> = {}, runBudget?: string) => {
    if (!hash) return;
    const area = extra.area ?? areaOf(label);
    rows.push({ source, label: unitText(label), hash, ledger: ledger ?? 0, expect: extra.expect ?? "success", ...extra, area, contract: contractFor(area, label, runBudget), amount: amountOf(label) });
  };
  for (const k of CONTRACT_KEYS) {
    const x = D.contracts[k];
    add("deployments", `${k}: wasm upload`, x.uploadTx, x.uploadLedger);
    add("deployments", `${k}: deploy ${x.contract}`, x.deployTx, x.deployLedger);
  }
  for (const [n, b] of Object.entries<any>(D.contracts.budgets)) {
    add("deployments", `budget:${n}: wasm upload`, b.uploadTx, b.uploadLedger);
    add("deployments", `budget:${n}: deploy ${b.contract}`, b.deployTx, b.deployLedger);
    add("deployments", `budget:${n}: fund (owner -> ${b.contract}, ${b.funded} units)`, b.fundTx?.hash, b.fundTx?.ledger);
  }
  for (const r of D.retired ?? []) {
    add("deployments", `${r.name}: wasm upload`, r.uploadTx, r.uploadLedger);
    add("deployments", `${r.name}: deploy ${r.contract}`, r.deployTx, r.deployLedger);
    if (r.revoke) add("deployments", r.revoke.label, r.revoke.hash, r.revoke.ledger);
  }
  for (const s of D.setup ?? []) add("deployments", s.label, s.hash, s.ledger);
  for (const a of Object.values<any>(D.agents ?? {})) if (a.register) add("deployments", a.register.label, a.register.hash, a.register.ledger);
  for (const r of runs) {
    const jari = jariRunTxs(r.file, r.data);
    for (const t of jari) add(t.file, t.label, t.hash, (ledgers as Record<string, number>)[t.hash], { area: t.part });
    if (jari.length) continue;
    const runBudget = r.data.steps?.a?.budget?.contract ?? r.data.contracts?.budget;
    for (const t of r.data.txs ?? []) add(r.file, t.label, t.hash, t.ledger, { expect: t.expect ?? "success", reason: t.reason, by: t.by, at: t.at }, runBudget);
  }
  const seen = new Set<string>();
  return rows.filter((r) => (seen.has(r.hash) ? false : (seen.add(r.hash), true))).sort((a, b) => b.ledger - a.ledger);
}
export const PROOF = buildProof();
export const PROOF_REFUSALS = PROOF.filter((r) => r.expect !== "success");

// ------------------------------------------------------------------ jobs named in recorded runs
export interface RecMilestone {
  n: number;
  title: string;
  kind: string;
  amount: string;
  verifiers: string[];
  threshold: number;
  checkHash?: string;
}
export interface RecVerdict {
  verifier: string;
  pass: boolean;
  reportHash: string;
  why?: string;
  tx?: { hash: string; ledger: number; latencyMs?: number };
}
export interface RecDelivery {
  milestone: number;
  resultHash: string;
  resultPreview?: any;
  deliverTx?: { hash: string; ledger: number };
  verdicts: RecVerdict[];
  milestoneStatus?: string;
  jobStatus?: string;
  released?: string;
  refunded?: string;
}
export interface RecJob {
  id: string;
  file: string;
  provider?: string;
  total?: string;
  specHash?: string;
  url?: string;
  milestones: RecMilestone[];
  openTx?: { hash: string; ledger: number };
  deliveries: Record<number, RecDelivery>;
  final?: any;
  txs: ProofRow[];
  note?: string;
}

function buildJobs(): Record<string, RecJob> {
  const jobs: Record<string, RecJob> = {};
  const get = (id: string, file: string) => (jobs[id] ??= { id, file, milestones: [], deliveries: {}, txs: [] });
  const walk = (o: any, file: string, ctxUrl?: string, note?: string) => {
    if (!o || typeof o !== "object") return;
    if (Array.isArray(o)) return o.forEach((x) => walk(x, file, ctxUrl, note));
    const url = typeof o.url === "string" ? o.url : ctxUrl;
    const nt = typeof o.note === "string" ? o.note : note;
    if (typeof o.job === "string" && Array.isArray(o.milestones) && o.tx?.hash && o.milestones[0]?.title) {
      const j = get(o.job, file);
      Object.assign(j, { provider: o.provider, total: o.total, specHash: o.specHash, milestones: o.milestones, openTx: o.tx, url: j.url ?? url });
    }
    if (typeof o.job === "string" && typeof o.milestone === "number" && Array.isArray(o.verdicts)) {
      const j = get(o.job, file);
      j.deliveries[o.milestone] = { milestone: o.milestone, resultHash: o.resultHash, resultPreview: o.resultPreview, deliverTx: o.deliverTx, verdicts: o.verdicts, milestoneStatus: o.milestoneStatus, jobStatus: o.jobStatus, released: o.released, refunded: o.refunded };
      j.provider ??= o.provider;
    }
    if (typeof o.job === "string" && o.status && Array.isArray(o.milestones) && o.buyer) {
      const j = get(o.job, file);
      j.final = o;
      j.provider ??= o.provider;
      if (nt && !j.note) j.note = nt;
    }
    for (const [k, v] of Object.entries(o)) if (k !== "txs" && k !== "events") walk(v, file, url, nt);
    if (Array.isArray(o.events)) for (const e of o.events) if (e.event === "tool_result" && e.data?.result) walk(e.data.result, file, url, nt);
  };
  for (const r of runs) if (r.data.kind === "pumasi-e2e" || r.data.kind === "pumasi-chat") walk(r.data, r.file);
  for (const row of PROOF) {
    const m = /job #(\d+)/.exec(row.label);
    if (m) get(m[1], row.source).txs.push(row);
  }
  for (const j of Object.values(jobs)) j.txs.sort((a, b) => a.ledger - b.ledger);
  return jobs;
}
export const REC_JOBS = buildJobs();

// ------------------------------------------------------------------ swap intents named in recorded runs
export interface RecIntent {
  id: string;
  file: string;
  amountIn?: string;
  quote?: { sha256: string; destAmount?: string; path?: string[]; url?: string; fetchedAt?: string; file?: string };
  legs?: { amountIn: string; pairs: string[]; tokens?: string[]; expectedOut?: string }[];
  settleTx?: string;
  settledEvent?: any;
  postTx?: { hash: string; ledger: number };
  solverArgs?: Record<string, string>;
  bidsRecorded?: { solver: string; promisedOut: string; ledger: number }[];
  receiptText?: Record<string, string>;
  winnerName?: string;
  notes?: string[];
  txs: ProofRow[];
}

function buildIntents(): Record<string, RecIntent> {
  const out: Record<string, RecIntent> = {};
  const get = (id: string, file: string) => (out[id] ??= { id, file, txs: [] });
  const h = heroRun?.data;
  if (h) {
    for (const part of ["partA", "partB"]) {
      const x = h[part];
      if (!x) continue;
      const i = get(String(x.intentId ?? x.intent?.id), heroRun.file);
      Object.assign(i, {
        amountIn: x.amountIn,
        quote: x.horizonQuote ? { sha256: x.horizonQuote.sha256, destAmount: x.horizonQuote.destAmount, path: x.horizonQuote.path, url: x.horizonQuote.url, fetchedAt: x.horizonQuote.fetchedAt, file: x.horizonQuote.file } : undefined,
        legs: x.legs,
        settleTx: x.settleTx,
        settledEvent: x.settledEvent,
        bidsRecorded: x.bids,
        winnerName: x.winner,
        solverArgs: x.solverProcesses ? Object.fromEntries(Object.entries<any>(x.solverProcesses).map(([k, v]) => [k, v.args])) : undefined,
        notes: h.notes,
      });
    }
  }
  const walk = (o: any, file: string) => {
    if (!o || typeof o !== "object") return;
    if (Array.isArray(o)) return o.forEach((x) => walk(x, file));
    if (typeof o.intent === "string" && o.quoteSha256 && o.tx?.hash) {
      const i = get(o.intent, file);
      i.amountIn ??= o.amountIn;
      i.quote ??= { sha256: o.quoteSha256, path: o.horizonPath, url: o.quoteUrl };
      i.postTx = o.tx;
    }
    if (typeof o.intent === "string" && o.status && o.receipt && typeof o.receipt === "object" && o.receipt.reference) {
      const i = get(o.intent, file);
      i.receiptText = o.receipt;
      i.winnerName ??= o.winner;
    }
    for (const [k, v] of Object.entries(o)) if (k !== "txs" && k !== "events") walk(v, file);
    if (Array.isArray(o.events)) for (const e of o.events) if (e.event === "tool_result" && e.data?.result) walk(e.data.result, file);
  };
  for (const r of runs) if (r.data.kind === "pumasi-e2e" || r.data.kind === "pumasi-chat") walk(r.data, r.file);
  for (const row of PROOF) {
    const m = /(?:intent #|on #|settle #|post_swap #)(\d+)/.exec(row.label);
    if (m && row.area === "Swap" && !/yield/i.test(row.label)) get(m[1], row.source).txs.push(row);
  }
  for (const i of Object.values(out)) i.txs.sort((a, b) => a.ledger - b.ledger);
  return out;
}
export const REC_INTENTS = buildIntents();

/** Pair -> creator check recorded by scripts/pools-not-ours.ts --out. */
export const PAIR_CHECKS: Record<string, { creator: string; created: string; ok: boolean; lpHeld: Record<string, string> }> = Object.fromEntries(
  (poolsRun?.data.rows ?? []).map((r: any) => [r.pair, r]),
);

// ------------------------------------------------------------------ resale: channel settles with royalties
export interface RoyaltyRec {
  channel: string;
  cumulative: string;
  calls: number;
  delta: string;
  callsDelta: number;
  royalty: string;
  toRelay: string;
  hash: string;
  ledger: number;
  why: string;
  file: string;
  at?: string;
}
export const ROYALTIES: RoyaltyRec[] = (() => {
  const out: RoyaltyRec[] = [];
  for (const r of e2eRuns) {
    const i = r.data.steps?.i;
    for (const s of i?.settles ?? []) out.push({ ...s, file: r.file });
    const m = r.data.steps?.m?.settleDuringWait;
    if (m) out.push({ ...m, file: r.file });
  }
  const at = new Map(PROOF.map((p) => [p.hash, p.at]));
  return out.map((x) => ({ ...x, at: at.get(x.hash) })).sort((a, b) => a.ledger - b.ledger);
})();

// ------------------------------------------------------------------ budget: revokes and spends
export interface RevokeRec {
  label: string;
  budget: string;
  returned: string;
  channelsClosing: string[];
  hash: string;
  ledger: number;
  file: string;
}
export const REVOKES: RevokeRec[] = (() => {
  const out: RevokeRec[] = [];
  for (const r of D.retired ?? []) if (r.revoke) out.push({ label: r.revoke.label, budget: r.contract, returned: `${(Number(r.revoke.returned) / 1e7).toFixed(7).replace(/0+$/, "")} USDC`, channelsClosing: [], hash: r.revoke.hash, ledger: r.revoke.ledger, file: "deployments/testnet.json" });
  for (const r of e2eRuns) {
    const b = r.data.steps?.a?.budget?.contract;
    for (const rv of [r.data.steps?.m?.revoke, r.data.steps?.end?.revoke]) {
      if (rv?.tx) out.push({ label: "Owner revokes Ava's budget in one tx", budget: b, returned: rv.returned, channelsClosing: rv.channelsClosing ?? [], hash: rv.tx.hash, ledger: rv.tx.ledger, file: r.file });
    }
  }
  return out.sort((a, b) => a.ledger - b.ledger);
})();

/** The full revoke story of the main e2e run (step m). */
export const REVOKE_STORY = mainE2E?.data.steps?.m;
export const OFFCHAIN_REFUSALS: { label: string; code: string; error: string; file: string }[] = runs.flatMap((r) => (r.data.offChainRefusals ?? []).map((x: any) => ({ ...x, file: r.file })));

export const SPENDS = PROOF.filter((p) => /through the budget|budget\.spend/i.test(p.label));

export const quoteText = (sha: string) => quotes[sha];
