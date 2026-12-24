/**
 * The buyer's tools: what Ava (Claude Haiku, in the chat) and any MCP client
 * can do on Jari. One implementation for both. Every money step goes
 * through the owner's budget contract, so the chain refuses anything over its
 * caps; the server-side caps here refuse first, whatever the model asks for.
 */
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { scValToNative, type Keypair } from "@stellar/stellar-sdk";
import {
  MilestoneKind,
  Role,
  SPEND_KINDS,
  TESTNET,
  commitKeyFromSeed,
  commitPublicKeyHex,
  explorer,
  fromUnits,
  signCommitment,
  spendCalls,
  strictSendQuote,
  sv,
  toUnits,
  JariError,
  type MilestoneIn,
} from "@jari/sdk";
import { PairGraph, plan } from "@jari/solver-sdk";
import { CATALOG, PROVIDERS, SETUP_REQUIRED, X402, byId, type ProviderId, type VerifierId } from "./catalog.js";
import { CONFIG, PKG_ROOT, anthropicReady, hasKey } from "./config.js";
import { sha256 } from "./content.js";
import type { Ctx } from "./ctx.js";
import { Refused, codaFile, schemaText, type AttestResult, type JobSpec, type WorkResult } from "./services.js";

/** What the tools need from the agent server (in process, or over HTTP for MCP). */
export interface Remote {
  work(provider: ProviderId, job: string, idx: number): Promise<WorkResult>;
  attest(verifier: VerifierId, job: string, idx: number): Promise<AttestResult>;
  relayCall(c: { channel: string; cumulative: string; calls: number; sig: string }, input: { url: string; instructions?: string }): Promise<any>;
  putContent(text: string): Promise<string>;
  /** Base URL of the agent server (for MPP paid calls). */
  baseUrl(): string;
  /** A fetch that pays MPP Charge 402s from the buyer's key. */
  payingFetch(secret: string, onProgress?: (e: any) => void): { fetch: (url: string, init?: RequestInit) => Promise<Response> };
}

export const TOOL_DEFS = [
  { name: "list_providers", description: "List provider agents from the on-chain registry with price per call, reputation (milestones passed/failed), who runs them, and live status. Providers without a key show Setup required.", input_schema: { type: "object", properties: {}, additionalProperties: false } },
  {
    name: "quote_provider",
    description: "Price a job before paying: milestone amounts, verifier fees, total, and how much of today's budget caps (per day, per provider, per kind) it would use.",
    input_schema: {
      type: "object",
      properties: {
        provider: { type: "string", enum: ["scout", "hazy", "coda"] },
        verification: { type: "string", enum: ["schema", "quorum", "tests"] },
        milestones: { type: "integer", minimum: 1, maximum: 2 },
        amount_usdc: { type: "number", description: "per milestone, default 0.25" },
      },
      required: ["provider", "verification"],
      additionalProperties: false,
    },
  },
  {
    name: "open_job",
    description:
      "Hire a provider through the owner's budget: the escrow holds every milestone amount plus verifier fees; nothing is paid to the provider until a verifier passes its milestone. research jobs (scout, hazy) need url; code jobs (coda) use task parse-duration with verification tests. milestones=2 on research = 1: page outline, 2: facts with exact quotes.",
    input_schema: {
      type: "object",
      properties: {
        provider: { type: "string", enum: ["scout", "hazy", "coda"] },
        verification: { type: "string", enum: ["schema", "quorum", "tests"] },
        url: { type: "string" },
        instructions: { type: "string" },
        task: { type: "string", enum: ["parse-duration"] },
        milestones: { type: "integer", minimum: 1, maximum: 2 },
        amount_usdc: { type: "number", description: "per milestone, default 0.25" },
      },
      required: ["provider", "verification"],
      additionalProperties: false,
    },
  },
  {
    name: "deliver_and_verify",
    description: "Ask the job's provider to work on the next milestone (it delivers the result hash on chain), then have the milestone's verifiers check it and attest on chain. A pass releases the milestone to the provider; a fail freezes the job and refunds this and every later milestone to the budget, in the same tx.",
    input_schema: { type: "object", properties: { job: { type: "string" }, milestone: { type: "integer", minimum: 1, maximum: 3 } }, required: ["job", "milestone"], additionalProperties: false },
  },
  { name: "job_status", description: "Read an escrow job from chain: milestones, verdicts, released / refunded amounts.", input_schema: { type: "object", properties: { job: { type: "string" } }, required: ["job"], additionalProperties: false } },
  {
    name: "post_swap_intent",
    description: "Swap USDC to XLM through the budget as an intent: a floor is signed (its record's sha256 goes on chain), registered solvers bid, the winner settles through Soroswap; the solver is paid only from surplus over max(router quote, floor).",
    input_schema: { type: "object", properties: { amount_usdc: { type: "number" }, floor: { type: "string", enum: ["horizon", "pool"], description: "horizon (default): the best price of Stellar's classic exchange. If no route a contract can walk reaches it, nothing is posted and you are told both prices. pool: what one ordinary Soroswap pool pays right now; use it only when the owner agreed to a price under Horizon's." } }, required: ["amount_usdc"], additionalProperties: false },
  },
  { name: "list_bids", description: "Bids on a swap intent.", input_schema: { type: "object", properties: { intent: { type: "string" } }, required: ["intent"], additionalProperties: false } },
  {
    name: "settle_status",
    description: "Read a swap intent and its receipt (quote, floor, reference, delivered, user and solver shares). wait_seconds (max 120) waits for the winner to settle.",
    input_schema: { type: "object", properties: { intent: { type: "string" }, wait_seconds: { type: "integer", minimum: 0, maximum: 120 } }, required: ["intent"], additionalProperties: false },
  },
  { name: "budget_status", description: "The owner's budget for this agent, from chain: balance, caps, spent today per kind and provider, open channels, revoked or not; and this server's daily cap.", input_schema: { type: "object", properties: {}, additionalProperties: false } },
  { name: "list_plans", description: "Subscription plans on chain: price per period, calls, resale allowed, wholesale price, royalty.", input_schema: { type: "object", properties: {}, additionalProperties: false } },
  { name: "subscribe", description: "Prepay periods of a plan through the budget.", input_schema: { type: "object", properties: { plan: { type: "string" }, periods: { type: "integer", minimum: 1, maximum: 4 } }, required: ["plan", "periods"], additionalProperties: false } },
  {
    name: "open_channel",
    description: "Open a metered channel to the reseller Relay for a resale plan (Scout's), through the budget. Calls are then paid with signed off-chain commitments.",
    input_schema: { type: "object", properties: { plan: { type: "string" }, deposit_usdc: { type: "number" } }, required: ["plan", "deposit_usdc"], additionalProperties: false },
  },
  {
    name: "call_via_channel",
    description: "One metered research call through Relay over an open channel: signs the next cumulative commitment; Relay calls Scout with its wholesale allocation.",
    input_schema: { type: "object", properties: { channel: { type: "string" }, url: { type: "string" }, instructions: { type: "string" } }, required: ["channel", "url"], additionalProperties: false },
  },
  {
    name: "call_provider",
    description: "One direct research call paid per call with MPP Charge (a signed USDC transfer from the agent's own wallet after a 402). The gateway refuses before payment if the owner's budget is revoked.",
    input_schema: { type: "object", properties: { provider: { type: "string", enum: ["scout", "hazy"] }, url: { type: "string" }, instructions: { type: "string" } }, required: ["provider", "url"], additionalProperties: false },
  },
  { name: "revoke_budget", description: "Owner only: revoke the budget in one tx. Stops all spending, returns idle USDC to the owner and starts closing every channel.", input_schema: { type: "object", properties: {}, additionalProperties: false } },
] as const;

