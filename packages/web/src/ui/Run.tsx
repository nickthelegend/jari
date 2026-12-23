/** One press that takes a few transactions: what it is doing, what went wrong, and that it can't be pressed twice. */
import { useEffect, useRef, useState } from "react";
import { errText } from "../data/chain";
import { tooDear, type Step } from "../data/seat";
import { TxLink } from "./primitives";

export interface Running {
  steps: Step[];
  step: (s: Step) => void;
  busy: boolean;
  error: string | null;
  /** Storing it costs more than testnet's faucet gives. */
  dear: boolean;
  setError: (e: string | null) => void;
  run: (job: () => Promise<unknown>) => Promise<void>;
}
export function useRun(): Running {
  const [steps, setSteps] = useState<Step[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dear, setDear] = useState(false);
  const step = (s: Step) => setSteps((x) => (x.some((y) => y.id === s.id) ? x.map((y) => (y.id === s.id ? s : y)) : [...x, s]));
  const run = async (job: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    setDear(false);
    setSteps([]);
    try {
      await job();
    } catch (e) {
      setError(errText(e));
      setDear(tooDear(e));
      setSteps((x) => x.map((s) => (s.ok === undefined ? { ...s, ok: false } : s)));
    }
    setBusy(false);
  };
  return { steps, step, busy, error, dear, setError, run };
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
/** Under a button: the steps behind it with their transactions, and what went wrong. The running one is on the button. */
export function Progress({ r }: { r: Running }) {
  const past = r.steps.filter((s) => s.ok !== undefined);
  return (
    <>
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
