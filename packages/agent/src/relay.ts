/**
 * Relay, the team-run reseller. It buys Scout's calls wholesale on chain and
 * sells them one at a time over a market channel:
 *
 *   1. the buyer opens a channel to Relay for Scout's plan (resale on chain);
 *   2. per call the buyer sends a cumulative ed25519 commitment; Relay checks
 *      it against the channel's commit key and the last one it accepted
 *      (exactly one more call, exactly one more price_per_call, within the
 *      deposit), then calls Scout, paying with its wholesale allocation;
 *   3. every N calls, on close, and while a revoked payer's channel is
 *      closing, Relay settles the latest commitment on chain; each settle
 *      consumes its wholesale calls and pays Scout's royalty in the same tx.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { verifyCommitment, type Channel } from "@pumasi/sdk";
import { PKG_ROOT } from "./config.js";
import { sha256 } from "./content.js";
import type { Ctx } from "./ctx.js";
import { Refused } from "./services.js";

export interface Commitment {
  channel: string;
  cumulative: string;
  calls: number;
  sig: string;
}

interface ChannelBook {
  last: Commitment | null;
  settledCalls: number;
  settledCumulative: string;
  settles: SettleRecord[];
}

export interface SettleRecord {
  channel: string;
  cumulative: string;
  calls: number;
  delta: string;
  callsDelta: number;
  royalty: string;
  toRelay: string;
  hash: string;
  ledger: number;
  latencyMs: number;
  why: string;
}

const FILE = resolve(PKG_ROOT, "data/relay.json");

/** Pure check of one incoming commitment against the channel and the last accepted one. */
export function acceptCommitment(ch: Channel, market: string, last: Commitment | null, next: Commitment, relay: string, scoutPlan: bigint | null) {
  if (ch.payee !== relay) throw new Refused("not_payee", `channel #${ch.id} pays ${ch.payee}, not Relay`, 403);
  if (ch.status !== "Open") throw new Refused("channel_not_open", `channel #${ch.id} is ${ch.status}; no new calls`, 409);
  if (scoutPlan !== null && (ch.plan === null || ch.plan !== scoutPlan || !ch.resale)) throw new Refused("wrong_plan", `channel #${ch.id} is not a resale channel for Scout's plan #${scoutPlan}`, 403);
  const prevCalls = last ? last.calls : ch.calls;
  const prevCum = last ? BigInt(last.cumulative) : ch.settled;
  const cum = BigInt(next.cumulative);
  if (next.calls !== prevCalls + 1) throw new Refused("bad_calls", `commitment must cover exactly one more call (${prevCalls + 1}), got ${next.calls}`, 400);
  if (cum !== prevCum + ch.pricePerCall) throw new Refused("bad_amount", `commitment must add exactly ${ch.pricePerCall} units (to ${prevCum + ch.pricePerCall}), got ${cum}`, 400);
  if (cum > ch.deposit) throw new Refused("over_deposit", `cumulative ${cum} is over the deposit ${ch.deposit}`, 402);
  if (!/^[0-9a-f]{128}$/.test(next.sig) || !verifyCommitment(ch.commitKey, market, ch.id, cum, next.calls, Buffer.from(next.sig, "hex")))
    throw new Refused("bad_signature", "the commitment signature does not verify against the channel's commit key", 401);
  return { cumulative: cum, calls: next.calls };
}

export class Relay {
  private books: Record<string, ChannelBook> = {};
  /** Settle every N accepted calls. */
  every = 6;

  constructor(
    readonly c: Ctx,
    /** Scout's resale plan Relay sells. */
    public scoutPlan: bigint | null = null,
    readonly callScout: (input: unknown) => Promise<any> = async () => {
      throw new Error("Relay has no Scout client");
    },
  ) {
    if (existsSync(FILE)) {
      try {
        const s = JSON.parse(readFileSync(FILE, "utf8"));
        this.books = s.books ?? {};
        if (this.scoutPlan === null && s.scoutPlan) this.scoutPlan = BigInt(s.scoutPlan);
      } catch {
        this.books = {};
      }
    }
  }

  private save() {
    mkdirSync(resolve(PKG_ROOT, "data"), { recursive: true });
    writeFileSync(FILE, JSON.stringify({ scoutPlan: this.scoutPlan?.toString() ?? null, books: this.books }, null, 2));
  }

  book(ch: string): ChannelBook {
    return (this.books[ch] ??= { last: null, settledCalls: 0, settledCumulative: "0", settles: [] });
  }

  get address() {
    return this.c.address("relay");
  }

  /** One metered call: check the commitment, call Scout, maybe settle. */
  async call(next: Commitment, input: { url: string; instructions?: string }) {
    const ch = await this.c.p.market.channel(BigInt(next.channel));
    const b = this.book(next.channel);
    acceptCommitment(ch, this.c.p.market.id, b.last, next, this.address, this.scoutPlan);
    const t0 = performance.now();
    const scout = await this.callScout(input);
    b.last = next;
    this.save();
    let settle: SettleRecord | null = null;
    if (next.calls - b.settledCalls >= this.every) settle = await this.settle(next.channel, `every ${this.every} calls`);
    return { channel: next.channel, calls: next.calls, cumulative: next.cumulative, result: scout.result, resultHash: scout.resultHash ?? sha256(JSON.stringify(scout.result)), allocation: scout.allocation, ms: Math.round(performance.now() - t0), settle };
  }

  /** Settle the latest accepted commitment on chain (no-op when already settled). */
  async settle(channel: string, why: string, close = false): Promise<SettleRecord | null> {
    const b = this.book(channel);
    if (!b.last || b.last.calls <= b.settledCalls) return null;
    const ch = await this.c.p.market.channel(BigInt(channel));
    const kp = this.c.key("relay");
    const cum = BigInt(b.last.cumulative);
    const fn = close ? this.c.p.market.close.bind(this.c.p.market) : this.c.p.market.settle.bind(this.c.p.market);
    const tx = await fn(kp, BigInt(channel), cum, b.last.calls, Buffer.from(b.last.sig, "hex"), { label: `market.${close ? "close" : "settle"} #${channel}` });
    const delta = cum - ch.settled;
    const royalty = ch.resale ? (delta * BigInt(ch.royaltyBps)) / 10_000n : 0n;
    const rec: SettleRecord = {
      channel,
      cumulative: cum.toString(),
      calls: b.last.calls,
      delta: delta.toString(),
      callsDelta: b.last.calls - ch.calls,
      royalty: royalty.toString(),
      toRelay: (delta - royalty).toString(),
      hash: tx.hash,
      ledger: tx.ledger,
      latencyMs: tx.latencyMs,
      why,
    };
    b.settledCalls = b.last.calls;
    b.settledCumulative = cum.toString();
    b.settles.push(rec);
    this.save();
    this.c.record({
      label: `Relay ${close ? "closes" : "settles"} channel #${channel} at ${b.last.calls} calls (${why}): royalty ${royalty} units to Scout`,
      hash: tx.hash,
      ledger: tx.ledger,
      latencyMs: tx.latencyMs,
      by: "Relay",
    });
    return rec;
  }

  state(channel: string) {
    return this.book(channel);
  }
}
