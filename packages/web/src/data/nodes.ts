/**
 * Who is online. The registry on chain says where each owner's computer answers; this page then asks it. An owner is
 * online only when their computer answers with the same address the registry holds: `localhost` on someone else's
 * listing is their machine, not yours, and would otherwise look like your own agent.
 */
import { useEffect, useSyncExternalStore } from "react";
import { Role, nodeInfo, type AgentCard, type NodeInfo } from "@jari/sdk";
import { JARI, P } from "./chain";
import { store } from "./local";
import { runs } from "./recorded";

/** The agents `pnpm start` runs on this computer. "off" for a copy of the site with no server beside it. */
export const HERE = ((import.meta.env.VITE_JARI_NODE as string | undefined) || "http://localhost:8790").replace(/\/$/, "");
/** `localhost` in somebody's listing is their computer. */
const PRIVATE = /^https?:\/\/(localhost|127\.|0\.0\.0\.0|\[::1\]|10\.|192\.168\.)/;

export interface Owner {
  address: string;
  name: string;
  url: string;
  /** Runs on the computer this page is open on. */
  here: boolean;
  /** In the public registry. Agents on this computer may not be. */
  listed: boolean;
  info: NodeInfo | null;
}
export interface AgentRow {
  owner: Owner;
  card: AgentCard;
}
export interface Nodes {
  loaded: boolean;
  /** `pnpm start` opened this page and is still getting the agents of this computer ready. */
  starting: boolean;
  owners: Owner[];
  /** The chain couldn't be read; agents on this computer still show. */
  error: string | null;
}

/** Agents this browser has met, so one that is switched off is still there, under its sheet, with what was said. */
const KNOWN = "jari.known.v1";
const known: Record<string, Pick<Owner, "name" | "url"> & { info: NodeInfo }> = (() => {
  try {
    return JSON.parse(store.get(KNOWN) ?? "{}");
  } catch {
    return {};
  }
})();
/** Said of an agent whose computer is on and whose server isn't yet. */
export const STARTING = "It is starting";
const asleep = (i: NodeInfo, reason = "Its computer is off"): NodeInfo => ({ ...i, setup: undefined, agents: i.agents.map((a) => ({ ...a, state: "offline", reason, download: undefined, seats: { total: a.seats.total, taken: null } })) });
function remember(owners: Owner[], starting: boolean): Owner[] {
  for (const o of owners) if (o.info) known[o.address] = { name: o.name, url: o.url, info: o.info };
  store.set(KNOWN, JSON.stringify(Object.fromEntries(Object.entries(known).slice(-20))));
  const all = owners.map((o) => (o.info || !known[o.address] ? o : { ...o, info: asleep(known[o.address].info) }));
  // the agents of this computer aren't in the registry unless they have a public address
  for (const [address, k] of Object.entries(known)) if (k.url === HERE && !all.some((o) => o.address === address) && !all.some((o) => o.here)) all.push({ address, ...k, here: false, listed: false, info: asleep(k.info, starting ? STARTING : undefined) });
  return all;
}

let state: Nodes = { loaded: false, starting: false, owners: [], error: null };
const watchers = new Set<() => void>();
const set = (s: Nodes) => {
  state = s;
  watchers.forEach((w) => w());
};

let listed: { at: number; rows: { address: string; name: string; url: string }[] } | null = null;
async function listings() {
  if (listed && Date.now() - listed.at < 60_000) return listed.rows;
  const rows = (await P.registry.agents(Role.Provider))
    .filter((a) => a.info.updatedAt >= JARI.since && /^https?:\/\/\S+$/.test(a.info.endpoint) && !PRIVATE.test(a.info.endpoint))
    .map((a) => ({ address: a.info.who, name: a.info.name, url: a.info.endpoint.replace(/\/$/, "") }));
  listed = { at: Date.now(), rows };
  return rows;
}
const ping = (url: string) =>
  nodeInfo(url, 5000).then(
    (i) => {
      if (url === HERE && (i as { starting?: true })?.starting) startingAt = Date.now();
      return i?.jari === 1 && i.market === P.market.id && Array.isArray(i.agents) ? i : null;
    },
    () => null,
  );
/** Between that answer and the first of the server itself, nothing answers for a few seconds. */
let startingAt = 0;
const STARTS_IN = 30_000;

