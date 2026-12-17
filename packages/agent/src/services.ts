/**
 * What the team-run agents do when asked, with every rule checked on chain
 * first:
 *
 *   work()      a provider works on milestone `idx` of escrow job `job` only if
 *               the job names it as provider, is Open and `idx` is next; the
 *               input is the job's spec (content-addressed by spec_hash) and
 *               the milestone's check (schema / test file by check_hash). It
 *               delivers result_hash = sha256(result) on chain.
 *   attest()    a verifier listed on the milestone fetches the delivered
 *               content, checks it hashes to result_hash, runs its check and
 *               attests pass/fail with report_hash = sha256(report).
 *   paidCall()  a direct call paid per call with MPP Charge (see server.ts);
 *               refused before any payment if the request names a budget that
 *               is revoked on chain.
 *   wholesale() Relay's calls on Scout's plan: allowed while the reseller's
 *               on-chain allocation covers the calls Scout served and Relay has
 *               not settled yet.
 */
import { Keypair, StrKey } from "@stellar/stellar-sdk";
import { MilestoneKind, Role, fromUnits, type Job } from "@pumasi/sdk";
import { CATALOG, byId, type ProviderId, type VerifierId } from "./catalog.js";
import { canonicalJson, sha256 } from "./content.js";
import type { Ctx } from "./ctx.js";
import { code, research } from "./providers.js";
import { rubric, schemaCheck, testsCheck } from "./verify.js";
import { fetchPage } from "./page.js";

export class Refused extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status = 409,
  ) {
    super(message);
    this.name = "Refused";
  }
}

export interface ResearchSpec {
  kind: "research";
  url: string;
  instructions: string;
  milestones: { title: string }[];
}
export interface CodeSpec {
  kind: "code";
  name: string;
  spec: string;
  testFile: string;
  milestones: { title: string }[];
}
export type JobSpec = ResearchSpec | CodeSpec;

export interface WorkResult {
  job: string;
  idx: number;
  provider: string;
  resultHash: string;
  result: unknown;
  deliverTx: { hash: string; ledger: number; latencyMs: number };
  usage?: unknown;
  ms: number;
}

export interface AttestResult {
  job: string;
  idx: number;
  verifier: string;
  pass: boolean;
  reportHash: string;
  report: any;
  attestTx: { hash: string; ledger: number; latencyMs: number };
}

const KIND_NAME = ["TestHash", "Schema", "Quorum", "BuyerReview"];

export class Services {
  /** served-but-unsettled bookkeeping for wholesale calls, per reseller:plan */
  private wholesaleBook = new Map<string, { served: number; settled: number; lastAlloc: number }>();

  constructor(readonly c: Ctx) {}

  providerAddress(id: ProviderId) {
    return this.c.address(id);
  }

  async loadJob(id: bigint | number | string): Promise<Job> {
    try {
      return await this.c.p.escrow.job(BigInt(id));
    } catch (e) {
      throw new Refused("no_job", `escrow job #${id} not found on chain`, 404);
    }
  }

  // ------------------------------------------------------------ providers
  async work(provider: ProviderId, jobId: bigint | number | string, idx: number): Promise<WorkResult> {
    const t0 = performance.now();
    const me = this.c.address(provider);
    const job = await this.loadJob(jobId);
    if (job.provider !== me) throw new Refused("not_provider", `job #${jobId} names ${this.c.nameOf(job.provider) ?? job.provider} as provider, not ${byId(provider).name}`, 403);
    if (job.status !== "Open") throw new Refused("job_not_open", `job #${jobId} is ${job.status}`);
    if (idx !== job.next) throw new Refused("out_of_order", `milestone ${idx} is not next (next is ${job.next})`);
    if (Date.now() / 1000 > Number(job.deadline)) throw new Refused("past_deadline", `job #${jobId} is past its deadline`);
    const m = job.milestones[idx];
    const spec = this.c.content.getJson<JobSpec>(job.specHash);
    let result: unknown;
    let resultText: string;
    let usage: unknown;
    if (provider === "coda") {
      if (spec.kind !== "code") throw new Refused("wrong_spec", "Coda only takes code jobs");
      const testFile = this.c.content.getText(m.checkHash);
      const out = await code({ spec: spec.spec, testFile });
      resultText = stripFence(out.code);
      result = { code: resultText, notes: out.notes };
      usage = { ...out.usage, model: out.model, ms: out.ms };
    } else {
      if (spec.kind !== "research") throw new Refused("wrong_spec", `${byId(provider).name} only takes research jobs`);
      // BuyerReview milestones have no check: the facts schema is the default deliverable
      const schema = m.kind === MilestoneKind.BuyerReview ? this.c.content.getJson(this.factsSchemaHash()) : this.c.content.getJson(m.checkHash);
      const out = await research(provider, { url: spec.url, instructions: spec.instructions }, schema);
      result = out.result;
      resultText = canonicalJson(out.result);
      usage = { ...out.usage, model: out.model, ms: out.ms, readChars: out.readChars, page: out.page };
    }
    const resultHash = this.c.content.put(resultText);
    const kp = this.c.key(provider);
    const tx = await this.c.p.escrow.deliver(kp, BigInt(jobId), idx, resultHash, { label: `escrow.deliver #${jobId}/${idx}` });
    this.c.record({ label: `${byId(provider).name} delivers job #${jobId} milestone ${idx + 1} (result ${resultHash.slice(0, 10)}…)`, hash: tx.hash, ledger: tx.ledger, latencyMs: tx.latencyMs, by: byId(provider).name });
    return { job: String(jobId), idx, provider: byId(provider).name, resultHash, result, deliverTx: { hash: tx.hash, ledger: tx.ledger, latencyMs: tx.latencyMs }, usage, ms: Math.round(performance.now() - t0) };
  }

