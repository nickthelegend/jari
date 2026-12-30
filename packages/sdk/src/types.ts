/** Typed records for every Jari contract type, decoded from ScVals. */
import { xdr } from "@stellar/stellar-sdk";
import { big, hex, native, num, opt } from "./scval.js";

// ------------------------------------------------------------------ registry
export const Role = { Provider: 0, Solver: 1, Verifier: 2, Reseller: 3 } as const;
export type RoleId = (typeof Role)[keyof typeof Role];

export interface AgentInfo {
  who: string;
  role: number;
  name: string;
  endpoint: string;
  model: string;
  price: bigint;
  runByTeam: boolean;
  registeredAt: bigint;
  updatedAt: bigint;
}
export interface Rep {
  passed: number;
  failed: number;
  wins: number;
  defaults: number;
  surplusPaid: bigint;
  royalties: bigint;
}

export const toAgentInfo = (o: any): AgentInfo => ({
  who: o.who,
  role: num(o.role),
  name: String(o.name),
  endpoint: String(o.endpoint),
  model: String(o.model),
  price: big(o.price),
  runByTeam: Boolean(o.run_by_team),
  registeredAt: big(o.registered_at),
  updatedAt: big(o.updated_at),
});
export const toRep = (o: any): Rep => ({
  passed: num(o.passed),
  failed: num(o.failed),
  wins: num(o.wins),
  defaults: num(o.defaults),
  surplusPaid: big(o.surplus_paid),
  royalties: big(o.royalties),
});

// ------------------------------------------------------------------ intents
export const IntentStatus = ["Open", "Settled", "Expired", "Cancelled"] as const;
export type IntentStatusName = (typeof IntentStatus)[number];

export interface Bid {
  solver: string;
  promisedOut: bigint;
  ledger: number;
}
export interface Leg {
  amountIn: bigint;
  /** Soroswap pairs walked from token_in. */
  pairs: string[];
}
export interface Receipt {
  id: bigint;
  quote: bigint;
  signedMin: bigint;
  reference: bigint;
  delivered: bigint;
  userOut: bigint;
  solverOut: bigint;
  ledger: number;
}
export interface Intent {
  id: bigint;
  user: string;
  tokenIn: string;
  tokenOut: string;
  amountIn: bigint;
  signedMin: bigint;
  quoteHash: string;
  refPath: string[];
  solverBps: number;
  postedLedger: number;
  bidLedgers: number;
  fillLedgers: number;
  status: IntentStatusName;
  winner: string | null;
  bestOut: bigint;
  bidCount: number;
  quote: bigint;
  reference: bigint;
  delivered: bigint;
  userOut: bigint;
  solverOut: bigint;
  settledLedger: number;
  createdAt: bigint;
  /** Last ledger a bid is accepted. */
  bidUntil: number;
  /** Last ledger the winner may settle. */
  fillUntil: number;
}
export const toBid = (o: any): Bid => ({ solver: o.solver, promisedOut: big(o.promised_out), ledger: num(o.ledger) });
export const toReceipt = (o: any): Receipt => ({
  id: big(o.id),
  quote: big(o.quote),
  signedMin: big(o.signed_min),
  reference: big(o.reference),
  delivered: big(o.delivered),
  userOut: big(o.user_out),
  solverOut: big(o.solver_out),
  ledger: num(o.ledger),
});
export const toIntent = (o: any): Intent => {
  const posted = num(o.posted_ledger);
  const bidL = num(o.bid_ledgers);
  const fillL = num(o.fill_ledgers);
  return {
    id: big(o.id),
    user: o.user,
    tokenIn: o.token_in,
    tokenOut: o.token_out,
    amountIn: big(o.amount_in),
    signedMin: big(o.signed_min),
    quoteHash: hex(o.quote_hash)!,
    refPath: o.ref_path as string[],
    solverBps: num(o.solver_bps),
    postedLedger: posted,
    bidLedgers: bidL,
    fillLedgers: fillL,
    status: IntentStatus[num(o.status)],
    winner: opt(o.winner, String),
    bestOut: big(o.best_out),
    bidCount: num(o.bid_count),
    quote: big(o.quote),
    reference: big(o.reference),
    delivered: big(o.delivered),
    userOut: big(o.user_out),
    solverOut: big(o.solver_out),
    settledLedger: num(o.settled_ledger),
    createdAt: big(o.created_at),
    bidUntil: posted + bidL,
    fillUntil: posted + bidL + fillL,
  };
};

