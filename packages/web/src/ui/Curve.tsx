/** What an agent's calls did to its pretend account, one point for every call that is over. Losses and missed ones too. */
import { useId, useLayoutEffect, useRef, useState } from "react";
import { m as motion, useReducedMotion } from "motion/react";
import { RECORD, type Call } from "@jari/sdk";
import { when } from "../data/format";

/** Rounded down, like the contract's own worst fall: a gain never looks larger than it is, nor a loss smaller. */
const withSign = (pct: number, digits: number) => {
  const shown = Math.floor(pct * 10 ** digits + 1e-6) / 10 ** digits;
  return `${shown > 0 ? "+" : shown < 0 ? "−" : ""}${Math.abs(shown).toFixed(digits)}%`;
};
/** Two decimals, and a third for what is smaller than 0.1%, where rounding would change the picture. */
export const signed = (pct: number) => withSign(pct, pct !== 0 && Math.abs(pct) < 0.1 ? 3 : 2);
const START = Number(RECORD.account);
const accountPct = (c: Call) => ((Number(c.account) - START) / START) * 100;
const PAD = { top: 14, right: 12, bottom: 4, left: 0 };

/** Round numbers that hold everything, zero always among them. */
function scale(values: number[]): { lo: number; hi: number; ticks: number[] } {
  const [min, max] = [Math.min(0, ...values), Math.max(0, ...values)];
  const span = Math.max(max - min, 0.02);
  const raw = span / 3;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((x) => x * mag).find((x) => x >= raw)!;
  const lo = Math.floor(min / step - 1e-9) * step;
  const hi = Math.ceil(max / step + 1e-9) * step;
  return { lo, hi, ticks: Array.from({ length: Math.round((hi - lo) / step) + 1 }, (_, i) => lo + i * step) };
}

export interface Beside {
  /** How many calls the longest has, if they are about as long. */
  calls: number;
  lo: number;
  hi: number;
}
/** The calls a curve is drawn from: those that moved the account, oldest first. Missed ones that nobody has posted yet come last, like in the account. */
export const moved = (calls: Call[] | undefined) => {
  const all = (calls ?? []).filter((c) => c.account !== undefined && c.state !== "no price").reverse();
  const waits = (c: Call) => c.state === "missed" && !c.closeTx;
  return [...all.filter((c) => !waits(c)), ...all.filter(waits)];
};
/** Curves side by side have one scale, so a small loss doesn't look like a large one. They share a width only if they have about as many calls. */
export function together(lists: (Call[] | undefined)[]): Beside {
  const all = lists.map(moved).filter((l) => l.length);
  const most = Math.max(0, ...all.map((l) => l.length));
  const v = all.flat().map(accountPct);
  return { calls: most <= 1.25 * Math.min(...all.map((l) => l.length)) ? most : 0, lo: Math.min(-0.01, ...v), hi: Math.max(0, ...v) };
}

/** `calls`: as `moved` gives them. `beside`: a small one's scale. `zero`: write 0% on it, once in a row of them. */
export function Curve({ calls, beside, zero = false }: { calls: Call[]; beside?: Beside; zero?: boolean }) {
  const small = beside !== undefined;
  const box = useRef<HTMLDivElement>(null);
  const [{ w, h }, setSize] = useState({ w: 0, h: 0 });
  const [at, setAt] = useState<number | null>(null);
  const reduce = useReducedMotion();
  const id = useId();
  useLayoutEffect(() => {
    const el = box.current!;
    const see = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    see();
    const o = new ResizeObserver(see);
    o.observe(el);
    return () => o.disconnect();
  }, []);
  const pts = [0, ...calls.map(accountPct)];
  // small ones have no figures beside them, so they need no round numbers: the lines get all the room
  const { lo, hi, ticks } = beside ? { lo: Math.min(beside.lo, ...pts), hi: Math.max(beside.hi, ...pts), ticks: zero ? [0] : [] } : scale(pts);
  // the newest call stands at three quarters of the width: the rest is still to come. One or two calls don't reach that far
  const most = Math.max(4, Math.max(calls.length, beside?.calls ?? 0) / 0.75);
  const left = small ? 0 : PAD.left;
  const x = (i: number) => left + (i / most) * (w - left - PAD.right);
  const y = (v: number) => PAD.top + ((hi - v) / (hi - lo)) * (h - PAD.top - PAD.bottom);
  const line = pts.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join("");
  const last = pts.length - 1;
  const shown = at === null ? null : calls[at - 1];
  const move = (to: number) => setAt(Math.min(last, Math.max(1, to)));
  return (
    <div className="t-curve" ref={box} data-small={small ? "" : undefined}>
      {w && h ? (
        <svg
          width={w}
          height={h}
          role="img"
          aria-label={`Account after each of ${calls.length} calls. Now ${signed(pts[last])}.`}
          tabIndex={small || !calls.length ? undefined : 0}
          onPointerMove={small ? undefined : (e) => calls.length && move(Math.round(((e.clientX - e.currentTarget.getBoundingClientRect().left - left) / (w - left - PAD.right)) * most))}
          onPointerLeave={() => setAt(null)}
          onBlur={() => setAt(null)}
          onKeyDown={(e) => {
            const d = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
            if (!d || small) return;
            e.preventDefault();
            move((at ?? last + 1) + d);
          }}
        >
          <defs>
            <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0" stopColor="#fffffd" stopOpacity="0.16" />
              <stop offset="1" stopColor="#fffffd" stopOpacity="0" />
            </linearGradient>
          </defs>
          {small ? <line x1={0} x2={w} y1={y(0)} y2={y(0)} className="t-zero" /> : ticks.map((t) => <line key={t} x1={0} x2={w} y1={y(t)} y2={y(t)} className={Math.abs(t) < 1e-9 ? "t-zero" : "t-grid"} />)}
          <path d={`${line}L${x(last)} ${y(0)}L${x(0)} ${y(0)}Z`} fill={`url(#${id})`} />
          <motion.path d={line} className="t-path" initial={reduce || small ? false : { pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.9, ease: [0.22, 1, 0.36, 1] }} />
          {small ? null : calls.map((c, i) => (c.state === "missed" ? <path key={c.index} d={`M${x(i + 1) - 4} ${y(pts[i + 1]) - 4}l8 8m0-8l-8 8`} className="t-miss" /> : null))}
          {at !== null ? <line x1={x(at)} x2={x(at)} y1={0} y2={h} className="t-cross" /> : null}
          <circle cx={x(at ?? last)} cy={y(pts[at ?? last])} r={small ? 3.5 : 5} className="t-dot" />
        </svg>
      ) : null}
      {!w ? null : ticks.map((t) => <span key={t} className="t-tick" style={{ top: y(t) }}>{Math.abs(t) < 1e-9 ? "0%" : withSign(t, ticks[1] - ticks[0] < 0.0099 ? 3 : 2)}</span>)}
      {shown && at !== null ? (
        <div className="t-tip" style={x(at) > w / 2 ? { right: w - x(at) + 14 } : { left: x(at) + 14 }}>
          <b>{signed(pts[at])}</b>
          <span>{shown.state === "missed" ? "Missed" : `${shown.coin} ${shown.up ? "up" : "down"}, ${signed(shown.resultPct!)}`}</span>
          <span>{when(shown.endsAt)}</span>
        </div>
      ) : null}
    </div>
  );
}
