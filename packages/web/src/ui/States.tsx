/** Designed empty, loading, error and Setup-required states. Errors are shown verbatim. */
import type { ReactNode } from "react";
import { Icon } from "./primitives";

export function EmptyState({ art = "empty-bowl", title, children, action }: { art?: "empty-bowl" | "empty-bench"; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="state state-empty">
      <img src={`/art/${art}.webp`} alt="" width={art === "empty-bench" ? 240 : 160} height={160} loading="lazy" />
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
      <div className="state-body">
        <p className="label fail">{source} error</p>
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
      <div className="setup-icon" aria-hidden="true">
        <Icon name={command ? "terminal" : "lock"} size={22} />
      </div>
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