export type ToolName = (typeof TOOL_DEFS)[number]["name"];

const SPEND_FILE = resolve(PKG_ROOT, "data/spend.json");

/**
 * The server-side caps, checked before any transaction whatever the model
 * asks for: one call's amount against its cap, and today's total against the
 * daily cap of this server.
 */
export function serverCap(amount: bigint, cap: bigint, spentToday: bigint, daily: bigint, what: string) {
  if (amount <= 0n) throw new Refused("bad_amount", `${what}: amount must be > 0`, 400);
  if (amount > cap) throw new Refused("server_cap", `${what}: ${fromUnits(amount)} USDC is over this server's cap of ${fromUnits(cap)} USDC (refused before any tx)`, 403);
  if (spentToday + amount > daily)
    throw new Refused("server_daily_cap", `${what}: this public demo has spent ${fromUnits(spentToday)} of its ${fromUnits(daily)} USDC daily cap (refused before any tx)`, 429);
}
const KEYS_FILE = resolve(PKG_ROOT, "data/commit-keys.json");
const U = (usdc: number) => toUnits(usdc.toFixed(7).replace(/\.?0+$/, "") || "0");
const s = (v: bigint) => v.toString();
const tx = (t: { hash: string; ledger: number; latencyMs: number }) => ({ hash: t.hash, ledger: t.ledger, latencyMs: t.latencyMs, explorer: explorer.tx(t.hash) });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface ToolOptions {
  /** The buyer's key (Ava's, or the MCP user's). */
  buyer: () => Keypair;
  /** The owner's key, only where the caller holds the owner role. */
  owner?: () => Keypair;
  /** Told about every swap posted here (the server's own solver bids on it). */
  onSwap?: (intent: bigint) => void;
}

export class Tools {
  constructor(
    readonly c: Ctx,
    readonly remote: Remote,
    readonly o: ToolOptions,
  ) {}

  // ------------------------------------------------------------ caps
  private spendState(): { day: string; spent: string } {
    const day = new Date().toISOString().slice(0, 10);
    try {
      const st = JSON.parse(readFileSync(SPEND_FILE, "utf8"));
      if (st.day === day) return st;
    } catch {
      /* first spend today */
    }
    return { day, spent: "0" };
  }
  private guard(amount: bigint, cap: bigint, what: string) {
    serverCap(amount, cap, BigInt(this.spendState().spent), CONFIG.caps.daily, what);
  }
  private spent(amount: bigint) {
    const st = this.spendState();
    mkdirSync(resolve(PKG_ROOT, "data"), { recursive: true });
    writeFileSync(SPEND_FILE, JSON.stringify({ day: st.day, spent: (BigInt(st.spent) + amount).toString() }));
  }

