/**
 * A Pumasi swap-intent solver: watch intents, plan a route on the live
 * Soroswap graph, bid `promised_out` with a safety margin, wait for the bid
 * window, settle with legs if it won, and report the on-chain receipt.
 */
import { scValToNative, type Keypair } from "@stellar/stellar-sdk";
import { PumasiError, sv, type Chain, type Intent, type IntentsClient, type Receipt } from "@pumasi/sdk";
import { PairGraph } from "./graph.js";
import { plan as planRoute, type Plan, type Strategy } from "./route.js";

export interface SolverEvent {
  at: string;
  solver: string;
  event: "start" | "seen" | "plan" | "bid" | "skip" | "wait" | "settle" | "lost" | "error";
  intent?: string;
  [k: string]: unknown;
}

export interface SolverOptions {
  chain: Chain;
  intents: IntentsClient;
  keypair: Keypair;
  name: string;
  strategy: Strategy;
  /** Soroswap factory (live pair graph) and router (reference quote). */
  factory: string;
  router: string;
  graph?: PairGraph;
  /** Bid this many bps under the planned output (default 100 = 1%). */
  marginBps?: number;
  pollMs?: number;
  /** Wait this long after seeing an intent before bidding (default 0). */
  bidDelayMs?: number;
  log?: (e: SolverEvent) => void;
}

export interface Quote {
  plan: Plan;
  /** router_get_amounts_out on the intent's ref_path, now. */
  routerQuote: bigint;
  /** max(routerQuote, signed_min): what settle will require. */
  reference: bigint;
  /** What this solver would promise. */
  promise: bigint;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const s = (v: bigint) => v.toString();

export class Solver {
  readonly graph: PairGraph;
  readonly marginBps: number;
  readonly pollMs: number;

  constructor(readonly o: SolverOptions) {
    this.graph = o.graph ?? new PairGraph(o.chain.server, o.factory);
    this.marginBps = o.marginBps ?? 100;
    this.pollMs = o.pollMs ?? 2000;
  }

  get address() {
    return this.o.keypair.publicKey();
  }

  log(event: SolverEvent["event"], f: Record<string, unknown> = {}) {
    const e: SolverEvent = { at: new Date().toISOString(), solver: this.o.name, event, ...f };
    (this.o.log ?? ((x) => console.log(JSON.stringify(x))))(e);
  }

  async routerQuote(amountIn: bigint, path: string[]): Promise<bigint> {
    const arr = await this.o.chain.read<bigint[]>(this.o.router, "router_get_amounts_out", [sv.i128(amountIn), sv.addresses(path)], (v) =>
      (scValToNative(v) as bigint[]).map(BigInt),
    );
    return arr[arr.length - 1];
  }

  /** Plan this intent on fresh reserves and work out the reference and the promise. */
  async quote(i: Intent): Promise<Quote> {
    await this.graph.load();
    const p0 = planRoute(this.graph, this.o.strategy, i.tokenIn, i.tokenOut, i.amountIn, i.refPath);
    // refresh the reserves of every pair the plan (and the reference path) touches, then re-plan
    await this.graph.refresh(p0.legs.flatMap((l) => l.pairs));
    const plan = planRoute(this.graph, this.o.strategy, i.tokenIn, i.tokenOut, i.amountIn, i.refPath);
    const routerQuote = await this.routerQuote(i.amountIn, i.refPath);
    const reference = routerQuote > i.signedMin ? routerQuote : i.signedMin;
    const promise = (plan.expectedOut * BigInt(10_000 - this.marginBps)) / 10_000n;
    return { plan, routerQuote, reference, promise };
  }

  planLog(q: Quote) {
    return {
      expectedOut: s(q.plan.expectedOut),
      routerQuote: s(q.routerQuote),
      reference: s(q.reference),
      promise: s(q.promise),
      reserveLedger: q.plan.ledger,
      legs: q.plan.legs.map((l) => ({ amountIn: s(l.amountIn), pairs: l.pairs, tokens: l.tokens, expectedOut: s(l.expectedOut) })),
    };
  }

