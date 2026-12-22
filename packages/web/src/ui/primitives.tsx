/** Small shared pieces: icons (Phosphor), eyebrow, boxed word, chips, addresses, tx links, copy, 3D avatars, reveal, tilt. */
import { useEffect, useRef, useState, type CSSProperties, type ReactNode, type PointerEvent as RPE } from "react";
import { m as motion, useReducedMotion } from "motion/react";
import {
  ArrowRight, ArrowUpRight, Copy as CopyIco, Check, X, Info, MagnifyingGlass, List, ArrowUp, Funnel, Wrench, LinkSimple, Lock, Lightning, TerminalWindow, PencilSimple, Plus, Pause, Play, CaretDown,
  type Icon as PhIcon,
} from "@phosphor-icons/react";
import { addrUrl, isTeam, nameOf, txUrl } from "../data/recorded";
import { short } from "../data/format";

// ------------------------------------------------------------------ icons: Phosphor, one weight across the app
const ICONS: Record<string, PhIcon> = {
  arrow: ArrowRight,
  ext: ArrowUpRight,
  copy: CopyIco,
  check: Check,
  x: X,
  info: Info,
  search: MagnifyingGlass,
  menu: List,
  send: ArrowUp,
  filter: Funnel,
  tool: Wrench,
  chain: LinkSimple,
  lock: Lock,
  bolt: Lightning,
  terminal: TerminalWindow,
  pencil: PencilSimple,
  plus: Plus,
  pause: Pause,
  play: Play,
  chevron: CaretDown,
};
export function Icon({ name, size = 18, className, weight = "regular" }: { name: string; size?: number; className?: string; weight?: "light" | "regular" | "bold" }) {
  const C = ICONS[name] ?? Info;
  return <C size={size} weight={weight} className={className} aria-hidden="true" />;
}

// ------------------------------------------------------------------ eyebrow, boxed word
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

/** A keycap button's nested trailing icon (button-in-button). */
export const BtnIco = ({ name = "arrow" }: { name?: string }) => (
  <span className="btn-ico" aria-hidden="true">
    <Icon name={name} size={15} weight="bold" />
  </span>
);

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
  Closing: "pending",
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

/** Team-run agents carry their own monochrome 3D bust; anyone else is the same figure without a face. */
const AVATAR_ART: [RegExp, string][] = [
  [/^ava\b/i, "av-ava"],
  [/^quill\b/i, "av-quill"],
  [/^smudge\b/i, "av-smudge"],
  [/^hana\b/i, "av-hana"],
  [/^dul\b/i, "av-dul"],
  [/^scout\b/i, "av-scout"],
  [/^coda\b/i, "av-coda"],
  [/^hazy\b/i, "av-hazy"],
  [/^relay\b/i, "av-relay"],
  [/schema/i, "av-verifier"],
  [/test runner/i, "av-runner"],
  [/quorum/i, "av-quorum"],
  [/^owner\b/i, "av-owner"],
];
export const avatarArt = (name: string) => AVATAR_ART.find(([re]) => re.test(name))?.[1];
export function Avatar({ name, size = 40 }: { name: string; size?: number; tone?: string }) {
  const art = avatarArt(name || "");
  const n = /quorum (\d)/i.exec(name)?.[1];
  const face = (
    <span className="avatar" style={{ width: size, height: size }} aria-hidden="true">
      <img src={`/art/${art}.webp`} alt="" width={size} height={size} loading="lazy" decoding="async" />
    </span>
  );
  // the three quorum checkers share a face, so each carries its number beside it
  if (art)
    return n ? (
      <span className="avatar-with" style={{ fontSize: Math.max(15, size * 0.38) }}>
        {face} <b aria-hidden="true">{n}</b>
      </span>
    ) : (
      face
    );
  return (
    <span className="avatar" style={{ width: size, height: size }} aria-hidden="true">
      <img src="/art/bust-stranger.webp" alt="" width={size} height={size} loading="lazy" decoding="async" style={{ objectFit: "cover", objectPosition: "50% 0", padding: "8% 14% 0" }} />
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

/** A route's 3D object, top right of the page head. Decorative; the still floats gently unless reduced motion. */
export function PageArt({ name, size = 200 }: { name: string; size?: number }) {
  const reduce = useReducedMotion();
  return (
    <motion.img
      className="page-art"
      src={`/art/${name}.webp`}
      alt=""
      width={size}
      height={size}
      decoding="async"
      initial={reduce ? false : { opacity: 0, y: 10, rotate: -2 }}
      animate={reduce ? undefined : { opacity: 1, y: [0, -4, 0], rotate: 0 }}
      transition={reduce ? undefined : { opacity: { duration: 0.24 }, rotate: { duration: 0.4 }, y: { duration: 5.5, repeat: Infinity, ease: "easeInOut", delay: 0.4 } }}
    />
  );
}

// ------------------------------------------------------------------ in view + reveal (motion)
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

const EASE = [0.22, 1, 0.36, 1] as const;
/** Fade + 8px rise on first view. `i` staggers siblings 40ms apart, capped at 8. */
export function Reveal({ children, as = "div", className = "", i = 0, delay, ...rest }: { children: ReactNode; as?: "div" | "section" | "li" | "article" | "aside" | "header"; className?: string; i?: number; delay?: number; [k: string]: any }) {
  const reduce = useReducedMotion();
  const M = motion[as] as typeof motion.div;
  const d = delay !== undefined ? delay / 1000 : Math.min(i, 8) * 0.04;
  return (
    <M
      className={className}
      initial={reduce ? false : { opacity: 0, y: 8 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: "0px 0px -8% 0px" }}
      transition={{ duration: 0.24, ease: EASE, delay: d }}
      {...rest}
    >
      {children}
    </M>
  );
}

const finePointer = () => typeof window !== "undefined" && window.matchMedia?.("(hover: hover) and (pointer: fine)").matches;
/** Pointer-only perspective tilt (max ~5deg) with a moving specular sheen. Touch and reduced motion get a still card. */
export function Tilt({ children, className = "", max = 5, as = "div", ...rest }: { children: ReactNode; className?: string; max?: number; as?: "div" | "article" | "section"; [k: string]: any }) {
  // Pointer-only tilt: CSS variables set outside React, eased by a CSS transition; off under reduced motion and on touch.
  const reduce = useReducedMotion();
  const ref = useRef<HTMLElement>(null);
  const on = !reduce && finePointer();
  const Tag = as as "div";
  const set = (x: number, y: number) => {
    const el = ref.current;
    if (!el) return;
    el.style.setProperty("--rx", `${((0.5 - y) * 2 * max).toFixed(2)}deg`);
    el.style.setProperty("--ry", `${((x - 0.5) * 2 * max).toFixed(2)}deg`);
    el.style.setProperty("--mx", `${x * 100}%`);
    el.style.setProperty("--my", `${y * 100}%`);
  };
  const move = (e: RPE<HTMLElement>) => {
    if (!on || !ref.current) return;
    const r = ref.current.getBoundingClientRect();
    set((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
  };
  return (
    <Tag ref={ref as any} className={`tilt ${on ? "tilt-on" : ""} ${className}`} onPointerMove={move} onPointerLeave={() => on && set(0.5, 0.5)} {...rest}>
      {on ? <span className="tilt-sheen" aria-hidden="true" /> : null}
      {children}
    </Tag>
  );
}

export const prefersReducedMotion = () => typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/** A table's column names, handed to CSS: on a phone each row stacks and every value carries its own label. */
export const heads = (...names: string[]) => Object.fromEntries(names.map((n, i) => [`--h${i + 1}`, JSON.stringify(n)])) as CSSProperties;
