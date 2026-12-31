/** A call that is still running, for whoever rented it: Reflector's prices since it started, and what it is worth now by the contract's own sum. */
import { useEffect, useState } from "react";
import { marksBetween, outcome, type CallMessage, type Coin, type PriceMark } from "@jari/sdk";
import { P } from "./chain";
import { store } from "./local";
import { D } from "./recorded";
import { nowSecs } from "./seat";
import { keepReading } from "./traders";

const seen = new Map<string, PriceMark[]>();
export const worth = (c: Pick<CallMessage, "size" | "up">, marks: PriceMark[]) => (marks.length ? (Number(outcome(BigInt(c.size), c.up, marks[0].price, marks.at(-1)!.price)) / Number(c.size)) * 100 : null);

/** What to show of a call now. Once it is over only the price at its end counts: an earlier one would stand there as a result it isn't. */
export function standing(c: Pick<CallMessage, "size" | "up" | "endsAt">, marks: PriceMark[], now: number): { price: bigint | null; pct: number | null } {
  const last = marks.at(-1);
  return !last || (now >= c.endsAt && last.at !== c.endsAt) ? { price: null, pct: null } : { price: last.price, pct: worth(c, marks) };
}

/** Oldest first. The first one is the price it started at; empty until Reflector has written that. */
export function useMarks(c: CallMessage): PriceMark[] {
  const key = `${c.coin}/${c.startsAt}/${c.endsAt}`;
  const [marks, set] = useState(seen.get(key) ?? []);
  useEffect(() => {
    const look = async () => {
      const have = seen.get(key) ?? [];
      const newest = have.at(-1)?.at ?? c.startsAt - 300;
      if (nowSecs() < newest + 300 || newest >= c.endsAt) return; // nothing new can be there yet
      const got = await marksBetween(P.chain, D.contracts.record.feed, c.coin as Coin, c.startsAt, c.endsAt, have).catch(() => have);
      // a sum that starts at another price than the contract's would be a wrong one
      if (got[0]?.at !== c.startsAt) return;
      seen.set(key, got);
      set(got);
    };
    void look();
    // the first price comes a little after the call has begun, and whoever has just paid is waiting for it
    let n = 0;
    const t = setInterval(() => document.visibilityState === "visible" && (n++ % 3 === 0 || !seen.has(key)) && void look(), 5_000);
    return () => clearInterval(t);
    // the call is described by its key
  }, [key]);
  return marks;
}

// ---------------------------------------------------------------- a notice for the next call
/** Chrome on Android shows notices from a service worker only, and Jari has none. */
const POSSIBLE = typeof Notification !== "undefined" && !(typeof navigator !== "undefined" && /Android/i.test(navigator.userAgent));
/**
 * The browser says when the next call is there, after the renter asks for it, for this rental, and while the agent's page is open in some
 * tab. It doesn't say which coin: a notice also shows on a locked or a shared screen. Kept as "<rental>:<the last call that was told>".
 */
export function useNotices(agent: { id: string; name: string }, rental: string, newest: number, mine: Map<number, CallMessage>) {
  const KEY = `jari.notices/${agent.id}`;
  const [told, setTold] = useState<number | null>(() => {
    const [of, last] = (store.get(KEY) ?? "").split(":");
    return POSSIBLE && Notification.permission === "granted" && of === rental ? Number(last) : null;
  });
  const [blocked, setBlocked] = useState(false);
  const keep = (n: number | null) => {
    store.set(KEY, n === null ? "" : `${rental}:${n}`);
    setTold(n);
  };
  const on = told !== null;
  useEffect(() => {
    keepReading(on);
    return () => keepReading(false);
  }, [on]);
  const next = told === null ? undefined : [...mine.values()].filter((m) => m.index > told).sort((a, b) => a.index - b.index)[0];
  useEffect(() => {
    if (!next) return;
    keep(next.index);
    if (document.hasFocus()) return; // it has just appeared before their eyes
    const n = new Notification(`${agent.name} has a new call`, { body: "Only renters can open it.", tag: `${KEY}/${next.index}`, icon: "/icon-192.png" });
    n.onclick = () => (window.focus(), n.close());
  }, [next?.index]);
  const toggle = async () => {
    if (on) return keep(null);
    const yes = (await Notification.requestPermission()) === "granted";
    setBlocked(!yes);
    if (yes) keep(newest);
  };
  return { possible: POSSIBLE, on, blocked, toggle };
}