  factsSchemaHash(): string {
    return this.c.content.put(schemaText("research-facts"));
  }

  // ------------------------------------------------------------ verifiers
  /** Run verifier `v`'s check on job/idx and attest on chain. */
  async attest(v: VerifierId, jobId: bigint | number | string, idx: number): Promise<AttestResult> {
    const me = this.c.address(v);
    const job = await this.loadJob(jobId);
    const m = job.milestones[idx];
    if (!m) throw new Refused("bad_index", `job #${jobId} has no milestone ${idx}`);
    if (m.kind === MilestoneKind.BuyerReview) throw new Refused("buyer_review", "a BuyerReview milestone is decided by the buyer, not a verifier");
    if (!m.verifiers.includes(me)) throw new Refused("not_verifier", `${byId(v).name} is not a verifier of job #${jobId} milestone ${idx + 1}`, 403);
    if (m.status !== "Delivered") throw new Refused("not_delivered", `milestone ${idx + 1} is ${m.status}`);
    if (m.attestations.some((a) => a.verifier === me)) throw new Refused("already_attested", `${byId(v).name} already attested`);
    const resultBytes = this.c.content.get(m.resultHash!);
    if (sha256(resultBytes) !== m.resultHash) throw new Refused("hash_mismatch", "delivered content does not hash to result_hash");
    const spec = this.c.content.getJson<JobSpec>(job.specHash);
    const check = this.c.content.getText(m.checkHash);
    const kind = KIND_NAME[m.kind];
    let pass = false;
    const report: any = {
      pumasiReport: 1,
      verifier: { name: byId(v).name, address: me, model: byId(v).model },
      escrow: this.c.p.escrow.id,
      job: String(jobId),
      milestone: idx,
      milestoneKind: kind,
      specHash: job.specHash,
      checkHash: m.checkHash,
      resultHash: m.resultHash,
    };
    if (m.kind === MilestoneKind.TestHash) {
      if (v !== "verTests") throw new Refused("wrong_verifier", "TestHash milestones are run by the test runner");
      const t = await testsCheck(resultBytes.toString("utf8"), check);
      report.check = t;
      pass = t.pass;
    } else {
      if (spec.kind !== "research") throw new Refused("wrong_spec", "schema checks need a research spec");
      const schema = JSON.parse(check);
      let result: unknown;
      try {
        result = JSON.parse(resultBytes.toString("utf8"));
      } catch {
        result = null;
      }
      const s = await schemaCheck(schema, result, spec.url);
      // keep the exact page text the check ran on, content-addressed (sha256 = page.textSha256)
      if (s.pageText !== undefined) this.c.content.put(s.pageText);
      delete s.pageText;
      report.url = spec.url;
      report.check = s;
      pass = s.pass;
      if (m.kind === MilestoneKind.Quorum) {
        if (s.pass) {
          const page = await fetchPage(spec.url);
          const r = await rubric(spec.instructions || "Key facts from this page.", page.title, page.text, result);
          report.rubric = r;
          pass = r.pass;
        } else report.rubric = { ran: false, reason: "the deterministic check failed; the rubric is never the only check" };
      }
    }
    report.pass = pass;
    report.at = new Date().toISOString();
    const reportHash = this.c.content.putJson(report);
    const kp = this.c.key(v);
    const tx = await this.c.p.escrow.attest(kp, BigInt(jobId), idx, pass, reportHash, { label: `escrow.attest #${jobId}/${idx}` });
    this.c.record({ label: `${byId(v).name} attests job #${jobId} milestone ${idx + 1}: ${pass ? "PASS" : "FAIL"} (report ${reportHash.slice(0, 10)}…)`, hash: tx.hash, ledger: tx.ledger, latencyMs: tx.latencyMs, by: byId(v).name });
    return { job: String(jobId), idx, verifier: byId(v).name, pass, reportHash, report, attestTx: { hash: tx.hash, ledger: tx.ledger, latencyMs: tx.latencyMs } };
  }

  /** Which catalog verifier holds this address. */
  verifierFor(address: string): VerifierId | null {
    for (const c of CATALOG) if (c.role === Role.Verifier && this.c.d.agents?.[c.id]?.address === address) return c.id as VerifierId;
    return null;
  }