  async run(name: string, input: Record<string, any>, role: "agent" | "owner" = "agent"): Promise<unknown> {
    // a tool that sends a tx needs the buyer's key before any other work
    if (name !== "revoke_budget" && !MCP_SAFE_READS.includes(name as ToolName)) this.o.buyer();
    switch (name as ToolName) {
      case "list_providers":
        return this.listProviders();
      case "quote_provider":
        return this.quoteProvider(input as any);
      case "open_job":
        return this.openJob(input as any);
      case "deliver_and_verify":
        return this.deliverAndVerify(String(input.job), Number(input.milestone));
      case "job_status":
        return this.jobStatus(String(input.job));
      case "post_swap_intent":
        return this.postSwap(Number(input.amount_usdc), { floor: input.floor === "pool" ? "pool" : "horizon" });
      case "list_bids":
        return this.listBids(String(input.intent));
      case "settle_status":
        return this.settleStatus(String(input.intent), Number(input.wait_seconds ?? 0));
      case "budget_status":
        return this.budgetStatus();
      case "list_plans":
        return this.listPlans();
      case "subscribe":
        return this.subscribe(String(input.plan), Number(input.periods));
      case "open_channel":
        return this.openChannel(String(input.plan), Number(input.deposit_usdc));
      case "call_via_channel":
        return this.callViaChannel(String(input.channel), { url: String(input.url), instructions: input.instructions });
      case "call_provider":
        return this.callProvider(input.provider as ProviderId, { url: String(input.url), instructions: input.instructions });
      case "revoke_budget":
        if (role !== "owner" || !this.o.owner) throw new Refused("owner_only", "revoke_budget is the owner's: switch the demo to the owner role (the agent cannot revoke its own budget)", 403);
        return this.revoke();
      default:
        throw new Refused("unknown_tool", `unknown tool ${name}`, 400);
    }
  }

  // ------------------------------------------------------------ reads
  async listProviders() {
    const r = this.c.p.registry;
    const addrs = await r.list(Role.Provider);
    const mine = (a: string) => CATALOG.some((x) => this.c.d.agents?.[x.id]?.address === a);
    // this server's own providers first: they are the ones it can hire
    const read = await Promise.all([...addrs.filter(mine), ...addrs.filter((a) => !mine(a))].map(async (a) => ({ a, info: await r.get(a, Role.Provider), rep: await r.rep(a) })));
    const rows = [];
    for (const { a, info, rep } of read) {
      const cat = CATALOG.find((x) => this.c.d.agents?.[x.id]?.address === a);
      const live = cat ? hasKey(cat.id) && anthropicReady() : false;
      rows.push({
        id: cat?.id ?? null,
        name: info?.name,
        address: a,
        endpoint: info?.endpoint,
        model: info?.model,
        pricePerCall: info ? `${fromUnits(info.price)} USDC` : null,
        runByTeam: info?.runByTeam ?? false,
        service: cat?.service ?? null,
        disclosure: cat?.disclosure ?? null,
        status: cat ? (live ? "live" : `Setup required (${hasKey(cat.id) ? "ANTHROPIC_API_KEY" : "provider key"})`) : "run by someone else: this server cannot hire it",
        reputation: { passed: rep.passed, failed: rep.failed, royaltiesEarned: `${fromUnits(rep.royalties)} USDC` },
      });
    }
    return {
      providers: rows,
      setupRequired: SETUP_REQUIRED.map((x) => ({ name: x.name, model: x.model, status: `Setup required: ${x.env}`, env: x.env })),
      x402: { status: `Setup required: ${X402.env}`, note: "MPP Charge is the live per-call rail" },
    };
  }

  private milestonePlan(o: { provider: ProviderId; verification: "schema" | "quorum" | "tests"; milestones?: number; amount_usdc?: number }) {
    const amount = U(o.amount_usdc ?? 0.25);
    const n = Math.max(1, Math.min(2, o.milestones ?? 1));
    const fee = (v: VerifierId) => BigInt(this.c.d.agents?.[v]?.price ?? byId(v).price);
    if (o.provider === "coda") {
      if (o.verification !== "tests") throw new Refused("bad_verification", "code jobs (coda) are verified by tests", 400);
      const testFile = codaFile("parse-duration.test.mjs");
      return [{ title: "parseDuration module passes the committed tests", amount, kind: MilestoneKind.TestHash, check: testFile, verifiers: ["verTests" as VerifierId], threshold: 1, fee: fee("verTests") }];
    }
    if (o.verification === "tests") throw new Refused("bad_verification", "research jobs are verified by schema or quorum", 400);
    const vs: VerifierId[] = o.verification === "quorum" ? ["ver1", "ver2", "ver3"] : ["verSchema"];
    const kind = o.verification === "quorum" ? MilestoneKind.Quorum : MilestoneKind.Schema;
    const facts = { title: "facts with exact quotes", amount, kind, check: schemaText("research-facts"), verifiers: vs, threshold: o.verification === "quorum" ? 2 : 1, fee: fee(vs[0]) };
    if (n === 1) return [facts];
    return [{ ...facts, title: "page outline", check: schemaText("research-outline") }, facts];
  }

