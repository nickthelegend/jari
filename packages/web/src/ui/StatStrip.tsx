/** Stat strip: enamel cells, mono label, big tabular value, unit, source line. Numbers count up from 0 once on first view (real values only). */
import { useEffect } from "react";
import { animate, motion, useInView as useMotionInView, useMotionValue, useReducedMotion, useTransform } from "motion/react";
import { useRef } from "react";

export interface Stat {
  label: string;
  /** null = still loading; NaN-free number or a preformatted string */
  value: number | string | null;
  unit?: string;
  source: string;
  dp?: number;
  tone?: "kaki" | "cobalt" | "pass" | "fail";
  error?: string;
}

/** Counts 0 → `to` in 640ms when `run` turns true; writes the text through a motion value, no React re-render per frame. */
export function Ticker({ to, dp = 0, run }: { to: number; dp?: number; run: boolean }) {
  const reduce = useReducedMotion();
  const mv = useMotionValue(reduce ? to : 0);
  const text = useTransform(mv, (v) => v.toLocaleString("en-US", { minimumFractionDigits: dp, maximumFractionDigits: dp }));
  useEffect(() => {
    if (!run) return;
    if (reduce) return void mv.set(to);
    const c = animate(mv, to, { duration: 0.64, ease: [0.22, 1, 0.36, 1] });
    return () => c.stop();
  }, [to, run, reduce, mv]);
  return <motion.span>{text}</motion.span>;
}

export function StatStrip({ stats, compact = false }: { stats: Stat[]; compact?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const seen = useMotionInView(ref, { once: true, margin: "0px 0px -8% 0px" });
  return (
    <div ref={ref} className={`stat-strip ${compact ? "compact" : ""}`} style={{ ["--cells" as any]: stats.length }}>
      {stats.map((s) => (
        <div className="stat-cell" key={s.label}>
          <p className="label">{s.label}</p>
          <p className={`stat-value num ${s.tone === "fail" ? "stat-refused" : ""}`}>
            {s.error ? (
              <span className="stat-dash" title={s.error}>
                n/a
              </span>
            ) : s.value === null ? (
              <span className="skeleton stat-skel" aria-label="loading" />
            ) : typeof s.value === "number" ? (
              <Ticker to={s.value} dp={s.dp ?? 0} run={seen} />
            ) : (
              s.value
            )}
            {s.unit && !s.error ? <span className="unit">{s.unit}</span> : null}
          </p>
          <p className={`stat-source mono ${s.error ? "fail" : ""}`}>{s.error ? `read failed: ${s.error.slice(0, 80)}` : s.source}</p>
        </div>
      ))}
    </div>
  );
}
