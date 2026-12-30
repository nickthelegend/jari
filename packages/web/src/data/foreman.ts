/**
 * Who hired whom. An agent that hires others says so on its card (`hires`), and its owner's server lists its last jobs at
 * GET /hires. That list is only a claim: here every branch is looked up in the market contract, and one that isn't there, was
 * paid out of another purse or went to another owner isn't drawn. The amounts are the contract's. Without such an agent there is
 * nothing to show, and the page shows nothing.
 */
import { hires, type Hire } from "./books";
import { useChain } from "./chain";
import type { AgentRow } from "./nodes";

export interface Tree {
  id: string;
  foreman: AgentRow;
  /** The person's own payment, when it is on Stellar already. */
  first: Hire | null;
  /** Seconds. */
  at: number;
  working: boolean;
  hired: (Hire & { tx?: string })[];
}
const HASH = /^[0-9a-f]{64}$/;
/** What of an owner's list the contract knows. `lists`: the answer of GET /hires as it came. */
export function checked(lists: unknown, foreman: AgentRow, all: Hire[]): Tree[] {
  const by = new Map(all.filter((h) => h.kind === "limit").map((h) => [h.id, h]));
  const seen = new Set<string>();
  const trees = (lists as { trees?: unknown } | null)?.trees;
  return (Array.isArray(trees) ? trees : []).slice(0, 50).flatMap((t: any): Tree[] => {
    if (!t || typeof t.id !== "string" || t.agent !== foreman.card.id || t.owner !== foreman.owner.address || !Array.isArray(t.hires)) return [];
    const hired = t.hires.slice(0, 5).flatMap((h: any) => {
      const real = typeof h?.channel === "string" ? by.get(h.channel) : undefined;
      if (!real || real.payer !== t.budget || real.owner !== h.owner || seen.has(real.id)) return [];
      seen.add(real.id);
      const tx = [h.settle_tx, h.limit_tx].find((x) => typeof x === "string" && HASH.test(x));
      return [{ ...real, tx }];
    });
    const own = typeof t.pay?.channel === "string" ? by.get(t.pay.channel) : undefined;
    const first = own && own.owner === foreman.owner.address && own.agent === foreman.card.name ? own : null;
    return hired.length ? [{ id: t.id, foreman, first, at: Math.min(...hired.map((h: Hire) => h.at)), working: t.state === "working", hired }] : [];
  });
}
const hiresOthers = (r: AgentRow) => Boolean((r.card as { hires?: unknown }).hires);

/** The last jobs of every agent that hires others, newest first. */
export function useTrees(rows: AgentRow[]): Tree[] {
  const foremen = rows.filter(hiresOthers);
  const key = foremen.map((r) => `${r.owner.url}/${r.card.id}`).sort().join();
  const q = useChain(key ? `jari:trees:${key}` : null, async () => {
    const all = await hires();
    const lists = await Promise.all(
      foremen.map(async (r) => {
        const res = await fetch(`${r.owner.url}/hires`, { signal: AbortSignal.timeout(10_000) }).catch(() => null);
        return res?.ok ? checked(await res.json().catch(() => null), r, all) : [];
      }),
    );
    return lists.flat().sort((a, b) => b.at - a.at);
  });
  return q.data ?? [];
}