export const YieldStatus = ["Open", "Active", "Closed", "Cancelled"] as const;
export interface YieldIntent {
  id: bigint;
  user: string;
  token: string;
  amount: bigint;
  benchPool: string;
  solverBps: number;
  minSecs: bigint;
  status: (typeof YieldStatus)[number];
  solver: string | null;
  pool: string | null;
  bTokens: bigint;
  benchRateStart: bigint;
  benchRateEnd: bigint;
  startedAt: bigint;
  closedAt: bigint;
  got: bigint;
  benchmark: bigint;
  surplus: bigint;
  userOut: bigint;
  solverOut: bigint;
  createdAt: bigint;
}
export const toYield = (o: any): YieldIntent => ({
  id: big(o.id),
  user: o.user,
  token: o.token,
  amount: big(o.amount),
  benchPool: o.bench_pool,
  solverBps: num(o.solver_bps),
  minSecs: big(o.min_secs),
  status: YieldStatus[num(o.status)],
  solver: opt(o.solver, String),
  pool: opt(o.pool, String),
  bTokens: big(o.b_tokens),
  benchRateStart: big(o.bench_rate_start),
  benchRateEnd: big(o.bench_rate_end),
  startedAt: big(o.started_at),
  closedAt: big(o.closed_at),
  got: big(o.got),
  benchmark: big(o.benchmark),
  surplus: big(o.surplus),
  userOut: big(o.user_out),
  solverOut: big(o.solver_out),
  createdAt: big(o.created_at),
});

// ------------------------------------------------------------------ escrow
export const MilestoneKind = { TestHash: 0, Schema: 1, Quorum: 2, BuyerReview: 3 } as const;
export const MsStatus = ["Pending", "Delivered", "Released", "Failed", "Refunded"] as const;
export const JobStatus = ["Open", "Frozen", "Completed", "Expired"] as const;
export const TaskSubStatus = ["Pending", "Accepted", "Rejected", "Disputed", "WorkerWon", "OwnerWon", "Forfeited", "Returned"] as const;
export const TaskStatus = ["Open", "Done", "Cancelled"] as const;
export const PurchaseStatus = ["Locked", "Revealed", "Refunded"] as const;