  // ------------------------------------------------------------ paid calls
  /** Before serving a paid call that names a budget: refuse if it is revoked on chain. */
  async checkBudget(budget: string | undefined) {
    if (!budget) return null;
    if (!StrKey.isValidContract(budget)) throw new Refused("bad_budget", "x-pumasi-budget is not a contract address", 400);
    let revoked: boolean;
    try {
      revoked = await new (await import("@pumasi/sdk")).BudgetClient(this.c.p.chain, budget).isRevoked();
    } catch {
      throw new Refused("not_a_budget", `${budget} is not a Pumasi budget`, 400);
    }
    if (revoked) throw new Refused("budget_revoked", `budget ${budget.slice(0, 8)}… is revoked on chain; its agent may not buy`, 403);
    return { budget, revoked };
  }

  /** The work of one direct research call (Scout / Hazy) or code call (Coda), after payment. */
  async directWork(provider: ProviderId, input: { url?: string; instructions?: string; spec?: string; testFile?: string }) {
    if (provider === "coda") {
      if (!input.spec || !input.testFile) throw new Refused("bad_input", "Coda needs spec and testFile", 400);
      const out = await code({ spec: input.spec, testFile: input.testFile });
      const text = stripFence(out.code);
      return { result: { code: text, notes: out.notes }, resultHash: this.c.content.put(text), usage: out.usage, ms: out.ms };
    }
    if (!input.url) throw new Refused("bad_input", "url is required", 400);
    const schema = JSON.parse(schemaText("research-facts"));
    const out = await research(provider, { url: input.url, instructions: input.instructions }, schema);
    return { result: out.result, resultHash: this.c.content.putJson(out.result), usage: out.usage, ms: out.ms, page: out.page };
  }

  /**
   * Relay's wholesale call on Scout's plan. The caller proves it is the
   * reseller with an ed25519 signature over sha256(body) || timestamp.
   */
  async wholesale(provider: ProviderId, o: { reseller: string; plan: bigint; ts: number; sig: string; body: Buffer }) {
    if (Math.abs(Date.now() - o.ts) > 120_000) throw new Refused("stale", "request timestamp is too old", 401);
    const msg = Buffer.concat([Buffer.from(sha256(o.body), "hex"), Buffer.from(String(o.ts))]);
    let ok = false;
    try {
      ok = Keypair.fromPublicKey(o.reseller).verify(msg, Buffer.from(o.sig, "hex"));
    } catch {
      ok = false;
    }
    if (!ok) throw new Refused("bad_signature", "the reseller signature does not verify", 401);
    const plan = await this.c.p.market.plan(o.plan);
    if (plan.provider !== this.c.address(provider)) throw new Refused("not_my_plan", `plan #${o.plan} is not ${byId(provider).name}'s`, 403);
    if (!(await this.c.p.registry.is(o.reseller, Role.Reseller))) throw new Refused("not_reseller", "the caller is not a registered Reseller", 403);
    const alloc = await this.c.p.market.allocation(o.reseller, o.plan);
    const k = `${o.reseller}:${o.plan}`;
    const b = this.wholesaleBook.get(k) ?? { served: 0, settled: 0, lastAlloc: alloc };
    if (alloc < b.lastAlloc) b.settled += b.lastAlloc - alloc;
    b.lastAlloc = alloc;
    const unsettled = b.served - b.settled;
    if (unsettled >= alloc) throw new Refused("allocation_exhausted", `allocation(${o.reseller.slice(0, 6)}…, plan #${o.plan}) = ${alloc} on chain and ${unsettled} served calls are not settled yet`, 402);
    b.served += 1;
    this.wholesaleBook.set(k, b);
    const input = JSON.parse(o.body.toString("utf8"));
    try {
      const out = await this.directWork(provider, input);
      return { ...out, allocation: { onChain: alloc, served: b.served, settled: b.settled, unsettled: b.served - b.settled } };
    } catch (e) {
      b.served -= 1;
      throw e;
    }
  }
}

export function stripFence(s: string): string {
  const m = /^\s*```[a-z]*\n([\s\S]*?)\n```\s*$/.exec(s);
  return m ? m[1] + "\n" : s;
}

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { PKG_ROOT } from "./config.js";

/** The exact bytes of a published schema (its sha256 is the check_hash). */
export function schemaText(name: "research-facts" | "research-outline"): string {
  return readFileSync(resolve(PKG_ROOT, `schemas/${name}.schema.json`), "utf8");
}

/** The exact bytes of a committed spec / test file under specs/coda. */
export function codaFile(name: string): string {
  if (!/^[a-z0-9-]+\.(md|test\.mjs)$/.test(name)) throw new Error(`bad spec file name ${name}`);
  return readFileSync(resolve(PKG_ROOT, `specs/coda/${name}`), "utf8");
}

export const usdc = (u: bigint) => `${fromUnits(u)} USDC`;
