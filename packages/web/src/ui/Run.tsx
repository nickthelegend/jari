/** One press that takes a few transactions: what it is doing, what went wrong, and that it can't be pressed twice. */
import { useEffect, useRef, useState } from "react";
import { errText } from "../data/chain";
import { Dropped } from "../data/purchase";
import { tooDear, type Step } from "../data/seat";
import { TxLink } from "./primitives";

type Job = (step: (s: Step) => void) => Promise<unknown>;
export interface Running {
  steps: Step[];
  busy: boolean;
  /** It has been at the same step for 20 seconds. */
  slow: boolean;
  /** Drops this try and starts it again. What was already sent is found by the new one (`Chain.once`), never sent twice. */
  again: () => void;
  error: string | null;
  /** Storing it costs more than testnet's faucet gives. */
  dear: boolean;
  setError: (e: string | null) => void;
  run: (job: Job) => Promise<void>;
}
export function useRun(): Running {
  const [steps, setSteps] = useState<Step[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dear, setDear] = useState(false);
  const [slow, setSlow] = useState(false);
  const now = useRef<{ job: Job } | null>(null);
  const run = async (job: Job) => {
    const mine = (now.current = { job });
    // a dropped try stops at its next step, before it could pay
    const step = (s: Step) => {
      if (now.current !== mine) throw new Dropped("A newer try has taken over");
      setSteps((x) => (x.some((y) => y.id === s.id) ? x.map((y) => (y.id === s.id ? s : y)) : [...x, s]));
    };
    setBusy(true);
    setError(null);
    setDear(false);
    setSteps([]);
    try {
      await job(step);
    } catch (e) {
      if (now.current !== mine) return;
      setError(errText(e));
      setDear(tooDear(e));
      setSteps((x) => x.map((s) => (s.ok === undefined ? { ...s, ok: false } : s)));
    }
    if (now.current === mine) setBusy(false);
  };
  useEffect(() => {
    setSlow(false);
    if (!busy) return;
    const t = setTimeout(() => setSlow(true), 20_000);
    return () => clearTimeout(t);
  }, [busy, steps]);
  return { steps, busy, slow, again: () => now.current && void run(now.current.job), error, dear, setError, run };
}

/** On the button itself while it works: the step it is at. That is in view wherever the button was pressed. */
export function Doing({ r, or }: { r: Running; or: string }) {
  const last = useRef(or);
  const on = [...r.steps].reverse().find((s) => s.ok === undefined);
  if (on) last.current = on.note;
  return (
    <>
      <i className="btn-spin" aria-hidden="true" />
      <span aria-live="polite">{last.current}</span>
    </>
  );
}
/** Brings something into view, once it is there. It glides, or jumps for people who asked for less motion. */
export function show(at: Element | null, block: "nearest" | "center"): void {
  // in new browsers scrollIntoView returns a promise, and an effect must not hand that on
  void at?.scrollIntoView({ block, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
}
/** What went wrong. On a phone its place can be below the edge or behind the tabs, so the page goes there. */
export function Wrong({ text }: { text: string | null }) {
  const at = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (text) show(at.current, "nearest");
  }, [text]);
  return text ? (
    <p ref={at} className="j-warn" role="alert">
      {text}
    </p>
  ) : null;
}
/** Who is being waited for, by the step it is at. */
const WHO: Record<string, string> = { wallet: "Stellar's faucet", xlm: "Stellar's faucet", usdc: "Stellar's exchange" };
/** A step that takes long: what it waits for, and a second try. */
export function Slow({ r }: { r: Running }) {
  const at = useRef<HTMLDivElement>(null);
  const on = r.busy && r.slow;
  useEffect(() => {
    if (on) show(at.current, "nearest");
  }, [on]);
  if (!on) return null;
  return (
    <div ref={at} className="j-warn j-held" role="status">
      <span>Still waiting for {WHO[r.steps.find((s) => s.ok === undefined)?.id ?? ""] ?? "Stellar"}. Trying again won't pay twice.</span>
      <button type="button" className="btn btn-outline" onClick={r.again}>
        Try again
      </button>
    </div>
  );
}
/** Under a button: the steps behind it with their transactions, and what went wrong. The running one is on the button. */
export function Progress({ r }: { r: Running }) {
  const past = r.steps.filter((s) => s.ok !== undefined);
  return (
    <>
      <Slow r={r} />
      {past.length ? (
        <ul className="j-steps">
          {past.map((s) => (
            <li key={s.id} data-state={s.ok ? "ok" : "no"}>
              {s.note}
              {s.hash ? <TxLink hash={s.hash} label="Stellar" /> : null}
            </li>
          ))}
        </ul>
      ) : null}
      <Wrong text={r.error} />
    </>
  );
}
