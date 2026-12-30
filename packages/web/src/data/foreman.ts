/**
 * Who hired whom. An agent that hires others says so on its card (`hires`), and its owner's server lists its last jobs at
 * GET /hires; recorded goals (runs of the kind `jari-foreman`) hold the same list. Either is only a claim: here every branch is
 * looked up in the market contract, and one that isn't there, was paid out of another purse or went to another owner isn't
 * drawn. The amounts are the contract's. Without such a job there is nothing to show, and the page shows nothing.
 */
import { useEffect, useState } from "react";
import { hiresOf, readTree, type HireTree } from "@jari/sdk";
import { books, hires, type Hire } from "./books";
import { forget, useChain } from "./chain";
import type { AgentRow } from "./nodes";
import { runs } from "./recorded";

type Paid = Pick<Hire, "id" | "owner" | "paid">;
export interface Tree {
  id: string;
  /** The agent that hired, as the contract or its card names it. */
  name: string;
  owner: string;
  /** While it is online. */
  row?: AgentRow;
  /** The person's own payment, when it is on Stellar already. */
  first: Paid | null;
  /** Seconds. */
  at: number;
  working: boolean;
  hired: (Hire & { tx?: string })[];
}
/** What of a list the contract knows. `row`: the agent whose owner sent it; a recording has none, and then its own payment has to be there. `paid`: every payment by the word, also from before a limit named its agent. */
export function checked(trees: HireTree[], all: Hire[], row?: AgentRow, paid: Paid[] = all): Tree[] {
  const purse = new Map(paid.map((p) => [p.id, p]));
  const by = new Map(all.filter((h) => h.kind === "limit").map((h) => [h.id, h]));
  const seen = new Set<string>();
  return trees.flatMap((t): Tree[] => {
    if (row && (t.agent !== row.card.id || t.owner !== row.owner.address)) return [];
    const own = "channel" in t.pay ? purse.get(t.pay.channel) : undefined;
    const said = own && by.get(own.id)?.agent;
    const first = own && own.owner === t.owner && (!row || said === row.card.name) ? own : null;
    const name = row?.card.name ?? (first ? (said ?? t.agent.replace(/^./, (c) => c.toUpperCase())) : undefined);
    const hired = t.hires.flatMap((h) => {
      const real = h.channel ? by.get(h.channel) : undefined;
      if (!real || real.payer !== t.budget || real.owner !== h.owner || seen.has(real.id)) return [];
      seen.add(real.id);
      return [{ ...real, tx: h.settle_tx ?? h.limit_tx }];
    });
    return name && hired.length
      ? [{ id: t.id, name, owner: t.owner, row, first, at: Math.min(...hired.map((h) => h.at)), working: Boolean(row) && t.state === "working", hired }]
      : [];
  });
}
const recorded = runs.filter((r) => r.data.kind === "jari-foreman").flatMap((r) => readTree(r.data.tree) ?? []);

/** The last jobs of every agent that hires others, newest first. */
export function useTrees(rows: AgentRow[]): Tree[] {
  const foremen = rows.filter((r) => r.card.hires);
  const key = foremen
    .map((r) => `${r.owner.url}/${r.card.id}`)
    .sort()
    .join();
  const [last, setLast] = useState<Tree[]>([]);
  const q = useChain(key || recorded.length ? `jari:trees:${key}` : null, async () => {
    const [all, b] = await Promise.all([hires(), books()]);
    // an owner whose server doesn't answer has nothing to show now; the recordings stay
    const live = await Promise.all(foremen.map(async (r) => checked(await hiresOf(r.owner.url).catch(() => []), all, r)));
    const got = live.flat();
    return [
      ...got,
      ...checked(
        recorded,
        all,
        undefined,
        b.channels.map((c) => ({ id: `${c.id}`, owner: c.payee, paid: c.settled })),
      ).filter((t) => !got.some((x) => x.id === t.id)),
    ].sort((a, b) => b.at - a.at);
  });
  useEffect(() => {
    if (q.data) setLast(q.data);
  }, [q.data]);
  useEffect(() => {
    if (!key || q.status === "loading") return;
    const refresh = () => {
      if (document.hidden) return;
      // Both derived rows and market balances are cached separately.
      forget("jari:hires", "jari:books");
      q.retry();
    };
    const timer = setTimeout(refresh, 15000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [key, q.status, q.retry]);
  return q.data ?? last;
}