  async quoteProvider(o: { provider: ProviderId; verification: "schema" | "quorum" | "tests"; milestones?: number; amount_usdc?: number }) {
    const plan = this.milestonePlan(o);
    const total = plan.reduce((t, m) => t + m.amount + m.fee * BigInt(m.verifiers.length), 0n);
    const provider = this.c.address(o.provider);
    const info = await this.c.p.registry.get(provider, Role.Provider);
    const st = await this.c.budget.status();
    const [byProv, onJob] = await Promise.all([this.c.budget.spentBy(provider), this.c.budget.spentOn("job")]);
    const left = {
      perDay: st.caps.perDay - st.spentToday,
      perProvider: st.caps.perProviderDay - byProv,
      job: (st.caps.perKind.job ?? 0n) - onJob,
    };
    const sample: MilestoneIn[] = plan.map((m) => ({ amount: m.amount, kind: m.kind, checkHash: "00".repeat(32), verifiers: m.verifiers.map((v) => this.c.address(v)), threshold: m.threshold, fee: m.fee }));
    const open = spendCalls.openJob(this.c.budgetId, this.c.p.escrow, { provider, token: TESTNET.usdc.sac, specHash: "00".repeat(32), milestones: sample, deadline: BigInt(Math.floor(Date.now() / 1000) + 3600) });
    // a job over the budget's limits is refused by the simulation too; `fits` already says so
    const network = await this.c.p.chain.cost(this.c.budget.spendOp(open), this.c.address("ava")).catch((e) => {
      if (e instanceof JariError && e.detail.kind === "budget") return null;
      throw e;
    });
    const fits = total <= left.perDay && total <= left.perProvider && total <= left.job && total <= CONFIG.caps.jobTotal && total <= st.balance && !st.revoked;
    return {
      provider: info?.name ?? o.provider,
      pricePerDirectCall: info ? `${fromUnits(info.price)} USDC` : null,
      milestones: plan.map((m, i) => ({ n: i + 1, title: m.title, amount: `${fromUnits(m.amount)} USDC`, verifiers: m.verifiers.map((v) => byId(v).name), threshold: m.threshold, feePerCheck: `${fromUnits(m.fee)} USDC` })),
      total: `${fromUnits(total)} USDC`,
      budgetLeftToday: { perDay: `${fromUnits(left.perDay)} USDC`, withThisProvider: `${fromUnits(left.perProvider)} USDC`, jobs: `${fromUnits(left.job)} USDC`, balance: `${fromUnits(st.balance)} USDC` },
      serverCapPerJob: `${fromUnits(CONFIG.caps.jobTotal)} USDC`,
      /** Storage and fees for opening the job, simulated now. Ava's own account pays it, not the budget. */
      networkCost: network === null ? null : `${(Number(network) / 1e7).toFixed(1)} XLM`,
      fits,
    };
  }

