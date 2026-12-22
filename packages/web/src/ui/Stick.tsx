/**
 * A split tally stick: the old way two people kept one account. The dark piece is what the swap
 * had to beat, the pale piece is the trader's extra, the hatched piece is the solver's cut of it.
 * Every length is to scale, and each notch is the same amount.
 */
import { m as motion, useReducedMotion } from "motion/react";

export const shares = (ref: bigint, trader: bigint, solver: bigint) => {
  const all = Number(ref + trader + solver) || 1;
  return [ref, trader, solver].map((v) => (Number(v) / all) * 100) as [number, number, number];
};
/** A round step that gives between about 15 and 40 notches. */
const step = (total: number) => {
  const p = 10 ** Math.floor(Math.log10(total / 15));
  return [1, 2, 5, 10].map((k) => k * p).find((s) => total / s <= 40)!;
};

export function Stick({ parts, total, label }: { parts: [number, number, number]; total: number; label: string }) {
  const reduce = useReducedMotion();
  return (
    <span className="stk" role="img" aria-label={label} style={{ "--notch": `${(step(total) / total) * 100}%` } as React.CSSProperties}>
      {(["had", "you", "cut"] as const).map((k, i) =>
        parts[i] > 0 ? (
          <motion.i
            key={k}
            className={`stk-${k}`}
            style={{ flexGrow: parts[i] }}
            initial={reduce ? false : { x: i ? 60 * i : 0, opacity: i ? 0 : 1 }}
            animate={{ x: 0, opacity: 1 }}
            transition={{ type: "spring", stiffness: 170, damping: 19, delay: 0.15 * i }}
          />
        ) : null,
      )}
    </span>
  );
}
