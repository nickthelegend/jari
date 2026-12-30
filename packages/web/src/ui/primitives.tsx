/** Small shared pieces: icons (Phosphor), chips, addresses, tx links, copy, 3D avatars. */
import { useEffect, useRef, useState, type CSSProperties, type ImgHTMLAttributes, type ReactNode } from "react";
import {
  ArrowRight, ArrowUpRight, Copy as CopyIco, Check, X, Info, MagnifyingGlass, List, ArrowUp, Funnel, Wrench, LinkSimple, Lock, Lightning, TerminalWindow, PencilSimple, Plus, Pause, Play, CaretDown, Wallet, Eye, Clock, Scales,
  type Icon as PhIcon,
} from "@phosphor-icons/react";
import { addrUrl, isTeam, nameOf, txUrl } from "../data/recorded";
import { short } from "../data/format";
import { isOurs, useListed } from "../data/nodes";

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
  wallet: Wallet,
  eye: Eye,
  clock: Clock,
  scale: Scales,
};
export function Icon({ name, size = 18, className, weight = "regular" }: { name: string; size?: number; className?: string; weight?: "light" | "regular" | "bold" }) {
  const C = ICONS[name] ?? Info;
  return <C size={size} weight={weight} className={className} aria-hidden="true" />;
}

// ------------------------------------------------------------------ eyebrow, boxed word

/** A keycap button's nested trailing icon (button-in-button). */
export const BtnIco = ({ name = "arrow" }: { name?: string }) => (
  <span className="btn-ico" aria-hidden="true">
    <Icon name={name} size={15} weight="bold" />
  </span>
);

// ------------------------------------------------------------------ chips, status
export const TeamRun = () => (
  <span className="chip chip-team" title="Run by the Jari team; registered on chain with run_by_team = true">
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

/** Whose agent this is, wherever its name stands beside a price: a name is easy to copy, an address isn't. Jari's own say so. */
export function Whose({ owner, link = false }: { owner: string; link?: boolean }) {
  const listed = useListed(owner);
  if (!owner) return null;
  if (isOurs(owner))
    return (
      <span className="whose">
        <span className="j-tag">Ours</span>
      </span>
    );
  return (
    <span className="whose">
      <Addr a={owner} plain link={link} />
      {listed === false ? <span className="j-tag">Not listed</span> : null}
    </span>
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

// ------------------------------------------------------------------ in view
let moved = false;
if (typeof window !== "undefined") addEventListener("scroll", () => (moved = true), { once: true, passive: true });
/** Runs `then` when the element is on the screen; once the page has been scrolled, already a little before it is. */
function whenNear(el: Element, then: () => void) {
  if (typeof IntersectionObserver === "undefined") return void then();
  let io: IntersectionObserver;
  const watch = (rootMargin: string) => {
    io?.disconnect();
    io = new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && (stop(), then()), { rootMargin });
    io.observe(el);
  };
  const wide = () => watch("900px 0px");
  const stop = () => (io.disconnect(), removeEventListener("scroll", wide));
  if (moved) wide();
  else {
    watch("0px");
    addEventListener("scroll", wide, { once: true, passive: true });
  }
  return stop;
}
/** A picture. Below the first screen nothing is loaded before the page is scrolled; the space it needs is kept. */
export function Pic({ src, eager = false, width, height, ...rest }: Omit<ImgHTMLAttributes<HTMLImageElement>, "src" | "width" | "height" | "loading"> & { src: string; eager?: boolean; width: number; height: number }) {
  const ref = useRef<HTMLImageElement>(null);
  const [near, setNear] = useState(eager);
  useEffect(() => (near || !ref.current ? undefined : whenNear(ref.current, () => setNear(true))), [near]);
  const blank = `data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='${width}' height='${height}'/%3E`;
  return <img {...rest} ref={ref} src={near ? src : blank} width={width} height={height} decoding="async" />;
}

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

/** A table's column names, handed to CSS: on a phone each row stacks and every value carries its own label. */
export const heads = (...names: string[]) => Object.fromEntries(names.map((n, i) => [`--h${i + 1}`, JSON.stringify(n)])) as CSSProperties;
