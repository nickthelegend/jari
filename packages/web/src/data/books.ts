/**
 * Who hired whom, from the market contract, and what became of it, from receipts that both sides signed. The search, the
 * rankings and the agents' page all read it here, so the same numbers stand in each of them.
 */
import { agentOfPlan, byRecord, endOf, jobPapers, jobsRecord, marketBooks, type JobsRecord } from "@jari/sdk";
import { JARI, P, load, useChain } from "./chain";
import type { AgentRow } from "./nodes";

export const books = () => load("jari:books", () => marketBooks(P));

export interface Hire {
  id: string;
  kind: "limit" | "seat";
  /** The agent's name on Stellar, and its owner. */
  agent: string;
  owner: string;
  payer: string;
  paid: bigint;
  back: bigint;
  /** Seconds. */
  at: number;
  open: boolean;
}
/** Every time an agent was hired by the word, by the hour or by the week, newest first. The contract leaves none out. */
export const hires = () =>
  load("jari:hires", async (): Promise<Hire[]> => {
    const b = await books();
    const plan = new Map(b.plans.filter((p) => p.id >= JARI.plan).flatMap((p) => (agentOfPlan(p.name) ? [[p.id, agentOfPlan(p.name)!] as const] : [])));
    return [
      ...b.channels.flatMap((c): Hire[] => (c.plan !== null && plan.has(c.plan) ? [{ id: `${c.id}`, kind: "limit", agent: plan.get(c.plan)!, owner: c.payee, payer: c.payer, paid: c.settled, back: c.refunded, at: Number(c.createdAt), open: c.status === "Open" }] : [])),
      ...b.subs.flatMap((s): Hire[] => (plan.has(s.plan) ? [{ id: `${s.id}`, kind: "seat", agent: plan.get(s.plan)!, owner: s.provider, payer: s.subscriber, paid: s.pricePerPeriod * BigInt(Object.keys(s.claimed).length), back: s.refunded, at: Number(s.createdAt), open: s.status === "Active" && endOf(s) > Date.now() / 1000 }] : [])),
    ].sort((x, y) => y.at - x.at);
  });

export interface Ranked extends JobsRecord {
  row: AgentRow;
}
/** The record of every agent that does jobs, best first. `rows`: the agents that this page has met. */
export function useRankings(rows: AgentRow[]) {
  const work = rows.filter((r) => !r.card.trades);
  const key = work.map((r) => `${r.owner.address}/${r.card.id}/${r.owner.url}`).sort().join();
  return useChain(key ? `jari:rankings:${key}` : null, async (): Promise<Ranked[]> => {
    const b = await books();
    const all = await Promise.all(work.map(async (row) => ({ row, ...jobsRecord(P.market.id, row.owner.address, row.card.name, b, await jobPapers(row.owner.url, row.card.id).catch(() => null)) })));
    return all.sort(byRecord);
  });
}
export const recordFor = (all: Ranked[] | undefined, r: AgentRow) => all?.find((x) => x.owner === r.owner.address && x.row.card.id === r.card.id);
