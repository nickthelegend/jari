/**
 * Who an agent hired for one job, and what each was paid: a tree with two levels. The person paid the Foreman, and the
 * Foreman paid the others out of a budget contract of its own.
 *
 * It comes from the Foreman's owner, so it is a claim until each `channel` in it was looked up on Stellar.
 */
import type { PayWith } from "./seat.js";

export const MOST_HIRES = 5;

export type HireState = "waiting" | "paying" | "working" | "done" | "stopped" | "failed";
export interface Hire {
  /** What the Foreman calls this part. Only the person who gave the goal sees it. */
  name?: string;
  agent: string;
  agent_name: string;
  owner: string;
  state: HireState;
  /** The most it could cost, and what it did cost once it is settled. Amounts of USDC. */
  limit_usdc: string;
  paid_usdc?: string;
  back_usdc?: string;
  /** The parts whose results it got to read. Only for the person, like `name`. */
  reads?: string[];
  error?: string;
  /** The market's channel that paid it by the word. */
  channel?: string;
  limit_tx?: string;
  settle_tx?: string;
}
export interface HireTree {
  /** The Foreman's own job: its receipt has the same number. */
  id: string;
  agent: string;
  owner: string;
  /** How the person paid it. */
  pay: PayWith;
  /** The contract that pays the others. */
  budget: string;
  /** The most all of them together could cost, and what they did cost. */
  limit_usdc: string;
  paid_usdc: string;
  state: "working" | "finished" | "stopped";
  began: string;
  ended?: string;
  hires: Hire[];
}

/** What everybody may see of it: no names of parts and no errors, because those can say what the person asked for. */
export const publicTree = (t: HireTree): HireTree => ({ ...t, hires: t.hires.map(({ name: _, reads: __, error: ___, ...h }) => h) });

const AMOUNT = /^\d{1,9}(\.\d{1,7})?$/;
const HASH = /^[0-9a-f]{64}$/;
const STATES = ["waiting", "paying", "working", "done", "stopped", "failed"];
/** A tree from somebody's server, with everything in it that isn't what it should be left out. null: it isn't one. */
export function readTree(x: unknown): HireTree | null {
  const t = x as HireTree | null;
  const text = (v: unknown, max: number): v is string => typeof v === "string" && v.length <= max;
  const date = (v: unknown): v is string => text(v, 40) && !Number.isNaN(Date.parse(v));
  const pay = t?.pay as Record<string, unknown> | undefined;
  if (!t || !text(t.id, 64) || !text(t.agent, 32) || !/^G[A-Z2-7]{55}$/.test(t.owner) || !/^C[A-Z2-7]{55}$/.test(t.budget) || !AMOUNT.test(t.limit_usdc) || !AMOUNT.test(t.paid_usdc) || !["working", "finished", "stopped"].includes(t.state) || !date(t.began)) return null;
  if (!pay || !["channel", "sub"].some((k) => typeof pay[k] === "string" && /^\d{1,18}$/.test(pay[k] as string))) return null;
  if (!Array.isArray(t.hires) || t.hires.length > MOST_HIRES) return null;
  const hires: Hire[] = [];
  for (const h of t.hires) {
    if (!h || !text(h.agent, 48) || !text(h.agent_name, 64) || !/^G[A-Z2-7]{55}$/.test(h.owner) || !STATES.includes(h.state) || !AMOUNT.test(h.limit_usdc)) return null;
    hires.push({
      agent: h.agent, agent_name: h.agent_name, owner: h.owner, state: h.state, limit_usdc: h.limit_usdc,
      ...(text(h.name, 60) ? { name: h.name } : {}),
      ...(text(h.error, 400) ? { error: h.error } : {}),
      ...(Array.isArray(h.reads) && h.reads.every((r) => text(r, 60)) ? { reads: h.reads.slice(0, MOST_HIRES) } : {}),
      ...(text(h.paid_usdc, 20) && AMOUNT.test(h.paid_usdc) ? { paid_usdc: h.paid_usdc } : {}),
      ...(text(h.back_usdc, 20) && AMOUNT.test(h.back_usdc) ? { back_usdc: h.back_usdc } : {}),
      ...(text(h.channel, 18) && /^\d+$/.test(h.channel) ? { channel: h.channel } : {}),
      ...(text(h.limit_tx, 64) && HASH.test(h.limit_tx) ? { limit_tx: h.limit_tx } : {}),
      ...(text(h.settle_tx, 64) && HASH.test(h.settle_tx) ? { settle_tx: h.settle_tx } : {}),
    });
  }
  return { id: t.id, agent: t.agent, owner: t.owner, pay: ("channel" in pay ? { channel: pay.channel } : { sub: pay.sub }) as PayWith, budget: t.budget, limit_usdc: t.limit_usdc, paid_usdc: t.paid_usdc, state: t.state, began: t.began, ...(date(t.ended) ? { ended: t.ended } : {}), hires };
}
/** The last trees of an owner's Foreman, newest first. */
export async function hiresOf(url: string): Promise<HireTree[]> {
  const r = await fetch(`${url.replace(/\/$/, "")}/hires`, { signal: AbortSignal.timeout(10_000) });
  if (!r.ok) throw new Error(`The owner's server answered HTTP ${r.status}.`);
  const list = ((await r.json()) as { trees?: unknown }).trees;
  return (Array.isArray(list) ? list : []).slice(0, 50).flatMap((t) => readTree(t) ?? []);
}