export interface MilestoneIn {
  amount: bigint;
  kind: number;
  checkHash: string;
  verifiers: string[];
  threshold: number;
  fee: bigint;
}
export interface Attestation {
  verifier: string;
  pass: boolean;
  reportHash: string;
  at: bigint;
}
export interface Milestone extends MilestoneIn {
  status: (typeof MsStatus)[number];
  resultHash: string | null;
  deliveredAt: bigint;
  settledAt: bigint;
  attestations: Attestation[];
  passes: number;
  fails: number;
}
export interface Job {
  id: bigint;
  buyer: string;
  provider: string;
  token: string;
  specHash: string;
  deadline: bigint;
  createdAt: bigint;
  status: (typeof JobStatus)[number];
  next: number;
  failedIdx: number | null;
  total: bigint;
  released: bigint;
  feesPaid: bigint;
  refunded: bigint;
  milestones: Milestone[];
}
export interface Submission {
  worker: string;
  resultHash: string;
  deposit: bigint;
  status: (typeof TaskSubStatus)[number];
  at: bigint;
  rejectedAt: bigint;
}
export interface Task {
  id: bigint;
  owner: string;
  token: string;
  reward: bigint;
  specHash: string;
  freeSubmissions: number;
  deposit: bigint;
  arbiter: string;
  minPassed: number;
  deadline: bigint;
  status: (typeof TaskStatus)[number];
  workers: string[];
  subs: Submission[];
  winner: number | null;
  createdAt: bigint;
}
export interface Purchase {
  id: bigint;
  buyer: string;
  provider: string;
  token: string;
  amount: bigint;
  keyHash: string;
  ctHash: string;
  expiry: bigint;
  status: (typeof PurchaseStatus)[number];
  key: string | null;
  createdAt: bigint;
  settledAt: bigint;
}
const toAtt = (o: any): Attestation => ({ verifier: o.verifier, pass: Boolean(o.pass), reportHash: hex(o.report_hash)!, at: big(o.at) });
const toMs = (o: any): Milestone => ({
  amount: big(o.amount),
  kind: num(o.kind),
  checkHash: hex(o.check_hash)!,
  verifiers: o.verifiers as string[],
  threshold: num(o.threshold),
  fee: big(o.fee),
  status: MsStatus[num(o.status)],
  resultHash: opt(o.result_hash, (b) => hex(b)!),
  deliveredAt: big(o.delivered_at),
  settledAt: big(o.settled_at),
  attestations: (o.attestations as any[]).map(toAtt),
  passes: num(o.passes),
  fails: num(o.fails),
});
export const toJob = (o: any): Job => ({
  id: big(o.id),
  buyer: o.buyer,
  provider: o.provider,
  token: o.token,
  specHash: hex(o.spec_hash)!,
  deadline: big(o.deadline),
  createdAt: big(o.created_at),
  status: JobStatus[num(o.status)],
  next: num(o.next),
  failedIdx: opt(o.failed_idx, num),
  total: big(o.total),
  released: big(o.released),
  feesPaid: big(o.fees_paid),
  refunded: big(o.refunded),
  milestones: (o.milestones as any[]).map(toMs),
});
const toSubm = (o: any): Submission => ({
  worker: o.worker,
  resultHash: hex(o.result_hash)!,
  deposit: big(o.deposit),
  status: TaskSubStatus[num(o.status)],
  at: big(o.at),
  rejectedAt: big(o.rejected_at),
});
export const toTask = (o: any): Task => ({
  id: big(o.id),
  owner: o.owner,
  token: o.token,
  reward: big(o.reward),
  specHash: hex(o.spec_hash)!,
  freeSubmissions: num(o.free_submissions),
  deposit: big(o.deposit),
  arbiter: o.arbiter,
  minPassed: num(o.min_passed),
  deadline: big(o.deadline),
  status: TaskStatus[num(o.status)],
  workers: o.workers as string[],
  subs: (o.subs as any[]).map(toSubm),
  winner: opt(o.winner, num),
  createdAt: big(o.created_at),
});
export const toPurchase = (o: any): Purchase => ({
  id: big(o.id),
  buyer: o.buyer,
  provider: o.provider,
  token: o.token,
  amount: big(o.amount),
  keyHash: hex(o.key_hash)!,
  ctHash: hex(o.ct_hash)!,
  expiry: big(o.expiry),
  status: PurchaseStatus[num(o.status)],
  key: opt(o.key, (b) => hex(b)!),
  createdAt: big(o.created_at),
  settledAt: big(o.settled_at),
});

// ------------------------------------------------------------------ market
export const MarketSubStatus = ["Active", "Cancelled"] as const;
export const ChannelStatus = ["Open", "Closing", "Closed"] as const;
export interface Plan {
  id: bigint;
  provider: string;
  token: string;
  name: string;
  callsPerPeriod: number;
  pricePerPeriod: bigint;
  periodSecs: bigint;
  resale: boolean;
  wholesalePerCall: bigint;
  royaltyBps: number;
  createdAt: bigint;
  subscribers: number;
  wholesaleCallsSold: number;
  royaltiesPaid: bigint;
}
export interface Sub {
  id: bigint;
  plan: bigint;
  subscriber: string;
  provider: string;
  token: string;
  periods: number;
  start: bigint;
  pricePerPeriod: bigint;
  periodSecs: bigint;
  status: (typeof MarketSubStatus)[number];
  /** period index -> receipt hash (hex) */
  claimed: Record<number, string>;
  paid: bigint;
  refunded: bigint;
  createdAt: bigint;
}
export interface Channel {
  id: bigint;
  payer: string;
  payee: string;
  token: string;
  deposit: bigint;
  commitKey: string;
  plan: bigint | null;
  pricePerCall: bigint;
  refundWait: bigint;
  settled: bigint;
  calls: number;
  status: (typeof ChannelStatus)[number];
  closingAt: bigint;
  resale: boolean;
  provider: string | null;
  royaltyBps: number;
  royaltiesPaid: bigint;
  refunded: bigint;
  createdAt: bigint;
}
export const toPlan = (o: any): Plan => ({
  id: big(o.id),
  provider: o.provider,
  token: o.token,
  name: String(o.name),
  callsPerPeriod: num(o.calls_per_period),
  pricePerPeriod: big(o.price_per_period),
  periodSecs: big(o.period_secs),
  resale: Boolean(o.resale),
  wholesalePerCall: big(o.wholesale_per_call),
  royaltyBps: num(o.royalty_bps),
  createdAt: big(o.created_at),
  subscribers: num(o.subscribers),
  wholesaleCallsSold: num(o.wholesale_calls_sold),
  royaltiesPaid: big(o.royalties_paid),
});
export const toSub = (o: any): Sub => {
  const claimed: Record<number, string> = {};
  for (const [k, v] of Object.entries(o.claimed ?? {})) claimed[Number(k)] = hex(v as Buffer)!;
  return {
    id: big(o.id),
    plan: big(o.plan),
    subscriber: o.subscriber,
    provider: o.provider,
    token: o.token,
    periods: num(o.periods),
    start: big(o.start),
    pricePerPeriod: big(o.price_per_period),
    periodSecs: big(o.period_secs),
    status: MarketSubStatus[num(o.status)],
    claimed,
    paid: big(o.paid),
    refunded: big(o.refunded),
    createdAt: big(o.created_at),
  };
};
export const toChannel = (o: any): Channel => ({
  id: big(o.id),
  payer: o.payer,
  payee: o.payee,
  token: o.token,
  deposit: big(o.deposit),
  commitKey: hex(o.commit_key)!,
  plan: opt(o.plan, big),
  pricePerCall: big(o.price_per_call),
  refundWait: big(o.refund_wait),
  settled: big(o.settled),
  calls: num(o.calls),
  status: ChannelStatus[num(o.status)],
  closingAt: big(o.closing_at),
  resale: Boolean(o.resale),
  provider: opt(o.provider, String),
  royaltyBps: num(o.royalty_bps),
  royaltiesPaid: big(o.royalties_paid),
  refunded: big(o.refunded),
  createdAt: big(o.created_at),
});

