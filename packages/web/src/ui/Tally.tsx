/** The village way of counting: one stroke per check, the fifth across the four. A failed one is a broken stroke. */
import { m as motion, useReducedMotion } from "motion/react";

const jitter = (i: number, k: number) => (((i * 7919 + k * 104729) % 17) - 8) / 8;
export function Tally({ passed, failed = 0, max = 60 }: { passed: number; failed?: number; max?: number }) {
  const reduce = useReducedMotion();
  const all = Math.min(passed + failed, max);
  const groups = Array.from({ length: Math.ceil(all / 5) }, (_, g) => Math.min(5, all - g * 5));
  return (
    <span className="tally" data-few={groups.length < 3 ? "" : undefined} role="img" aria-label={`${passed} passed, ${failed} failed`}>
      {groups.map((n, g) => (
        <svg key={g} viewBox="0 0 100 100" aria-hidden="true">
          {Array.from({ length: n }, (_, k) => {
            const i = g * 5 + k;
            const j = (a: number) => jitter(i, a) * 2.2;
            const d = k === 4 ? `M4 ${74 + j(1)} L96 ${24 + j(2)}` : `M${17 + k * 22 + j(1)} ${10 + j(2)} L${17 + k * 22 + j(3)} ${90 + j(4)}`;
            const no = i >= passed;
            return (
              <motion.path
                key={k}
                d={d}
                className={no ? "tally-no" : undefined}
                initial={reduce ? false : no ? { opacity: 0 } : { pathLength: 0, opacity: 0 }}
                animate={no ? { opacity: 1 } : { pathLength: 1, opacity: 1 }}
                transition={{ duration: 0.16, delay: 0.15 + Math.min(i, 30) * 0.05, opacity: { duration: 0.01, delay: 0.15 + Math.min(i, 30) * 0.05 } }}
              />
            );
          })}
        </svg>
      ))}
    </span>
  );
}
