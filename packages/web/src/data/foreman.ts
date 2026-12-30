/**
 * Who hired whom. An agent that hires others says so on its card (`hires`), and its owner's server lists its last jobs at
 * GET /hires; recorded goals (runs of the kind `jari-foreman`) hold the same list. Either is only a claim: here every branch is
 * looked up in the market contract, and one that isn't there, was paid out of another purse or went to another owner isn't
 * drawn. The amounts are the contract's. Without such a job there is nothing to show, and the page shows nothing.
 */
import { hires, type Hire } from "./books";
import { useChain } from "./chain";
import type { AgentRow } from "./nodes";
import { runs } from "./recorded";

export interface Tree {
  id: string;
  /** The agent that hired, as the contract or its card names it. */
  name: string;
  owner: string;
  /** While it is online. */
  row?: AgentRow;
  /** The person's own payment, when it is on Stellar already. */
  first: Hire | null;
  /** Seconds. */
  at: number;
  working: boolean;
  hired: (Hire & { tx?: string })[];
}
const HASH = /^[0-9a-f]{64}$/;
/** What of a list the contract knows. `row`: the agent whose owner sent it; a recording has none, and then its own payment has to be there. */
export function checked(trees: unknown, all: Hire[], row?: AgentRow): Tree[] {
  const by = new Map(all.filter((h) => h.kind === "limit").map((h) => [h.id, h]));
  const seen = new Set<string>();
  return (Array.isArray(trees) ? trees : []).slice(0, 50).flatMap((t: any): Tree[] => {
    if (!t || typeof t.id !== "string" || !Array.isArray(t.hires)) return [];
    if (row && (t.agent !== row.card.id || t.owner !== row.owner.address)) return [];
    const own = typeof t.pay?.channel === "string" ? by.get(t.pay.channel) : undefined;
    const first = own && own.owner === t.owner && (!row || own.agent === row.card.name) ? own : null;
    const name = row?.card.name ?? first?.agent;
    const hired = t.hires.slice(0, 5).flatMap((h: any) => {
      const real = typeof h?.channel === "string" ? by.get(h.channel) : undefined;
      if (!real || real.payer !== t.budget || real.owner !== h.owner || seen.has(real.id)) return [];
      seen.add(real.id);
      return [{ ...real, tx: [h.settle_tx, h.limit_tx].find((x) => typeof x === "string" && HASH.test(x)) }];
    });
    return name && hired.length ? [{ id: t.id, name, owner: t.owner, row, first, at: Math.min(...hired.map((h: Hire) => h.at)), working: Boolean(row) && t.state === "working", hired }] : [];
  });
}
const recorded = runs.filter((r) => r.data.kind === "jari-foreman").map((r) => r.data.tree);

/** The last jobs of every agent that hires others, newest first. */
export function useTrees(rows: AgentRow[]): Tree[] {
  const foremen = rows.filter((r) => Boolean((r.card as { hires?: unknown }).hires));
  const key = foremen.map((r) => `${r.owner.url}/${r.card.id}`).sort().join();
  const q = useChain(key || recorded.length ? `jari:trees:${key}` : null, async () => {
    const all = await hires();
    const live = await Promise.all(
      foremen.map(async (r) => {
        const res = await fetch(`${r.owner.url}/hires`, { signal: AbortSignal.timeout(10_000) }).catch(() => null);
        return res?.ok ? checked(((await res.json().catch(() => null)) as { trees?: unknown } | null)?.trees, all, r) : [];
      }),
    );
    const got = live.flat();
    return [...got, ...checked(recorded, all).filter((t) => !got.some((x) => x.id === t.id))].sort((a, b) => b.at - a.at);
  });
  return q.data ?? [];
}
