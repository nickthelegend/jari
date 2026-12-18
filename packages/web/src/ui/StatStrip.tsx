/** Stat strip: enamel cells, mono label, big tabular value, unit, source line. Numbers count up from 0 once on first view (real values only). */
import { useEffect, useRef } from "react";
import { useInView as useMotionInView, useReducedMotion } from "motion/react";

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
  // Counts up once to the real figure (640 ms, ease-out); shows it at once under reduced motion.
  const reduce = useReducedMotion();
  const ref = useRef<HTMLSpanElement>(null);
  const fmt = (v: number) => v.toLocaleString("en-US", { minimumFractionDigits: dp, maximumFractionDigits: dp });
  useEffect(() => {
    const el = ref.current;
    if (!el || !run) return;
    if (reduce) return void (el.textContent = fmt(to));
    let raf = 0;
    const t0 = performance.now();
    const tick = (now: number) => {
      const p = Math.min(1, (now - t0) / 640);
      el.textContent = fmt(to * (1 - Math.pow(1 - p, 3)));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [to, run, reduce, dp]);
  return <span ref={ref}>{reduce ? fmt(to) : fmt(0)}</span>;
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
