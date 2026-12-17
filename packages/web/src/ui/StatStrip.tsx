/** Stat strip: hairline cells, mono caps label, light big value, unit, source line. Numbers tick up once on enter. */
import { useEffect, useState } from "react";
import { prefersReducedMotion, useInView } from "./primitives";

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

export function Ticker({ to, dp = 0, run }: { to: number; dp?: number; run: boolean }) {
  const [v, setV] = useState(run && !prefersReducedMotion() ? 0 : to);
  useEffect(() => {
    if (!run) return;
    if (prefersReducedMotion()) return setV(to);
    let raf = 0;
    const t0 = performance.now();
    const step = (t: number) => {
      const k = Math.min(1, (t - t0) / 640);
      const e = 1 - Math.pow(1 - k, 3);
      setV(to * e);
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [to, run]);
  return <>{v.toLocaleString("en-US", { minimumFractionDigits: dp, maximumFractionDigits: dp })}</>;
}

export function StatStrip({ stats, compact = false }: { stats: Stat[]; compact?: boolean }) {
  const [ref, seen] = useInView<HTMLDivElement>();
  return (
    <div ref={ref} className={`stat-strip ${compact ? "compact" : ""}`} style={{ ["--cells" as any]: stats.length }}>
      {stats.map((s) => (
        <div className="stat-cell" key={s.label}>
          <p className="label">{s.label}</p>
          <p className={`stat-value num ${s.tone ?? ""}`}>
            {s.error ? (
              <span className="stat-dash" title={s.error}>
                —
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