  // ------------------------------------------------------------ jobs
  async openJob(o: { provider: ProviderId; verification: "schema" | "quorum" | "tests"; url?: string; instructions?: string; task?: string; milestones?: number; amount_usdc?: number }, opts: { skipServerCap?: boolean } = {}) {
    if (!PROVIDERS.includes(o.provider)) throw new Refused("bad_provider", `unknown provider ${o.provider}`, 400);
    const plan = this.milestonePlan(o);
    let spec: JobSpec;
    if (o.provider === "coda") spec = { kind: "code", name: "parse-duration", spec: codaFile("parse-duration.md"), testFile: "parse-duration.test.mjs", milestones: plan.map((m) => ({ title: m.title })) };
    else {
      if (!o.url || !/^https?:\/\//.test(o.url)) throw new Refused("bad_input", "research jobs need an http(s) url", 400);
      spec = { kind: "research", url: o.url, instructions: o.instructions?.slice(0, 500) ?? "Key facts from this page.", milestones: plan.map((m) => ({ title: m.title })) };
    }
    const specHash = await this.remote.putContent(JSON.stringify(spec, null, 2) + "\n");
    const ms: MilestoneIn[] = [];
    for (const m of plan) {
      const checkHash = await this.remote.putContent(m.check);
      ms.push({ amount: m.amount, kind: m.kind, checkHash, verifiers: m.verifiers.map((v) => this.c.address(v)), threshold: m.threshold, fee: m.fee });
    }
    const total = ms.reduce((t, m) => t + m.amount + m.fee * BigInt(m.verifiers.length), 0n);
    if (!opts.skipServerCap) this.guard(total, CONFIG.caps.jobTotal, "open_job");
    const deadline = BigInt(Math.floor(Date.now() / 1000) + 3600);
    const call = spendCalls.openJob(this.c.budgetId, this.c.p.escrow, { provider: this.c.address(o.provider), token: TESTNET.usdc.sac, specHash, milestones: ms, deadline });
    const r = await this.c.budget.spend(this.o.buyer(), call, (x) => BigInt(x), { label: `budget.spend(job) -> escrow.open_job` });
    this.spent(total);
    const job = r.returnValue.toString();
    this.c.record({ label: `Ava opens job #${job} with ${byId(o.provider).name} through the budget (${fromUnits(total)} USDC in escrow)`, hash: r.hash, ledger: r.ledger, latencyMs: r.latencyMs, by: "Ava" });
    return {
      job,
      provider: byId(o.provider).name,
      total: `${fromUnits(total)} USDC`,
      specHash,
      milestones: plan.map((m, i) => ({ n: i + 1, title: m.title, kind: ["TestHash", "Schema", "Quorum", "BuyerReview"][m.kind], amount: `${fromUnits(m.amount)} USDC`, checkHash: ms[i].checkHash, verifiers: m.verifiers.map((v) => byId(v).name), threshold: m.threshold })),
      tx: tx(r),
    };
  }

  async deliverAndVerify(job: string, milestone: number) {
    const idx = milestone - 1;
    const j0 = await this.c.p.escrow.job(BigInt(job));
    const pid = PROVIDERS.find((p) => this.c.d.agents?.[p]?.address === j0.provider);
    if (!pid) throw new Refused("outside_provider", "this job's provider is not run by this server", 400);
    const work = await this.remote.work(pid, job, idx);
    const m = j0.milestones[idx];
    const attests: AttestResult[] = [];
    for (const v of m.verifiers) {
      const j = await this.c.p.escrow.job(BigInt(job));
      const st = j.milestones[idx].status;
      if (st !== "Delivered") break; // decided already (threshold reached or pass impossible)
      const vid = (["verSchema", "verTests", "ver1", "ver2", "ver3"] as VerifierId[]).find((x) => this.c.d.agents?.[x]?.address === v);
      if (!vid) throw new Refused("outside_verifier", `verifier ${v} is not run by this server`, 400);
      attests.push(await this.remote.attest(vid, job, idx));
    }
    const after = await this.c.p.escrow.job(BigInt(job));
    const am = after.milestones[idx];
    return {
      job,
      milestone,
      provider: work.provider,
      resultHash: work.resultHash,
      resultPreview: preview(work.result),
      deliverTx: { ...work.deliverTx, explorer: explorer.tx(work.deliverTx.hash) },
      verdicts: attests.map((a) => ({
        verifier: a.verifier,
        pass: a.pass,
        reportHash: a.reportHash,
        why: summarize(a.report),
        tx: { ...a.attestTx, explorer: explorer.tx(a.attestTx.hash) },
      })),
      milestoneStatus: am.status,
      jobStatus: after.status,
      released: `${fromUnits(after.released)} USDC`,
      refunded: `${fromUnits(after.refunded)} USDC`,
      verifierFeesPaid: `${fromUnits(after.feesPaid)} USDC`,
    };
  }

  async jobStatus(job: string) {
    const j = await this.c.p.escrow.job(BigInt(job));
    return {
      job,
      buyer: this.c.nameOf(j.buyer) ?? j.buyer,
      provider: this.c.nameOf(j.provider) ?? j.provider,
      status: j.status,
      total: `${fromUnits(j.total)} USDC`,
      released: `${fromUnits(j.released)} USDC`,
      refunded: `${fromUnits(j.refunded)} USDC`,
      verifierFeesPaid: `${fromUnits(j.feesPaid)} USDC`,
      milestones: j.milestones.map((m, i) => ({
        n: i + 1,
        kind: ["TestHash", "Schema", "Quorum", "BuyerReview"][m.kind],
        amount: `${fromUnits(m.amount)} USDC`,
        status: m.status,
        resultHash: m.resultHash,
        passes: m.passes,
        fails: m.fails,
        threshold: m.threshold,
        attestations: m.attestations.map((a) => ({ verifier: this.c.nameOf(a.verifier) ?? a.verifier, pass: a.pass, reportHash: a.reportHash })),
      })),
    };
  }

  // ------------------------------------------------------------ swaps
  /** The live Soroswap pools, read again when older than three minutes. */
  graph?: PairGraph;
  private get pools() {
    return (this.graph ??= new PairGraph(this.c.p.chain.server, this.c.d.external.soroswapFactory, 180_000));
  }

  /**
   * The floor to sign. Horizon's price counts classic pools a contract cannot
   * walk, so a floor no route reaches would only lock the money until it
   * expires: that is refused here, with both prices, before any transaction.
   */
  private async swapFloor(amountIn: bigint, kind: "horizon" | "pool") {
    const d = this.c.d;
    const direct = [d.tokens.usdc, d.tokens.xlm];
    const horizon = await strictSendQuote({ code: TESTNET.usdc.code, issuer: TESTNET.usdc.issuer }, amountIn, "native");
    const pool = await this.c.p.chain.read<bigint>(d.external.soroswapRouter, "router_get_amounts_out", [sv.i128(amountIn), sv.addresses(direct)], (v) => BigInt((scValToNative(v) as bigint[])[1]));
    if (kind === "pool") {
      const raw = JSON.stringify({ source: "Soroswap router_get_amounts_out", router: d.external.soroswapRouter, path: direct, amountIn: s(amountIn), amountOut: s(pool), readAt: new Date().toISOString() });
      return { min: pool, raw, sha256: sha256(raw), path: ["one Soroswap pool"], url: null as string | null, horizon: horizon.destAmount };
    }
    await this.pools.load();
    const best = plan(this.pools, "graph", direct[0], direct[1], amountIn, direct).expectedOut;
    if (best < horizon.destAmount)
      throw new Refused(
        "floor_out_of_reach",
        `Nothing was posted. Horizon's classic exchange pays ${fromUnits(horizon.destAmount)} XLM for ${fromUnits(amountIn)} USDC, but the best route a contract can walk pays ${fromUnits(best)} XLM today, so no solver could meet that floor. With floor "pool" the signed minimum is ${fromUnits(pool)} XLM and solvers compete above it. Ask the owner before using it, unless they already agreed.`,
        409,
      );
    return { min: horizon.destAmount, raw: horizon.raw, sha256: horizon.sha256, path: horizon.path.length ? horizon.path : ["direct"], url: horizon.url as string | null, horizon: horizon.destAmount };
  }

  async postSwap(amountUsdc: number, opts: { solverBps?: number; bidLedgers?: number; fillLedgers?: number; floor?: "horizon" | "pool" } = {}) {
    const amountIn = U(amountUsdc);
    this.guard(amountIn, CONFIG.caps.swapIn, "post_swap_intent");
    const floor = opts.floor ?? "horizon";
    const q = await this.swapFloor(amountIn, floor);
    const sha = await this.remote.putContent(q.raw);
    if (sha !== q.sha256) throw new Error("stored quote does not re-hash");
    const d = this.c.d;
    const call = spendCalls.postSwap(this.c.budgetId, this.c.p.intents, {
      tokenIn: d.tokens.usdc,
      tokenOut: d.tokens.xlm,
      amountIn,
      signedMin: q.min,
      quoteHash: q.sha256,
      refPath: [d.tokens.usdc, d.tokens.xlm],
      solverBps: opts.solverBps ?? 3000,
      bidLedgers: opts.bidLedgers ?? 12,
      fillLedgers: opts.fillLedgers ?? 60,
    });
    const r = await this.c.budget.spend(this.o.buyer(), call, (x) => BigInt(x), { label: "budget.spend(swap) -> intents.post_swap" });
    this.spent(amountIn);
    const id = r.returnValue.toString();
    this.c.record({ label: `Ava posts swap intent #${id}: ${fromUnits(amountIn)} USDC -> XLM through the budget (floor ${fromUnits(q.min)} XLM)`, hash: r.hash, ledger: r.ledger, latencyMs: r.latencyMs, by: "Ava" });
    this.o.onSwap?.(BigInt(id));
    const i = await this.c.p.intents.intent(BigInt(id));
    return {
      intent: id,
      amountIn: `${fromUnits(amountIn)} USDC`,
      floor,
      signedMin: `${fromUnits(q.min)} XLM`,
      horizonPays: `${fromUnits(q.horizon)} XLM`,
      floorPath: q.path,
      quoteSha256: q.sha256,
      quoteUrl: q.url,
      solverShareOfSurplus: `${(opts.solverBps ?? 3000) / 100}%`,
      bidUntilLedger: i.bidUntil,
      fillUntilLedger: i.fillUntil,
      tx: tx(r),
    };
  }

  async listBids(intent: string) {
    const bids = await this.c.p.intents.bids(BigInt(intent));
    return { intent, bids: bids.map((b) => ({ solver: this.c.nameOf(b.solver) ?? b.solver, promisedOut: `${fromUnits(b.promisedOut)} XLM`, ledger: b.ledger })) };
  }

  async settleStatus(intent: string, waitSeconds = 0) {
    const until = Date.now() + Math.min(120, Math.max(0, waitSeconds)) * 1000;
    let i = await this.c.p.intents.intent(BigInt(intent));
    while (i.status === "Open" && Date.now() < until) {
      await sleep(4000);
      i = await this.c.p.intents.intent(BigInt(intent));
    }
    const rc = i.status === "Settled" ? await this.c.p.intents.receipt(BigInt(intent)) : null;
    const latest = (await this.c.p.chain.server.getLatestLedger()).sequence;
    return {
      intent,
      status: i.status,
      ledgerNow: latest,
      bidUntil: i.bidUntil,
      fillUntil: i.fillUntil,
      bids: i.bidCount,
      winner: i.winner ? this.c.nameOf(i.winner) ?? i.winner : null,
      // known when this server's own solver settled it; otherwise the receipt page finds it
      settleTx: this.c.txs.find((t) => t.label.endsWith(`settles swap intent #${intent}`))?.hash ?? null,
      bestPromise: `${fromUnits(i.bestOut)} XLM`,
      receipt: rc && {
        soroswapQuote: `${fromUnits(rc.quote)} XLM`,
        signedFloor: `${fromUnits(rc.signedMin)} XLM`,
        reference: `${fromUnits(rc.reference)} XLM`,
        delivered: `${fromUnits(rc.delivered)} XLM`,
        toBudget: `${fromUnits(rc.userOut)} XLM`,
        toSolver: `${fromUnits(rc.solverOut)} XLM`,
        ledger: rc.ledger,
      },
    };
  }

  // ------------------------------------------------------------ budget
  async budgetStatus() {
    const b = this.c.budget;
    const st = await b.status();
    const perKind: Record<string, string> = {};
    for (const k of SPEND_KINDS) if (st.caps.perKind[k] !== undefined) perKind[k] = `${fromUnits(await b.spentOn(k))} of ${fromUnits(st.caps.perKind[k]!)} USDC`;
    const perProvider: Record<string, string> = {};
    for (const p of PROVIDERS) {
      const v = await b.spentBy(this.c.address(p));
      if (v > 0n) perProvider[byId(p).name] = `${fromUnits(v)} of ${fromUnits(st.caps.perProviderDay)} USDC`;
    }
    const server = this.spendState();
    return {
      budget: this.c.budgetId,
      owner: this.c.nameOf(st.owner) ?? st.owner,
      agent: this.c.nameOf(st.agent) ?? st.agent,
      balance: `${fromUnits(st.balance)} USDC`,
      revoked: st.revoked,
      spentToday: `${fromUnits(st.spentToday)} of ${fromUnits(st.caps.perDay)} USDC`,
      perKindToday: perKind,
      perProviderToday: perProvider,
      channels: st.channels.map((c) => c.id.toString()),
      serverDailyCap: `${fromUnits(BigInt(server.spent))} of ${fromUnits(CONFIG.caps.daily)} USDC used today`,
      explorer: explorer.contract(this.c.budgetId),
    };
  }

  async revoke() {
    const owner = this.o.owner!();
    const before = await this.c.budget.status();
    const r = await this.c.budget.revoke(owner, { label: "budget.revoke" });
    this.c.record({ label: `Owner revokes Ava's budget in one tx: ${fromUnits(r.returnValue)} USDC back, ${before.channels.length} channel(s) start closing`, hash: r.hash, ledger: r.ledger, latencyMs: r.latencyMs, by: "Owner" });
    return { revoked: true, returned: `${fromUnits(r.returnValue)} USDC`, channelsClosing: before.channels.map((c) => c.id.toString()), tx: tx(r) };
  }

  // ------------------------------------------------------------ plans, channels
  async listPlans() {
    const { market } = this.c.p;
    // all of them with a few reads: one by one, a hundred plans took a minute
    const all = await market.plans(Array.from({ length: Number(await market.planCount()) }, (_, i) => i));
    const plans = all.map((p) => ({
      plan: String(p.id),
      name: p.name,
      provider: this.c.nameOf(p.provider) ?? p.provider,
      pricePerPeriod: `${fromUnits(p.pricePerPeriod)} USDC`,
      periodSecs: Number(p.periodSecs),
      callsPerPeriod: p.callsPerPeriod,
      resale: p.resale,
      wholesalePerCall: `${fromUnits(p.wholesalePerCall)} USDC`,
      royalty: `${p.royaltyBps / 100}%`,
      wholesaleCallsSold: p.wholesaleCallsSold,
      royaltiesPaid: `${fromUnits(p.royaltiesPaid)} USDC`,
    }));
    return { plans };
  }

  async subscribe(plan: string, periods: number) {
    const p = await this.c.p.market.plan(BigInt(plan));
    const cost = p.pricePerPeriod * BigInt(periods);
    this.guard(cost, CONFIG.caps.jobTotal, "subscribe");
    const call = spendCalls.subscribe(this.c.budgetId, this.c.p.market, { plan: BigInt(plan), periods, provider: p.provider, pricePerPeriod: p.pricePerPeriod });
    const r = await this.c.budget.spend(this.o.buyer(), call, (x) => BigInt(x), { label: "budget.spend(sub) -> market.subscribe" });
    this.spent(cost);
    this.c.record({ label: `Ava subscribes to plan #${plan} for ${periods} period(s) through the budget`, hash: r.hash, ledger: r.ledger, latencyMs: r.latencyMs, by: "Ava" });
    return { sub: r.returnValue.toString(), paid: `${fromUnits(cost)} USDC`, tx: tx(r) };
  }

  private keys(): Record<string, { seed: string; cumulative: string; calls: number }> {
    try {
      return JSON.parse(readFileSync(KEYS_FILE, "utf8"));
    } catch {
      return {};
    }
  }
  private saveKeys(k: Record<string, { seed: string; cumulative: string; calls: number }>) {
    mkdirSync(resolve(PKG_ROOT, "data"), { recursive: true });
    writeFileSync(KEYS_FILE, JSON.stringify(k, null, 2), { mode: 0o600 });
  }

  async openChannel(plan: string, depositUsdc: number, opts: { refundWait?: bigint; payee?: string } = {}) {
    const deposit = U(depositUsdc);
    this.guard(deposit, CONFIG.caps.channelDeposit, "open_channel");
    const relay = opts.payee ?? this.c.address("relay");
    const info = await this.c.p.registry.get(relay, Role.Reseller);
    const price = info?.price ?? byId("relay").price;
    const seed = randomBytes(32);
    const ck = commitKeyFromSeed(seed);
    const call = spendCalls.openChannel(this.c.budgetId, this.c.p.market, {
      payee: relay,
      token: TESTNET.usdc.sac,
      deposit,
      commitKey: commitPublicKeyHex(ck),
      plan: BigInt(plan),
      pricePerCall: price,
      refundWait: opts.refundWait ?? 120n,
    });
    const r = await this.c.budget.spend(this.o.buyer(), call, (x) => BigInt(x), { label: "budget.spend(channel) -> market.open_channel" });
    this.spent(deposit);
    const ch = r.returnValue.toString();
    const k = this.keys();
    k[`${this.c.p.market.id}:${ch}`] = { seed: seed.toString("hex"), cumulative: "0", calls: 0 };
    this.saveKeys(k);
    this.c.record({ label: `Ava opens channel #${ch} to Relay for plan #${plan} through the budget (deposit ${fromUnits(deposit)} USDC, ${fromUnits(price)} USDC per call)`, hash: r.hash, ledger: r.ledger, latencyMs: r.latencyMs, by: "Ava" });
    return { channel: ch, payee: "Relay", plan, deposit: `${fromUnits(deposit)} USDC`, pricePerCall: `${fromUnits(price)} USDC`, refundWaitSecs: Number(opts.refundWait ?? 120n), tx: tx(r) };
  }

  /** Sign the next commitment for `channel` (one more call at the channel's price). */
  async nextCommitment(channel: string) {
    const ch = await this.c.p.market.channel(BigInt(channel));
    const key = `${this.c.p.market.id}:${channel}`;
    const k = this.keys();
    const st = k[key];
    if (!st) throw new Refused("no_commit_key", `no commit key for channel #${channel} on this server`, 404);
    const calls = st.calls + 1;
    const cumulative = BigInt(st.cumulative) + ch.pricePerCall;
    const sig = signCommitment(commitKeyFromSeed(Buffer.from(st.seed, "hex")), this.c.p.market.id, BigInt(channel), cumulative, calls);
    return { channel, cumulative: cumulative.toString(), calls, sig: sig.toString("hex"), commit: () => this.saveKeys({ ...this.keys(), [key]: { ...st, cumulative: cumulative.toString(), calls } }) };
  }

  async callViaChannel(channel: string, input: { url: string; instructions?: string }) {
    const c = await this.nextCommitment(channel);
    const out = await this.remote.relayCall({ channel, cumulative: c.cumulative, calls: c.calls, sig: c.sig }, input);
    c.commit();
    return {
      channel,
      call: c.calls,
      cumulative: `${fromUnits(BigInt(c.cumulative))} USDC`,
      resultHash: out.resultHash,
      resultPreview: preview(out.result),
      scoutAllocation: out.allocation,
      settle: out.settle && { ...out.settle, royalty: `${fromUnits(BigInt(out.settle.royalty))} USDC`, explorer: explorer.tx(out.settle.hash) },
    };
  }

  // ------------------------------------------------------------ MPP
  async callProvider(provider: ProviderId, input: { url: string; instructions?: string }) {
    const info = await this.c.p.registry.get(this.c.address(provider), Role.Provider);
    if (!info) throw new Refused("not_registered", `${provider} is not registered`, 404);
    this.guard(info.price, CONFIG.caps.mppCall, "call_provider");
    const steps: any[] = [];
    const t0 = performance.now();
    const f = this.remote.payingFetch(this.o.buyer().secret(), (e) => steps.push({ type: e.type, ...(e.hash ? { hash: e.hash } : {}), ms: Math.round(performance.now() - t0) }));
    const res = await f.fetch(`${this.remote.baseUrl()}/providers/${provider}/call`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-jari-budget": this.c.budgetId },
      body: JSON.stringify(input),
    });
    const body: any = await res.json().catch(() => ({}));
    if (!res.ok) throw new Refused(body.code ?? `http_${res.status}`, body.error ?? `the gateway answered HTTP ${res.status}`, res.status);
    this.spent(info.price);
    const ref = body.payment?.reference;
    if (ref) this.c.record({ label: `Ava pays ${info.name} ${fromUnits(info.price)} USDC per call with MPP Charge (402 -> signed SAC transfer)`, hash: ref, ledger: body.payment?.ledger ?? 0, latencyMs: Math.round(performance.now() - t0), by: "Ava" });
    return { provider: info.name, paid: `${fromUnits(info.price)} USDC`, payment: body.payment, mppSteps: steps, resultHash: body.resultHash, resultPreview: preview(body.result), ms: Math.round(performance.now() - t0) };
  }
}

