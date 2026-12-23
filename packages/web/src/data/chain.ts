/**
 * Live testnet reads from the browser through @jari/sdk (Soroban RPC simulations of
 * view calls, no key). A small cache shares results between routes; every hook gives
 * loading / ok / error with the RPC error verbatim.
 */
import { useCallback, useEffect, useState } from "react";
import { Keypair, xdr, type rpc } from "@stellar/stellar-sdk";
import { BudgetClient, SPEND_KINDS, connect, Role, type AgentInfo, type BudgetStatus, type Channel, type Intent, type Job, type Plan, type Receipt, type Bid, type Rep, type YieldIntent } from "@jari/sdk";
import { D } from "./recorded";

/** The library says "Account not found" whenever it couldn't read one, also when no answer came. Here only the ledger's answer says that; a lost connection keeps its own error. */
export function tellApart(server: rpc.Server): void {
  server.getAccountEntry = async (address) => {
    const key = xdr.LedgerKey.account(new xdr.LedgerKeyAccount({ accountId: Keypair.fromPublicKey(address).xdrAccountId() }));
    const [entry] = (await server.getLedgerEntries(key)).entries;
    if (entry?.val.type !== "account") throw new Error(`Account not found: ${address}`);
    return entry.val.account;
  };
}
export const P = connect(D);
tellApart(P.chain.server);
export { Role };

type Entry = { at: number; p: Promise<unknown>; v?: unknown; e?: unknown };
const cache = new Map<string, Entry>();
const TTL = 30_000;

export function load<T>(key: string, fn: () => Promise<T>, force = false): Promise<T> {
  const hit = cache.get(key);
  if (hit && !force && Date.now() - hit.at < TTL && !hit.e) return hit.p as Promise<T>;
  const entry: Entry = { at: Date.now(), p: fn() };
  entry.p.then((v) => (entry.v = v)).catch((e) => (entry.e = e));
  cache.set(key, entry);
  return entry.p as Promise<T>;
}

/** What an earlier read left behind, if it is still fresh. */
export const peek = <T>(key: string): T | undefined => {
  const hit = cache.get(key);
  return hit && Date.now() - hit.at < TTL ? (hit.v as T | undefined) : undefined;
};
/** Drop cached reads after this page changed what they show. */
export const forget = (...keys: string[]) => keys.forEach((k) => cache.delete(k));

export type Q<T> = { status: "loading"; data?: undefined; error?: undefined; retry: () => void } | { status: "ok"; data: T; error?: undefined; retry: () => void } | { status: "error"; data?: undefined; error: string; retry: () => void };

/** What Chrome, Safari, Firefox and axios say when a request got no answer. A payment that was already sent has words of its own. */
const CUT = /^(Failed to fetch|Load failed|NetworkError when attempting to fetch resource\.?|Network Error)$/i;
export const errText = (e: unknown) => {
  const m = (e as Error)?.message ?? String(e);
  if (CUT.test(m)) return "The connection dropped. Check your internet, then try again.";
  return m.length > 400 ? m.slice(0, 400) + "…" : m;
};

export function useChain<T>(key: string | null, fn: () => Promise<T>): Q<T> {
  const [n, setN] = useState(0);
  const [st, setSt] = useState<{ status: "loading" | "ok" | "error"; data?: T; error?: string }>(() => {
    const hit = key ? cache.get(key) : undefined;
    return hit && hit.v !== undefined && Date.now() - hit.at < TTL ? { status: "ok", data: hit.v as T } : { status: "loading" };
  });
  const retry = useCallback(() => setN((x) => x + 1), []);
  useEffect(() => {
    if (!key) return;
    let live = true;
    const hit = cache.get(key);
    if (!(hit && hit.v !== undefined && Date.now() - hit.at < TTL && n === 0)) setSt({ status: "loading" });
    load(key, fn, n > 0)
      .then((data) => live && setSt({ status: "ok", data }))
      .catch((e) => live && setSt({ status: "error", error: errText(e) }));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, n]);
  return { ...(st as any), retry };
}

/**
 * What the network would take for the next signature, in stroops: simulated a
 * moment after the call stops changing, and again every 30 s. null = not known
 * (the chain is busy or would refuse the call; sending it says why).
 */
