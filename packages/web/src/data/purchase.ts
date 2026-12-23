/**
 * One thing that is being paid for, however often it is pressed.
 *
 * A second try can start while the first is still on its way, or after nobody could say what became of it. So the page keeps
 * what was being bought: the terms from the first press, and the result as soon as there is one. Every later try joins. It is
 * over when a try that is still on the screen has shown the result; the next press after that buys anew.
 * (`Chain.once` in the SDK does the same for one call. It can't know that two calls with different terms mean one purchase.)
 */
import { JariError } from "@jari/sdk";

/** What a try hears at its next step when a newer one has taken over. It says nothing about a payment. */
export class Dropped extends Error {}

interface Purchase<T, R> {
  terms: T;
  tries: number;
  /** Tries that may have sent something. */
  paying: Set<Promise<R>>;
  /** The last word about a payment that was sent and not seen. It counts until the ledger says more. */
  unsure?: JariError;
  paid?: R;
}
const purchases = new Map<string, Purchase<any, any>>();

export interface Buying<T, R> {
  /** What makes two payments different although they look the same, like the end of a split or the key of a limit. */
  terms?: () => T;
  /** Before money moves: a wallet that can pay, an agent that is online. It may find that this was paid already. */
  ready?: () => Promise<R | void>;
  /** Says its step first: that throws in a try that was dropped, and so nothing is sent. */
  pay: (terms: T) => Promise<R>;
  /** Shows the result. It throws in a dropped try, and the result waits for the next one. */
  show: (r: R) => void;
}
export async function buy<T, R>(what: string, o: Buying<T, R>): Promise<R> {
  const p: Purchase<T, R> = purchases.get(what) ?? { terms: o.terms?.() as T, tries: 0, paying: new Set() };
  purchases.set(what, p);
  p.tries++;
  try {
    // while another try is paying there is nothing to get ready, only its result to wait for
    if (!p.paid && !p.paying.size)
      try {
        const had = await o.ready?.();
        if (had) p.paid ??= had;
      } catch (e) {
        // another try may be paying by now. This one only waits for its result, and never sends anything itself
        while (!p.paid && p.paying.size) await Promise.allSettled(p.paying);
        if (!p.paid) throw p.unsure ?? e;
      }
    if (!p.paid) {
      const going = o.pay(p.terms);
      p.paying.add(going);
      try {
        const got = await going;
        p.paid ??= got;
      } catch (e) {
        if (e instanceof JariError && e.detail.unsure) p.unsure = e;
        else if (p.paying.size === 1 && !(e instanceof Dropped)) p.unsure = undefined;
        if (!p.paid) throw e;
      } finally {
        p.paying.delete(going);
      }
    }
    const paid = p.paid as R;
    o.show(paid);
    if (purchases.get(what) === p) purchases.delete(what);
    return paid;
  } finally {
    if (--p.tries === 0 && !p.paid && !p.unsure && purchases.get(what) === p) purchases.delete(what);
  }
}
