/**
 * Trading agents. Their records come from the chain, whoever runs them and whether or not they are online. What only a
 * renter sees comes from the owner's server, and is checked against the seal on chain before it is shown.
 */
import { StrKey } from "@stellar/stellar-sdk";
import { useEffect, useSyncExternalStore } from "react";
import { AskError, agentsOf, foldEvents, matchesSeal, newCalls, payRef, readCalls, recallCalls, savedRecord, seeCalls, toCalls, wholeFrom, type AgentRecord, type AgentRef, type Call, type CallMessage, type RentWith, type SavedEvent } from "@jari/sdk";
import { JARI, P, errText } from "./chain";
import { store } from "./local";
import { findAgent, isListed, isOurs, useNodes, type AgentRow } from "./nodes";
import { reads, useGains } from "./gain";
import { nowSecs, seatWith, useSeat, wallet } from "./seat";

export interface List {
  calls: Call[];
  /** Does the list add up to the hash on chain? null: the public server may still be a few seconds behind. */
  proven: boolean | null;
  why: Record<number, string>;
}
export interface Trader {
  ref: AgentRef;
  /** The agent's folder name, and its name on chain. */
  id: string;
  /** What people read. */
  name: string;
  record: AgentRecord;
  /** The owner had another one with this name before. */
  again: boolean;
  /** Its owner's server knows it. */
  row: AgentRow | null;
  /** Its owner is in the public registry. null: not known, the registry isn't read yet or can't be. */
  listed: boolean | null;
  ours: boolean;
}
interface State {
  owners: Record<string, AgentRecord[]>;
  lists: Record<string, List>;
  /** What this browser's wallet may see, by agent. */
  rented: Record<string, CallMessage[]>;
  error: string | null;
}
let state: State = { owners: {}, lists: {}, rented: {}, error: null };
const watchers = new Set<() => void>();
const set = (p: Partial<State>) => {
  state = { ...state, ...p };
  watchers.forEach((w) => w());
};
const useTraderState = () => useSyncExternalStore((w) => (watchers.add(w), () => watchers.delete(w)), () => state);

const CONTRACT = P.record!.id;
const refKey = (r: AgentRef) => `${r.contract}/${r.owner}/${r.n}`;

// ---------------------------------------------------------------- the calls behind a record
export const KEEP = "jari.record.v1/";
const events = new Map<string, SavedEvent[]>();
const kept = (ref: AgentRef): SavedEvent[] => {
  const k = refKey(ref);
  if (!events.has(k)) {
    try {
      events.set(k, JSON.parse(store.get(KEEP + k) ?? "[]") as SavedEvent[]);
    } catch {
      events.set(k, []);
    }
  }
  return events.get(k)!;
};
/** Our own records' events come with the page (`pnpm record:save`). They are believed no more than any other copy: the hash decides. */
const shipped = new Map<string, Promise<SavedEvent[]>>();
const copyOf = (a: AgentRecord): Promise<SavedEvent[]> => {
  if (!isOurs(a.owner)) return Promise.resolve([]);
  if (!shipped.has(a.name)) shipped.set(a.name, fetch(`/records/${a.name}.json`).then((r) => r.json()).then((x: { events: SavedEvent[] }) => x.events).catch(() => []));
  return shipped.get(a.name)!;
};
/** A list that doesn't add up right after a new call is one the public server hasn't caught up with yet. */
const PATIENCE = 60;
const doubted = new Map<string, number>();
/** When the missing calls were last looked for in transactions, in vain: that is not done at every look. */
const inVain = new Map<string, number>();
const reading = new Set<string>();
/** Whose reasons have been fetched, and up to which event: the chain knows what was called, only the owner's server knows why. */
const reasons = new Map<string, string>();