let running: Promise<void> | null = null;
export function refreshNodes(): Promise<void> {
  // A disconnected visitor has learned nothing new about the owners.
  if (typeof navigator !== "undefined" && navigator.onLine === false && state.loaded) return Promise.resolve();
  running ??= (async () => {
    const here = HERE === "off" ? null : ping(HERE);
    // your own agents don't wait for the chain
    void here?.then((i) => {
      if (i && !state.loaded) set({ ...state, owners: [mine(i, state.owners.find((o) => o.address === i.owner))] });
    });
    let error: string | null = null;
    const rows = await listings().catch((e) => {
      error = (e as Error).message;
      return listed?.rows ?? [];
    });
    const asked = new Map<string, Promise<NodeInfo | null>>();
    if (here) asked.set(HERE, here);
    const owners = await Promise.all(
      rows.map(async (r): Promise<Owner> => {
        if (!asked.has(r.url)) asked.set(r.url, ping(r.url));
        const i = await asked.get(r.url)!;
        const same = i?.owner === r.address;
        return { ...r, listed: true, info: same ? i : null, here: same && r.url === HERE };
      }),
    );
    const me = await here;
    if (me && !owners.some((o) => o.address === me.owner && o.info)) {
      const at = owners.findIndex((o) => o.address === me.owner);
      if (at >= 0) owners.splice(at, 1);
      owners.unshift({ ...mine(me), listed: at >= 0 });
    }
    owners.sort((a, b) => Number(b.here) - Number(a.here) || Number(!!b.info) - Number(!!a.info));
    const starting = !me && Date.now() - startingAt < STARTS_IN;
    if (navigator.onLine === false && state.loaded) return;
    set({ loaded: true, starting, owners: remember(owners, starting), error });
  })().finally(() => (running = null));
  return running;
}
const mine = (i: NodeInfo, was?: Owner): Owner => ({ address: i.owner, name: i.name, url: HERE, here: true, listed: was?.listed ?? false, info: i });

const watch = (w: () => void) => (watchers.add(w), () => watchers.delete(w));
/** Run by Jari itself. Only the address this page was built with says so: `runByTeam` in the registry is what an owner writes about itself. The Foremen in our recorded goals had owners of their own, and those were us too. */
const RECORDED = new Set<string>(runs.filter((r) => r.data.kind === "jari-foreman").map((r) => r.data.tree.owner));
export const isOurs = (owner: string) => JARI.traders.includes(owner) || RECORDED.has(owner);
/** Is this owner in the public registry? null: it isn't read yet, or can't be. */
export const isListed = (n: Nodes, owner: string): boolean | null => (n.loaded ? n.owners.some((o) => o.address === owner && o.listed) || (n.error ? null : false) : null);
/** The same, for one place on a page. It only watches; `useNodes` is what asks again. */
export const useListed = (owner: string) => useSyncExternalStore(watch, () => isListed(state, owner));

export function useNodes(): Nodes {
  const s = useSyncExternalStore(watch, () => state);
  // faster while a model is arriving, slower otherwise, and not at all in a hidden tab
  const busy = s.starting || s.owners.some((o) => o.info?.agents.some((a) => a.state === "getting-model") || o.info?.setup);
  useEffect(() => {
    if (!state.loaded) void refreshNodes();
    window.addEventListener("online", refreshNodes);
    const t = setInterval(() => document.visibilityState === "visible" && void refreshNodes(), busy ? 1500 : 8000);
    return () => { clearInterval(t); window.removeEventListener("online", refreshNodes); };
  }, [busy]);
  return s;
}
/** The order of every list here, as on the traders' page: the agents Jari runs come first, everybody else's after them. */
export const oursFirst = (a: AgentRow, b: AgentRow) => Number(isOurs(b.owner.address)) - Number(isOurs(a.owner.address));
export const everyRow = (n: Nodes): AgentRow[] => n.owners.flatMap((owner) => (owner.info?.agents ?? []).map((card) => ({ owner, card }))).sort(oursFirst);
/** The ones that take questions. Trading agents have their own pages. */
export const rowsOf = (n: Nodes): AgentRow[] => everyRow(n).filter((r) => !r.card.trades);
/** Whose plan it is, if their server says so. */
export const rowOfPlan = (n: Nodes, plan: bigint, provider: string): AgentRow | null => everyRow(n).find((r) => r.owner.address === provider && r.card.plans.some((p) => p.id === String(plan))) ?? null;
/** Everyone whose plans might be shared. Of one owner's, the trading agents come first. */
export const anyRows = (n: Nodes): AgentRow[] => everyRow(n).sort((a, b) => oursFirst(a, b) || Number(Boolean(b.card.trades)) - Number(Boolean(a.card.trades)));
export const findAgent = (n: Nodes, owner: string, agent: string): AgentRow | null => everyRow(n).find((r) => r.owner.address === owner && r.card.id === agent) ?? null;
export const agentPath = (r: { owner: { address: string }; card: { id: string } }) => `/agents/${r.owner.address}/${r.card.id}`;
export const chatPath = (r: { owner: { address: string }; card: { id: string } }) => `/chat/${r.owner.address}/${r.card.id}`;
