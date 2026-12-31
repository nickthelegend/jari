/**
 * One piece of work for up to five agents, from this browser: what `give_work` does for an AI (packages/cli/src/work.ts).
 * One limit for all of it, a part of it for each agent, set on Stellar one after the other. Then all of them work at once,
 * each is paid for what arrived, and the rest comes back. What came of it is kept in this browser.
 */
import { useSyncExternalStore } from "react";
import { fromUnits, toUnits, type Ending } from "@jari/sdk";
import { Dropped } from "./purchase";
import { pageOf } from "./paymentPage";
import { errText } from "./chain";
import { store } from "./local";
import { anyRows, type AgentRow, type Nodes } from "./nodes";
import { askOn, chatKey, limitOf, setLimit, takeBack, type Step } from "./seat";

export const MOST = 5;
export const TEAM_LIMITS = ["0.10", "0.25", "0.50", "1.00"] as const;
type State = "waiting" | "paying" | "working" | "settling" | "done" | "limit" | "failed";
export const answerState = (ending: Ending) => ending === "finished" ? "done" : ending === "limit" ? "limit" : "failed";
export interface Part {
  owner: string;
  agent: string;
  name: string;
  /** What it was asked. */
  task: string;
  state: State;
  text: string;
  words?: number;
  ending?: Ending;
  hires?: boolean;
  channel?: string;
  limitTx?: string;
  settleTx?: string;
  /** Contract units. */
  most: string;
  paid?: string;
  back?: string;
  error?: string;
}
export interface Team {
  id: string;
  at: number;
  limit: string;
  parts: Part[];
  over: boolean;
}

const KEY = "jari.team.v1";
function read(): Team[] {
  try {
    const v = JSON.parse(store.get(KEY) ?? "[]") as Team[];
    // the page was closed in the middle: what had arrived is here, and the limit can still be taken back
    return Array.isArray(v) ? v.map((t) => (t.over ? t : { ...t, over: true, parts: t.parts.map((p) => (p.state === "done" || p.state === "limit" || p.state === "failed" ? p : { ...p, state: "failed" as const, error: "This page was closed while it worked." })) })) : [];
  } catch {
    return [];
  }
}
let teams = read();
const watchers = new Set<() => void>();
const save = () => store.set(KEY, JSON.stringify(teams.slice(0, 12)));
function patch(id: string, f: (t: Team) => Team) {
  teams = teams.map((t) => (t.id === id ? f(t) : t));
  watchers.forEach((w) => w());
}
const patchPart = (id: string, i: number, p: Partial<Part>) => patch(id, (t) => ({ ...t, parts: t.parts.map((x, j) => (j === i ? { ...x, ...p } : x)) }));
export const useTeams = () => useSyncExternalStore((w) => (watchers.add(w), () => watchers.delete(w)), () => teams);

/** Everybody gets the same share of the limit. */
export const shareOf = (limit: string, of: number) => fromUnits(toUnits(limit) / BigInt(Math.max(1, of)));
export const canJoin = (n: Nodes) => anyRows(n).filter((r) => !r.card.trades && !r.card.runs && r.card.state === "online");

export interface Asked {
  row: AgentRow;
  task: string;
}
async function settle(id: string, i: number, channel: string) {
  await takeBack(channel);
  const closed = limitOf(channel)?.closed;
  patchPart(id, i, { paid: closed?.paid, back: closed?.back, settleTx: closed?.hash });
}
/** An owner's server writes two answers at a time for one visitor and turns a third away, so it waits here. */
const AT_ONCE = 2;
const writing = new Map<string, { n: number; next: (() => void)[] }>();
export async function place(url: string): Promise<() => void> {
  const at = writing.get(url) ?? { n: 0, next: [] };
  writing.set(url, at);
  if (at.n >= AT_ONCE) await new Promise<void>((go) => at.next.push(go));
  else at.n++;
  // its server counts an answer until a moment after the last word
  return () => void setTimeout(() => (at.next.length ? at.next.shift()!() : at.n--), 300);
}
/** Show the work as soon as it starts. Keep the page guard until every part stops. */
export async function giveWork(limit: string, asked: Asked[], step: (s: Step) => void, ready: (id: string) => void): Promise<void> {
  const page = pageOf(step);
  const id = `${Date.now()}`;
  const share = shareOf(limit, asked.length);
  const team: Team = { id, at: Date.now() / 1000, limit, over: false, parts: asked.map(({ row, task }) => ({ owner: row.owner.address, agent: row.card.id, name: row.card.name, hires: !!row.card.hires, task, state: "waiting", text: "", most: String(toUnits(share)) })) };
  const busy: Promise<void>[] = [];
  for (const [i, { row, task }] of asked.entries()) {
    try {
      if (i) patchPart(id, i, { state: "paying" });
      page?.check();
      const l = await setLimit(row, share, step);
      if (!i) {
        // the first one is paid: from here on the work is there, whatever happens to this page
        teams = [{ ...team, parts: team.parts.map((p, j) => (j ? p : { ...p, channel: l.channel, limitTx: l.openTx })) }, ...teams];
        save();
        ready(id);
      }
      patchPart(id, i, { state: "waiting", channel: l.channel, limitTx: l.openTx });
      save();
      busy.push(
        (async () => {
          try {
            const free = await place(row.owner.url);
            patchPart(id, i, { state: "working" });
            const { text, receipt } = await askOn(row, l, task, (t) => patchPart(id, i, { text: t }), page?.signal).finally(free);
            page?.check();
            patchPart(id, i, { text, words: receipt.words, ending: receipt.ending, state: "settling" });
            await settle(id, i, l.channel);
            patchPart(id, i, { state: answerState(receipt.ending) });
          } catch (e) {
            patchPart(id, i, { state: "failed", error: e instanceof Dropped || page?.signal.aborted ? "Work interrupted." : errText(e) });
            // what arrived is paid, and the rest comes back. If that fails too, the button stays
            if (!page?.signal.aborted) await settle(id, i, l.channel).catch(() => {});
          }
          save();
        })(),
      );
    } catch (e) {
      if (!i) throw e;
      patchPart(id, i, { state: "failed", error: e instanceof Dropped || page?.signal.aborted ? "Work interrupted." : errText(e) });
    }
  }
  await Promise.all(busy);
  patch(id, (t) => ({ ...t, over: true }));
  save();
}
/** For a part whose page was closed, or whose owner didn't answer. */
export async function settleLate(id: string, i: number) {
  const p = teams.find((t) => t.id === id)?.parts[i];
  if (!p?.channel) return;
  await settle(id, i, p.channel);
  save();
}
/** Read settlements even if we missed the owner's response. Never restart work. */
export function reconcileTeams() {
  for (const t of teams) t.parts.forEach((p, i) => {
    const closed = p.channel && limitOf(p.channel)?.closed;
    if (closed && p.paid === undefined) patchPart(t.id, i, { paid: closed.paid, back: closed.back, settleTx: closed.hash });
  });
  save();
}
export { chatKey };