// ------------------------------------------------------------------ budget
export const SPEND_KINDS = ["job", "swap", "channel", "sub", "task", "buy"] as const;
export type SpendKind = (typeof SPEND_KINDS)[number];
export interface Caps {
  perDay: bigint;
  perProviderDay: bigint;
  perKind: Partial<Record<SpendKind, bigint>>;
}
export interface ChannelRef {
  market: string;
  id: bigint;
}
export interface Recipient {
  owner: string;
  id: string;
  plan: bigint | null;
}
export interface SpendingRules {
  perHire: bigint;
  perDay: bigint;
  ends: bigint;
  askAbove: bigint;
  allowed: Recipient[];
}
export interface HireRequest {
  id: bigint;
  recipient: Recipient;
  amount: bigint;
  kind: "channel" | "job";
  reason: string;
  expires: bigint;
  approved: boolean;
  digest: string;
}
export const toRules = (o: any): SpendingRules => ({
  perHire: big(o.per_hire), perDay: big(o.per_day), ends: big(o.ends), askAbove: big(o.ask_above),
  allowed: o.allowed.map((a: Recipient) => ({ ...a, plan: a.plan ?? null })),
});
export interface BudgetStatus {
  /** Absent on the original contracts. */
  rules?: SpendingRules;
  paused?: boolean;
  owner: string;
  agent: string;
  token: string;
  balance: bigint;
  revoked: boolean;
  day: bigint;
  spentToday: bigint;
  caps: Caps;
  channels: ChannelRef[];
}
export const toCaps = (o: any): Caps => {
  const perKind: Caps["perKind"] = {};
  for (const [k, v] of Object.entries(o.per_kind ?? {})) perKind[k as SpendKind] = big(v);
  return { perDay: big(o.per_day), perProviderDay: big(o.per_provider_day), perKind };
};
export const toBudgetStatus = (o: any): BudgetStatus => ({
  ...(o.rules?.length ? { rules: toRules(o.rules[0]) } : {}),
  ...(o.paused === undefined ? {} : { paused: Boolean(o.paused) }),
  owner: o.owner,
  agent: o.agent,
  token: o.token,
  balance: big(o.balance),
  revoked: Boolean(o.revoked),
  day: big(o.day),
  spentToday: big(o.spent_today),
  caps: toCaps(o.caps),
  channels: (o.channels as any[]).map((c) => ({ market: c.market, id: big(c.id) })),
});

/** Decode helper: ScVal -> native -> typed. */
export const dec =
  <T>(f: (o: any) => T) =>
  (v: xdr.ScVal): T =>
    f(native(v));