export function useCost(key: string | null, op: () => Parameters<typeof P.chain.cost>[0]): bigint | null {
  const [cost, setCost] = useState<bigint | null>(null);
  useEffect(() => {
    if (!key) return setCost(null);
    let live = true;
    const read = () =>
      Promise.resolve()
        .then(() => P.chain.cost(op()))
        .then(
          (c) => live && setCost(c),
          () => live && setCost(null),
        );
    const t = setTimeout(read, 400);
    const every = setInterval(read, 30_000);
    return () => {
      live = false;
      clearTimeout(t);
      clearInterval(every);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return cost;
}

/** Run `fn` over ids with at most `k` in flight (public RPC is shared; be polite). */
async function pool<T, R>(ids: T[], k: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(ids.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(k, ids.length) }, async () => {
      while (i < ids.length) {
        const j = i++;
        out[j] = await fn(ids[j]);
      }
    }),
  );
  return out;
}

// ------------------------------------------------------------------ reads
/** The last ids of a counter, newest first (one ledger request holds 200). */
const newest = (count: bigint, max = 200) => Array.from({ length: Math.min(Number(count), max) }, (_, i) => Number(count) - 1 - i);

export interface AgentRow {
  info: AgentInfo;
  rep: Rep;
}
export const latestLedger = () => load("ledger", async () => (await P.chain.server.getLatestLedger()).sequence, true);

/** Where the earlier work ends and Jari begins on the shared contracts: the first Jari plan, and the first Jari listing. */
export const JARI = {
  plan: 7n,
  since: BigInt(Date.parse("2026-12-22T12:50:00Z") / 1000),
  /** The owner of our agents. Their trading records are on chain, so those show even when our server is off. */
  traders: ["GB3T3ZH6GXEEN6CLTXQOQDLA6D7DYSDIS3E5O6X2H3J3KDUAFGWGC5NN"],
};
export const agentsByRole = (role: number) => load(`agents:${role}`, async (): Promise<AgentRow[]> => (await P.registry.agents(role)).filter((a) => a.info.updatedAt < JARI.since));

export const agentAnyRole = (who: string) =>
  load(`agent:${who}`, async () => {
    for (const r of [Role.Provider, Role.Verifier, Role.Reseller, Role.Solver]) {
      const info = await P.registry.get(who, r);
      if (info) return { info, rep: await P.registry.rep(who) } as AgentRow;
    }
    return null;
  });

export const jobCount = () => load("jobs:count", async () => Number(await P.escrow.jobCount()));
export const jobs = () =>
  load("jobs", async () => {
    return P.escrow.jobs(newest(await P.escrow.jobCount()));
  });
/** Task titles for the jobs the referee contract judges: job id -> task. */
export const refereeTasks = () =>
  load("jobs:tasks", async () => {
    const ids = (await jobs()).filter((j) => j.milestones[0]?.verifiers[0] === P.referee.id).map((j) => j.id);
    const ts = await P.referee.tasks(ids);
    return new Map(ids.map((id, i) => [id.toString(), ts[i]]));
  });
export const job = (id: string) => load(`job:${id}`, () => P.escrow.job(BigInt(id)));

export interface IntentFull {
  intent: Intent;
  bids: Bid[];
  receipt: Receipt | null;
}
export const intents = () =>
  load("intents", async () => {
    const [n, ny] = await Promise.all([P.intents.count(), P.intents.yieldCount()]);
    const [swaps, yields] = await Promise.all([P.intents.intents(newest(n)), P.intents.yieldIntents(newest(ny))]);
    return { swaps, yields } as { swaps: Intent[]; yields: YieldIntent[] };
  });
export const intentFull = (id: string) =>
  load(`intent:${id}`, async () => {
    const [intent, bids, receipt] = await Promise.all([P.intents.intent(BigInt(id)), P.intents.bids(BigInt(id)), P.intents.receipt(BigInt(id))]);
    return { intent, bids, receipt } as IntentFull;
  });

export const plans = () =>
  load("plans", async () => {
    const n = await P.market.planCount();
    return P.market.plans(newest(n < JARI.plan ? n : JARI.plan));
  });
export const channels = () =>
  load("channels", async () => {
    return P.market.channels(newest(await P.market.channelCount()));
  });
export const subCount = () => load("subs:count", async () => Number(await P.market.subCount()));

export const budget = (id: string) =>
  load(`budget:${id}`, async () => {
    const b = new BudgetClient(P.chain, id);
    const [status, kinds] = await Promise.all([b.status(), Promise.all(SPEND_KINDS.map(async (k) => [k, await b.spentOn(k)] as const))]);
    return { status, spentOn: Object.fromEntries(kinds) as Record<string, bigint> };
  });

export const budgetSpentBy = (id: string, providers: string[]) =>
  load(`budget:${id}:by`, async () => {
    const b = new BudgetClient(P.chain, id);
    const out: Record<string, bigint> = {};
    await pool(providers, 3, async (p) => (out[p] = await b.spentBy(p)));
    return out;
  });

export type { AgentInfo, Rep, Job, Intent, Bid, Receipt, Plan, Channel, BudgetStatus, YieldIntent };

export const tasks = () =>
  load("tasks", async () => {
    return P.escrow.tasks(newest(await P.escrow.taskCount()));
  });
export const purchases = () =>
  load("purchases", async () => {
    return P.escrow.purchases(newest(await P.escrow.purchaseCount()));
  });
export const allocation = (reseller: string, plan: bigint | number) => load(`alloc:${reseller}:${plan}`, async () => Number(await P.market.allocation(reseller, plan)));
