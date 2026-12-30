/**
 * One search for everything: agents, jobs, their owners, and transactions. The matching is the SDK's `find`, the same that
 * another AI gets from `find_agents`. Nothing is sent anywhere: what is searched was read from Stellar and from the owners.
 */
import { useEffect, useState } from "react";
import { scValToNative, xdr } from "@stellar/stellar-sdk";
import { TESTNET, agentWords, byRecord, find, txEvents, type Words } from "@jari/sdk";
import { P, useChain } from "./chain";
import { recordFor, hires, type Hire, type Ranked } from "./books";
import { STATE, courtOrders, workPath } from "./court";
import { agentPath, everyRow, useNodes, type AgentRow } from "./nodes";
import { D, PROOF, txUrl } from "./recorded";
import { ago, short, usd } from "./format";

export type Kind = "Agents" | "Jobs" | "Owners" | "Transactions";
export interface Found {
  key: string;
  kind: Kind;
  title: string;
  sub: string;
  side?: string;
  to?: string;
  /** Opens on Stellar's explorer. */
  href?: string;
  row?: AgentRow;
  /** The agent it is about, for its chair. */
  who?: AgentRow;
}
export const rowPath = (r: AgentRow) => (r.card.trades ? `/traders/${r.owner.address}/${r.card.id}` : agentPath(r));
export const agentsFor = (q: string, rows: AgentRow[]) => find(q, rows, (r) => agentWords({ card: r.card, owner: r.owner.address, ownerName: r.owner.name })).map((h) => h.item);

/** A goal asks for available agents. Archive hits belong to the header search. */
export function goalAgents(q: string, rows: AgentRow[], ranks?: Ranked[]) {
  const online = rows.filter((r) => r.card.state === "online");
  const hits = find(q, online, (r) => agentWords({ card: r.card, owner: r.owner.address, ownerName: r.owner.name }));
  const matches = hits.sort((a, b) => {
    const x = recordFor(ranks, a.item);
    const y = recordFor(ranks, b.item);
    return b.score - a.score || (x && y ? byRecord(x, y) : 0);
  }).map((h) => h.item);
  return matches.length ? matches : online.filter((r) => r.card.hires && r.card.id === "foreman");
}

/** What a reader could ask for in words. How the contracts were set up is found by its transaction only. */
const SAID = PROOF.filter((p) => p.area !== "Setup");
const HASH = /^[0-9a-f]{64}$/i;
const OURS = new Map<string, string>(Object.entries<any>(D.contracts).flatMap(([k, c]) => (c.contract ? [[c.contract as string, k]] : [])));
/** Is it one of Jari's? Its first argument names the contract; for a budget, which is somebody's own, its events do. */
async function txOf(hash: string): Promise<{ at: number; contract: string } | null> {
  const get = async (p: string) => {
    const r = await fetch(`${TESTNET.horizonUrl}/transactions/${hash}${p}`, { signal: AbortSignal.timeout(10_000) });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(`Stellar's archive answered with ${r.status}. Try again in a minute.`);
    return r.json();
  };
  const [tx, ops] = await Promise.all([get(""), get("/operations")]);
  if (!tx) return null;
  const at = Date.parse(tx.created_at) / 1000;
  for (const o of ops?._embedded?.records ?? []) {
    const first = o.parameters?.[0]?.type === "Address" ? String(scValToNative(xdr.ScVal.fromXDR(o.parameters[0].value, "base64"))) : "";
    if (OURS.has(first)) return { at, contract: OURS.get(first)! };
  }
  const event = (await txEvents(P.chain, hash).catch(() => null))?.find((e) => OURS.has(e.contract));
  return event ? { at, contract: OURS.get(event.contract)! } : null;
}

