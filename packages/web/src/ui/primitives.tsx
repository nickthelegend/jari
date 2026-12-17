/** Small shared pieces: icons, eyebrow, boxed word, section index, chips, addresses, tx links, copy, reveal. */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { addrUrl, isTeam, nameOf, txUrl } from "../data/recorded";
import { short } from "../data/format";

// ------------------------------------------------------------------ icons (1.75 stroke, 20 box)
const paths: Record<string, ReactNode> = {
  arrow: <path d="M5 10h10M11 6l4 4-4 4" />,
  ext: <path d="M8 5H5v10h10v-3M11 4h5v5M16 4l-7 7" />,
  copy: (
    <>
      <rect x="7" y="7" width="9" height="9" rx="2" />
      <path d="M4 13V5a1 1 0 0 1 1-1h8" />
    </>
  ),
  check: <path d="M4.5 10.5l3.5 3.5 7.5-8" />,
  x: <path d="M5.5 5.5l9 9M14.5 5.5l-9 9" />,
  info: (
    <>
      <circle cx="10" cy="10" r="7" />
      <path d="M10 9v4.5M10 6.5v.01" />
    </>
  ),
  search: (
    <>
      <circle cx="9" cy="9" r="5" />
      <path d="M13 13l3.5 3.5" />
    </>
  ),
  menu: <path d="M3.5 6h13M3.5 10h13M3.5 14h13" />,
  send: <path d="M10 15.5V4.5M5.5 9L10 4.5 14.5 9" />,
  filter: <path d="M3.5 5.5h13M6 10h8M8.5 14.5h3" />,
  tool: <path d="M12.5 3.5a3.5 3.5 0 0 0-3.2 4.9L3.8 13.9a1.5 1.5 0 0 0 2.1 2.1l5.5-5.5a3.5 3.5 0 0 0 4.9-3.2l-2.1 2.1-2-.5-.5-2z" />,
  chain: (
    <>
      <path d="M8.5 11.5a3 3 0 0 0 4.2 0l2.5-2.5a3 3 0 0 0-4.2-4.2l-.8.8" />
      <path d="M11.5 8.5a3 3 0 0 0-4.2 0L4.8 11a3 3 0 0 0 4.2 4.2l.8-.8" />
    </>
  ),
  lock: (
    <>
      <rect x="4.5" y="9" width="11" height="7.5" rx="2" />
      <path d="M7 9V7a3 3 0 0 1 6 0v2" />
    </>
  ),
  bolt: <path d="M11 3L5 11h4.5L9 17l6-8h-4.5z" />,
  terminal: (
    <>
      <rect x="3" y="4" width="14" height="12" rx="2" />
      <path d="M6.5 8l2.5 2-2.5 2M10.5 12.5h3" />
    </>
  ),
  pencil: <path d="M4 16l1-4 8-8 3 3-8 8zM11.5 5.5l3 3" />,
};
export function Icon({ name, size = 18, className }: { name: keyof typeof paths | string; size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}>
      {paths[name]}
    </svg>
  );
}

// ------------------------------------------------------------------ eyebrow, boxed word, section index
export function Eyebrow({ tag, children, href }: { tag: string; children: ReactNode; href?: string }) {
  const inner = (
    <>
      <span className="eyebrow-tag">{tag}</span>
      <span className="eyebrow-text">{children}</span>
      {href ? <Icon name="arrow" size={16} className="eyebrow-arrow" /> : null}
    </>
  );
  return href ? (
    <a className="eyebrow" href={href}>
      {inner}
    </a>
  ) : (
    <span className="eyebrow">{inner}</span>
  );
}
export const Boxed = ({ children }: { children: ReactNode }) => <span className="boxed">{children}</span>;
export function SectionIndex({ n, of, name }: { n: number; of: number; name: string }) {
  return (
    <p className="section-index">
      <span className="section-rule" aria-hidden="true" />
      {String(n).padStart(2, "0")} / {String(of).padStart(2, "0")} · {name}
    </p>
  );
}

