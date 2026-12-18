/** Designed empty, loading, error and Setup-required states, each with its own 3D object. Errors are shown verbatim. */
import type { ReactNode } from "react";

export type StateArt =
  | "empty-market"
  | "empty-jobs"
  | "empty-swap"
  | "empty-bids"
  | "empty-solvers"
  | "empty-plans"
  | "empty-budget"
  | "empty-proof"
  | "empty-chat"
  | "not-found"
  | "state-error"
  | "state-setup"
  | "state-done";

export function EmptyState({ art = "empty-jobs", title, children, action }: { art?: StateArt; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="state state-empty">
      <img className="state-art" src={`/art/${art}.webp`} alt="" width={148} height={148} loading="lazy" decoding="async" />
      <div className="state-body">
        <h3 className="h3">{title}</h3>
        {children ? <div className="muted small">{children}</div> : null}
        {action ? <div className="state-action">{action}</div> : null}
      </div>
    </div>
  );
}

export function LoadingRows({ rows = 4, label = "Reading testnet…", height = 56 }: { rows?: number; label?: string; height?: number }) {
  return (
    <div className="state-loading" role="status" aria-live="polite">
      <span className="sr-only">{label}</span>
      <p className="label loading-label">
        <span className="pulse-dot" aria-hidden="true" />
        {label}
      </p>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="skeleton" style={{ height, opacity: 1 - i * 0.12 }} />
      ))}
    </div>
  );
}

export function ErrorState({ title = "Read failed", error, retry, source = "Soroban RPC" }: { title?: string; error: string; retry?: () => void; source?: string }) {
  return (
    <div className="state state-error" role="alert">
      <img className="state-art" src="/art/state-error.webp" alt="" width={148} height={148} loading="lazy" decoding="async" />
      <div className="state-body">
        <p className="label">{source} error</p>
        <h3 className="h3">{title}</h3>
        <pre className="mono err-text break">{error}</pre>
        {retry ? (
          <button type="button" className="btn btn-outline btn-sm" onClick={retry}>
            Retry
          </button>
        ) : null}
      </div>
    </div>
  );
}

export function SetupRequired({ what, env, command, children, compact = false }: { what: string; env?: string; command?: string; children?: ReactNode; compact?: boolean }) {
  return (
    <div className={`state state-setup ${compact ? "compact" : ""}`}>
      <img className="state-art" src="/art/state-setup.webp" alt="" width={148} height={148} loading="lazy" decoding="async" />
      <div className="state-body">
        <p className="label">Setup required</p>
        <h3 className={compact ? "setup-title" : "h3"}>{what}</h3>
        {env ? (
          <p className="small muted">
            Needs <code className="kbd">{env}</code> in the gitignored <code className="kbd">.env</code>. Nothing here is simulated in its place.
          </p>
        ) : null}
        {command ? (
          <pre className="cmd mono">
            <span aria-hidden="true">$ </span>
            {command}
          </pre>
        ) : null}
        {children}
      </div>
    </div>
  );
}