export const listOf = (r: AgentRef): List | null => state.lists[refKey(r)] ?? null;
export async function readList(a: AgentRecord, url: string | null) {
  const k = refKey(a);
  if (reading.has(k)) return;
  reading.add(k);
  try {
    let was = state.lists[k];
    const mine = kept(a);
    const whole = was && foldEvents(mine) === a.chain;
    // the first look is often without the server: its address comes from the registry, a moment later
    const asked = `${url} ${a.chain}`;
    // a call can be missed without anything new on chain: nobody opened it in time, and nobody has posted that yet
    if (whole && was.calls.filter((c) => c.state === "missed" && !c.closeTx).length !== a.unposted) set({ lists: { ...state.lists, [k]: (was = { ...was, calls: toCalls(mine, nowSecs()).reverse() }) } });
    if (whole && (!url || reasons.get(k) === asked)) return;
    const saved = url ? await savedRecord(url, a.name).catch(() => null) : null;
    // a server that is itself an event behind doesn't have the newest reason yet, and is asked again
    if (saved && saved.events.length >= mine.length) reasons.set(k, asked);
    if (whole) {
      if (saved) set({ lists: { ...state.lists, [k]: { ...was, why: { ...was.why, ...saved.why } } } });
      return;
    }
    // public servers drop events after about a week, so the longest copy there is comes first
    const from = [mine, saved?.events ?? [], await copyOf(a)].reduce((x, y) => (y.length > x.length ? y : x));
    const read = nowSecs() - (inVain.get(k) ?? 0) < 300 ? readCalls : recallCalls;
    const got = foldEvents(from) === a.chain ? { calls: toCalls(from, nowSecs()).reverse(), proven: true, events: from } : await read(P.chain, a, from).catch(() => (inVain.set(k, nowSecs()), readCalls(P.chain, a, from)));
    if (!got.proven && read === recallCalls && !wholeFrom(got.calls)) inVain.set(k, nowSecs());
    if (got.proven) {
      doubted.delete(k);
      events.set(k, got.events);
      store.set(KEEP + k, JSON.stringify(got.events));
    } else if (!doubted.has(k)) doubted.set(k, nowSecs());
    set({ lists: { ...state.lists, [k]: { calls: got.calls, proven: got.proven || (nowSecs() - doubted.get(k)! > PATIENCE ? false : null), why: { ...was?.why, ...saved?.why } } } });
  } finally {
    reading.delete(k);
  }
}

const busy = new Map<string, Promise<void>>();
/** Every agent of one owner. The stopped ones too: the contract doesn't let anyone take one out. */
function readOwner(owner: string): Promise<void> {
  const run = busy.get(owner) ?? agentsOf(P.chain, CONTRACT, owner).then(
    (all) => set({ owners: { ...state.owners, [owner]: all }, error: null }),
    (e) => set({ error: errText(e) }),
  ).finally(() => busy.delete(owner));
  busy.set(owner, run);
  return run;
}
/** Set while a renter waits for a notice: then this page keeps looking behind other tabs too. */
let behind = false;
export const keepReading = (on: boolean) => void (behind = on);
/** Runs now and then again while the page is in front. */
function useEvery(ms: number, job: () => unknown, key: string) {
  useEffect(() => {
    if (!key) return;
    void job();
    const t = setInterval(() => (behind || document.visibilityState === "visible") && void job(), ms);
    return () => clearInterval(t);
    // the job is described by its key
  }, [key, ms]);
}

/** Our agent that no rule stands in for comes first: an AI picks its calls, so they can't be worked out from the outside. */
export const leads = (owner: string, id: string) => isOurs(owner) && id === "hunch";
/** What it is called, if this page has read its owner's agents. */
export const nameAt = (r: Pick<AgentRef, "owner" | "n">) => {
  const a = state.owners[r.owner]?.find((x) => x.n === r.n);
  return a ? title(a.name) : `Agent ${r.n + 1}`;
};
const title = (id: string) => id.charAt(0).toUpperCase() + id.slice(1);
export const isTrader = (r: AgentRow) => Boolean(r.card.trades);
/** An owner can start a second agent under a name they used before. It gets its number, so neither hides the other. */
export const traderPath = (t: Pick<Trader, "ref" | "id" | "again">) => `/traders/${t.ref.owner}/${t.id}${t.again ? `~${t.ref.n}` : ""}`;

/**
 * All trading agents this page can find: our own, and those of every owner in the registry who has one. `named` is an owner from a
 * link: the chain keeps a record whether its owner is listed or not, so a link to it always opens.
 */