// ------------------------------------------------------------------ chips, status
export const TeamRun = () => (
  <span className="chip chip-team" title="Run by the Pumasi team; registered on chain with run_by_team = true">
    team-run
  </span>
);
const STATUS_TONE: Record<string, string> = {
  Settled: "pass",
  Completed: "pass",
  Released: "pass",
  PASS: "pass",
  Revealed: "pass",
  Done: "pass",
  Active: "pending",
  Open: "pending",
  Delivered: "pending",
  Pending: "muted",
  Closing: "kaki",
  Frozen: "fail",
  Failed: "fail",
  FAIL: "fail",
  Refunded: "kaki",
  Expired: "muted",
  Cancelled: "muted",
  Closed: "muted",
  Revoked: "fail",
};
export function Status({ s, children }: { s: string; children?: ReactNode }) {
  const tone = STATUS_TONE[s] ?? "muted";
  return (
    <span className={`status status-${tone}`}>
      <span className="dot" aria-hidden="true" />
      {children ?? s}
    </span>
  );
}

// ------------------------------------------------------------------ copy, tx, address
export function Copy({ text, label = "Copy" }: { text: string; label?: string }) {
  const [ok, setOk] = useState(false);
  return (
    <button
      type="button"
      className="copy-btn"
      aria-label={`${label}: ${text}`}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setOk(true);
          setTimeout(() => setOk(false), 1400);
        } catch {
          setOk(false);
        }
      }}
    >
      <Icon name={ok ? "check" : "copy"} size={16} />
    </button>
  );
}

export function TxLink({ hash, full = false, label }: { hash: string; full?: boolean; label?: string }) {
  return (
    <a className="tx-link mono" href={txUrl(hash)} target="_blank" rel="noreferrer" title={`${hash} on stellar.expert`}>
      {label ?? (full ? hash : `${hash.slice(0, 8)}…${hash.slice(-6)}`)}
      <Icon name="ext" size={14} />
    </a>
  );
}

export function Addr({ a, link = true, copy = false, plain = false }: { a: string; link?: boolean; copy?: boolean; plain?: boolean }) {
  const n = nameOf(a);
  const body = (
    <>
      {n && !plain ? <span className="addr-name">{n}</span> : null}
      <span className="mono addr-short">{short(a, 4, 4)}</span>
    </>
  );
  return (
    <span className="addr">
      {link ? (
        <a href={addrUrl(a)} target="_blank" rel="noreferrer" title={a}>
          {body}
        </a>
      ) : (
        <span title={a}>{body}</span>
      )}
      {isTeam(a) && !plain && n && !/contract|budget/.test(n) ? <TeamRun /> : null}
      {copy ? <Copy text={a} label="Copy address" /> : null}
    </span>
  );
}

/** Initials glyph, cobalt on porcelain (no external images). */
export function Avatar({ name, size = 40, tone = "cobalt" }: { name: string; size?: number; tone?: "cobalt" | "kaki" | "celadon" | "muted" }) {
  const t = (name || "?").replace(/[^A-Za-z0-9 ]/g, "").trim();
  const init = t.split(/\s+/).length > 1 ? t.split(/\s+/).map((w) => w[0]).join("").slice(0, 2) : t.slice(0, 2);
  return (
    <span className={`avatar avatar-${tone}`} style={{ width: size, height: size, fontSize: size * 0.36 }} aria-hidden="true">
      {init.toUpperCase()}
    </span>
  );
}

export function Amount({ v, unit, big = false, tone }: { v: string; unit: string; big?: boolean; tone?: "kaki" }) {
  return (
    <span className={`amount ${big ? "amount-big" : ""} ${tone === "kaki" ? "kaki" : ""}`}>
      <span className="amount-v">{v}</span>
      <span className="amount-u">{unit}</span>
    </span>
  );
}

// ------------------------------------------------------------------ reveal on scroll
export function useInView<T extends Element>(once = true): [React.RefObject<T | null>, boolean] {
  const ref = useRef<T>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (typeof IntersectionObserver === "undefined") return setSeen(true);
    const io = new IntersectionObserver(
      (es) => {
        for (const e of es)
          if (e.isIntersecting) {
            setSeen(true);
            if (once) io.disconnect();
          }
      },
      { rootMargin: "0px 0px -8% 0px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [once]);
  return [ref, seen];
}
export function Reveal({ children, as: As = "div", className = "", delay = 0, ...rest }: { children: ReactNode; as?: any; className?: string; delay?: number; [k: string]: any }) {
  const [ref, seen] = useInView<HTMLDivElement>();
  return (
    <As ref={ref} className={`reveal ${seen ? "in" : ""} ${className}`} style={delay ? { transitionDelay: `${delay}ms` } : undefined} {...rest}>
      {children}
    </As>
  );
}

export const prefersReducedMotion = () => typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