function preview(r: unknown): unknown {
  if (!r || typeof r !== "object") return r;
  const o = r as any;
  if (typeof o.code === "string") return { codeChars: o.code.length, firstLines: o.code.split("\n").slice(0, 6).join("\n"), notes: o.notes };
  return {
    title: o.title,
    summary: typeof o.summary === "string" ? o.summary.slice(0, 300) : undefined,
    topics: o.topics,
    facts: Array.isArray(o.facts) ? o.facts.slice(0, 4).map((f: any) => ({ fact: f.fact, quote: f.quote })) : undefined,
    factCount: Array.isArray(o.facts) ? o.facts.length : undefined,
  };
}

function summarize(report: any): string {
  const ch = report?.check;
  if (!ch) return "";
  if (ch.kind === "tests") return ch.pass ? `node --test passed (exit 0, ${ch.ms} ms)` : `node --test failed (exit ${ch.exitCode}${ch.timedOut ? ", timed out" : ""})`;
  const bad = (ch.checks ?? []).filter((c: any) => !c.pass).map((c: any) => `${c.name}: ${c.detail}`);
  let s = bad.length ? bad.join("; ") : (ch.checks ?? []).map((c: any) => c.detail).join("; ");
  if (report.rubric?.score !== undefined) s += `; rubric ${report.rubric.score}/10`;
  return s;
}

export const MCP_SAFE_READS: ToolName[] = ["list_providers", "quote_provider", "job_status", "list_bids", "settle_status", "budget_status", "list_plans"];
export { existsSync };
