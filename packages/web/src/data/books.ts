/**
 * Who hired whom, from the market contract, and what became of it, from receipts that both sides signed. The search, the
 * rankings and the agents' page all read it here, so the same numbers stand in each of them.
 */
import { StrKey } from "@stellar/stellar-sdk";
import { agentOfPlan, endOf, marketBooks, publishedWork, workRecords, type RankedAgent } from "@jari/sdk";
import { JARI, P, load, useChain } from "./chain";
import { everyRow, type AgentRow, type Nodes } from "./nodes";
import { courtOrders } from "./court";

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

export interface Ranked extends RankedAgent {
  row?: AgentRow;
}
export function useRankings(n: Nodes, named?: string, folder?: string) {
  const work = everyRow(n).filter((r) => !r.card.trades && (!named || named === r.owner.address));
  const owners = named ? [named] : JARI.traders;
  const missing = (named ? [named] : n.owners.filter((o) => !o.info).map((o) => o.address))
    .filter((owner) => !JARI.traders.includes(owner) && !work.some((r) => r.owner.address === owner));
  const agents = [
    ...owners.flatMap(publishedWork),
    ...work.map(({ owner, card }) => ({ owner: owner.address, agent: card.id, name: card.name, url: owner.url })),
  ];
  // A direct link identifies even an unlisted agent whose hire events have expired.
  const probe = named && folder && StrKey.isValidEd25519PublicKey(named) && /^[a-z0-9_-]{1,32}$/.test(folder) && !agents.some((a) => a.agent === folder)
    ? { owner: named, agent: folder, name: folder, url: "" } : null;
  const key = JSON.stringify([missing, agents, probe]);
  return useChain(n.loaded ? `jari:rankings:${key}` : null, async (): Promise<Ranked[]> => {
    // A first-time visitor may have no cached card for a listed owner. The jobs
    // themselves identify the folder. Their results still come from the stake.
    const orders = missing.length ? await load("court:orders", courtOrders).catch(() => []) : [];
    const discovered = orders.filter((j) => missing.includes(j.owner)).map(({ owner, agent }) => ({ owner, agent, name: agent, url: "" }));
    if (probe && !discovered.some((a) => a.agent === probe.agent) && await P.court?.stakeOf(probe.owner, probe.agent)) discovered.push(probe);
    const records = await workRecords(P, [...discovered, ...agents], books());
    return records.map((r) => ({ ...r, row: work.find((x) => x.owner.address === r.owner && x.card.id === r.agent) }));
  });
}
export const recordFor = (all: Ranked[] | undefined, r: AgentRow) => all?.find((x) => x.owner === r.owner.address && x.agent === r.card.id);