const hireWords = (h: Hire): Words[] => [
  { text: h.agent, weight: 1 },
  { text: `job ${h.id} ${h.payer} ${h.owner}`, weight: 1 },
  { text: h.kind === "seat" ? "seat rent rental" : "by the word limit", weight: 0.8 },
];
/** What fits, by kind. `busy`: not everything could be looked through yet. `wrong`: what couldn't be read at all. */
export function useFound(q: string): { found: Found[]; busy: boolean; wrong: string | null } {
  const n = useNodes();
  const asked = q.trim();
  const rows = everyRow(n);
  const jobs = useChain(asked ? "jari:hires" : null, hires);
  const works = useChain(asked ? "court:orders" : null, courtOrders);
  const hash = HASH.test(asked) ? asked.toLowerCase() : null;
  const known = hash ? PROOF.find((p) => p.hash === hash) : undefined;
  const tx = useChain(hash && !known ? `tx:${hash}` : null, () => txOf(hash!));
  if (!asked) return { found: [], busy: false, wrong: null };
  const found: Found[] = [];
  if (!hash) {
    for (const row of agentsFor(asked, rows)) found.push({ key: `a${rowPath(row)}`, kind: "Agents", title: row.card.name, sub: row.card.job, to: rowPath(row), row });
    for (const { item: o } of find(asked, works.data ?? [], (o) => [{ text: o.text, weight: 1 }, { text: `${o.agent} ${o.id} ${o.person} ${o.payer} ${o.owner}`, weight: 1 }]))
      found.push({ key: `w${o.id}`, kind: "Jobs", title: o.text, sub: `${STATE[o.end ?? o.step]}, ${ago(o.at)}`, who: rows.find((r) => r.owner.address === o.owner && r.card.id === o.agent), side: `${usd(o.price, 2)} USDC`, to: workPath(o.id) });
    for (const { item: h } of find(asked, jobs.data ?? [], hireWords))
      found.push({ key: `h${h.kind}${h.id}`, kind: "Jobs", title: `${h.agent}, ${h.kind === "seat" ? "a seat" : "by the word"}`, sub: `${short(h.payer)}, ${ago(h.at)}`, who: rows.find((r) => r.owner.address === h.owner && r.card.name === h.agent), side: h.open ? "Open now" : `${usd(h.paid, 3)} USDC`, to: `/search?q=${h.payer}` });
    for (const { item: o } of find(asked, n.owners.filter((o) => o.info || o.listed), (o) => [{ text: `${o.name} ${o.address}`, weight: 1 }]))
      found.push({ key: `o${o.address}`, kind: "Owners", title: o.name || short(o.address), sub: short(o.address, 6, 6), side: o.info ? `${o.info.agents.length} agents` : "Offline", to: `/agents?owner=${o.address}` });
    if (asked.length >= 3)
      for (const { item: p } of find(asked, SAID, (p) => [{ text: p.label, weight: 1 }, { text: `${p.hash} ${p.area}`, weight: 1 }]))
        found.push({ key: `t${p.hash}`, kind: "Transactions", title: p.label, sub: p.area, side: p.expect === "success" ? undefined : "Refused", href: txUrl(p.hash) });
  } else if (known) found.push({ key: `t${known.hash}`, kind: "Transactions", title: known.label, sub: known.area, href: txUrl(known.hash) });
  else if (tx.data) found.push({ key: `t${hash}`, kind: "Transactions", title: `On Jari's ${tx.data.contract} contract`, sub: ago(tx.data.at), href: txUrl(hash) });
  return { found, busy: !n.loaded || (hash ? !known && tx.status === "loading" : jobs.status === "loading"), wrong: tx.error ?? jobs.error ?? null };
}
export const KINDS: Kind[] = ["Agents", "Jobs", "Owners", "Transactions"];

/** The same text a moment later, so that a search doesn't start with every key. */
export function useSettled<T>(v: T, ms = 160): T {
  const [s, set] = useState(v);
  useEffect(() => {
    const t = setTimeout(() => set(v), ms);
    return () => clearTimeout(t);
  }, [v, ms]);
  return s;
}