  /**
   * Bid on an open intent. Returns null (and logs why) when the plan cannot
   * reach the reference or beat the current best bid. `force` bids exactly
   * that amount regardless of the plan (used only for labelled refusals).
   */
  async bid(i: Intent, force?: bigint, onCost?: (stroops: bigint) => void) {
    const q = await this.quote(i);
    this.log("plan", { intent: s(i.id), strategy: this.o.strategy, ...this.planLog(q) });
    const latest = await this.o.chain.server.getLatestLedger();
    if (latest.sequence >= i.bidUntil) {
      this.log("skip", { intent: s(i.id), reason: `bid window closed at ledger ${i.bidUntil}` });
      return null;
    }
    const fresh = await this.o.intents.intent(i.id);
    let promise = force ?? q.promise;
    if (force === undefined) {
      if (q.plan.expectedOut < q.reference) {
        this.log("skip", { intent: s(i.id), reason: `best ${this.o.strategy} route gives ${q.plan.expectedOut}, below the reference ${q.reference}` });
        return null;
      }
      if (promise < i.signedMin) promise = i.signedMin;
      if (promise <= fresh.bestOut) {
        this.log("skip", { intent: s(i.id), reason: `cannot beat the best bid ${fresh.bestOut} (would promise ${promise})` });
        return null;
      }
    }
    const r = await this.o.intents.bid(this.o.keypair, i.id, promise, { label: `${this.o.name} bid`, onCost });
    this.log("bid", { intent: s(i.id), promisedOut: s(promise), forced: force !== undefined, hash: r.hash, ledger: r.ledger, latencyMs: r.latencyMs });
    return { quote: q, promise, hash: r.hash, ledger: r.ledger };
  }

  async waitForLedger(target: number) {
    for (;;) {
      const l = await this.o.chain.server.getLatestLedger();
      if (l.sequence >= target) return l.sequence;
      await sleep(this.pollMs);
    }
  }

  /** Settle as the winner with a plan made on reserves refreshed right now. */
  async settle(i: Intent, plan?: Plan, onCost?: (stroops: bigint) => void): Promise<{ receipt: Receipt; hash: string; ledger: number; latencyMs: number; plan: Plan }> {
    let p = plan;
    if (!p) {
      const q = await this.quote(i);
      this.log("plan", { intent: s(i.id), strategy: this.o.strategy, phase: "settle", ...this.planLog(q) });
      p = q.plan;
    }
    if (!p.legs.length) throw new PumasiError(`${this.o.name}: no route for intent ${i.id}`);
    const r = await this.o.intents.settle(
      this.o.keypair,
      i.id,
      p.legs.map((l) => ({ amountIn: l.amountIn, pairs: l.pairs })),
      { label: `${this.o.name} settle`, onCost },
    );
    this.log("settle", {
      intent: s(i.id),
      hash: r.hash,
      ledger: r.ledger,
      latencyMs: r.latencyMs,
      receipt: Object.fromEntries(Object.entries(r.returnValue).map(([k, v]) => [k, typeof v === "bigint" ? s(v) : v])),
      legs: p.legs.map((l) => ({ amountIn: s(l.amountIn), pairs: l.pairs, tokens: l.tokens, expectedOut: s(l.expectedOut) })),
    });
    return { receipt: r.returnValue, hash: r.hash, ledger: r.ledger, latencyMs: r.latencyMs, plan: p };
  }

  /** Full lifecycle for one intent: bid, wait out the bid window, settle if won. */
  async handle(id: bigint, opts: { forceBid?: bigint; settle?: boolean } = {}) {
    let i = await this.o.intents.intent(id);
    this.log("seen", { intent: s(id), status: i.status, amountIn: s(i.amountIn), signedMin: s(i.signedMin), bidUntil: i.bidUntil, fillUntil: i.fillUntil });
    if (i.status !== "Open") return null;
    let bid = null;
    if (this.o.bidDelayMs) {
      this.log("wait", { intent: s(id), delayMs: this.o.bidDelayMs, reason: "configured bid delay" });
      await sleep(this.o.bidDelayMs);
    }
    try {
      bid = await this.bid(i, opts.forceBid);
    } catch (e) {
      this.log("error", { intent: s(id), phase: "bid", message: (e as Error).message });
    }
    if (opts.settle === false) return { bid };
    this.log("wait", { intent: s(id), until: i.bidUntil + 1 });
    await this.waitForLedger(i.bidUntil + 1);
    i = await this.o.intents.intent(id);
    if (i.winner !== this.address) {
      this.log("lost", { intent: s(id), winner: i.winner, bestOut: s(i.bestOut) });
      return { bid, won: false };
    }
    try {
      const st = await this.settle(i);
      return { bid, won: true, settle: st };
    } catch (e) {
      this.log("error", { intent: s(id), phase: "settle", message: (e as Error).message });
      return { bid, won: true, error: (e as Error).message };
    }
  }

  /** Poll for new intents from `fromId` and handle each open one (concurrently). */
  async watch(opts: { fromId?: bigint; once?: boolean; signal?: AbortSignal } = {}) {
    let next = opts.fromId ?? (await this.o.intents.count());
    this.log("start", { strategy: this.o.strategy, address: this.address, fromId: s(next) });
    const running: Promise<unknown>[] = [];
    while (!opts.signal?.aborted) {
      const count = await this.o.intents.count();
      while (next < count) {
        const id = next++;
        const job = this.handle(id).catch((e) => this.log("error", { intent: s(id), message: (e as Error).message }));
        running.push(job);
        if (opts.once) {
          await job;
          return;
        }
      }
      await sleep(this.pollMs);
    }
    await Promise.all(running);
  }
}