export function useTraders(named = ""): { traders: Trader[]; loaded: boolean; error: string | null } {
  const n = useNodes();
  const s = useTraderState();
  const real = StrKey.isValidEd25519PublicKey(named);
  const owners = [...new Set([...JARI.traders, ...n.owners.filter((o) => o.info?.agents.some((a) => a.trades)).map((o) => o.address), ...(real ? [named] : [])])];
  useEvery(15_000, () => owners.forEach(readOwner), owners.join());
  const traders = owners.flatMap((owner) =>
    (s.owners[owner] ?? []).map((record, _, all): Trader => {
      const known = findAgent(n, owner, record.name);
      const first = all.find((x) => x.name === record.name)!.n;
      const row = (known?.card.trades?.record?.n ?? first) === record.n ? known : null;
      return { ref: { contract: CONTRACT, owner, n: record.n }, id: record.name, again: first !== record.n, name: row?.card.name ?? title(record.name), record, row, listed: isListed(n, owner), ours: isOurs(owner) };
    }),
  );
  traders.sort((a, b) => Number(leads(b.ref.owner, b.id)) - Number(leads(a.ref.owner, a.id)));
  return { traders, loaded: (real ? Boolean(s.owners[named]) : owners.some((o) => s.owners[o])) || Boolean(s.error), error: s.error };
}
export function useCalls(t: Trader | null): List | null {
  const s = useTraderState();
  const key = t ? refKey(t.ref) : "";
  const url = t?.row?.owner.info ? t.row.owner.url : null;
  useEvery(15_000, () => t && readList(t.record, url), t ? `${key} ${t.record.chain} ${t.record.unposted} ${url}` : "");
  return s.lists[key] ?? null;
}

/** The lists that are here already, for curves that stand side by side. Each tile reads its own. */
export function useLists(traders: Trader[]): (List | null)[] {
  const s = useTraderState();
  return traders.map((t) => s.lists[refKey(t.ref)] ?? null);
}

// ---------------------------------------------------------------- what a renter sees
const keys = new Map<string, string>();
const NOBODY = { owner: "", n: 0 };
/** The sealed calls of an agent this wallet rents, only those that match the seal on chain. Empty for everyone else. */
export function useRented(t: Trader | null): Map<number, CallMessage> {
  const s = useTraderState();
  const seat = useSeat();
  const row = t?.row ?? null;
  const sub = row && seatWith(seat, row);
  const id = t ? refKey(t.ref) : "";
  const gains = useGains(t?.ref ?? NOBODY).filter((m) => reads(m));
  const pays: RentWith[] = [...(sub ? [{ sub: String(sub.id) }] : []), ...gains.map(({ rental: { who, k } }) => ({ gain: { who, k } }))];
  const live = row?.owner.info && row.card.reason !== "Its computer is off" ? pays.map(payRef).join() : "";
  useEvery(
    8000,
    async () => {
      const seen = new Map((state.rented[id] ?? []).map((m) => [m.index, m]));
      for (const pay of pays) {
        const at = `${id}/${payRef(pay)}`;
        const sign = () => seeCalls({ url: row!.owner.url, info: row!.owner.info!, agent: t!.id, ...pay, key: wallet() });
        try {
          const old = keys.get(at);
          const got = old ? await newCalls(row!.owner.url, old).catch((e) => (e instanceof AskError && e.code === "sign_again" ? sign() : Promise.reject(e))) : await sign();
          keys.set(at, got.key);
          for (const m of got.calls) seen.set(m.index, m);
        } catch {
          /* its server is away for a moment: what was seen stays */
        }
      }
      set({ rented: { ...state.rented, [id]: [...seen.values()] } });
    },
    live && `${id}/${live}`,
  );
  const out = new Map<number, CallMessage>();
  if (!t || !pays.length) return out;
  for (const m of s.rented[id] ?? []) {
    const on = t.record.open.find((c) => c.index === m.index);
    if (on && matchesSeal(m, t.ref, on)) out.set(m.index, m);
  }
  return out;
}

export const utcReasons = (t: Trader) => t.ours && (t.id === "hunch" || t.id === "laggard");
