/** One press that takes a few transactions: what it is doing, what went wrong, and that it can't be pressed twice. */
import { useState } from "react";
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

export const Steps = ({ steps }: { steps: Step[] }) => (
  <ul className="j-steps" aria-live="polite">
    {steps.map((s) => (
      <li key={s.id} data-state={s.ok === undefined ? "on" : s.ok ? "ok" : "no"}>
        {s.note}
        {s.hash ? <TxLink hash={s.hash} label="Stellar" /> : null}
      </li>
    ))}
  </ul>
);
/** Under a button: its steps, and what went wrong. */
export const Progress = ({ r }: { r: Running }) => (
  <>
    {r.steps.length ? <Steps steps={r.steps} /> : null}
    {r.error ? (
      <p className="j-warn" role="alert">
        {r.error}
      </p>
    ) : null}
  </>
);
