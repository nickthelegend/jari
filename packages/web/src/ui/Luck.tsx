/** Good or lucky? What 1,000 coin flippers made of the same calls, and where the agent stands among them. The SDK counts them. */
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import { LUCK, RECORD, luckOf, type Luck } from "@jari/sdk";
import { signed } from "./Curve";
import { Pic } from "./primitives";
import { traderPath, type List, type Trader } from "../data/traders";

export const OF = LUCK.flippers.toLocaleString("en");
const pct = (units: number) => (units / Number(RECORD.account)) * 100;

/** null while the calls are read. Between a new result and the list that has it, the number before stays. */
export function useLuck(t: Trader | null, list: List | null): Luck | null {
  const last = useRef<{ of: string; luck: Luck } | null>(null);
  const now = useMemo(() => (t && list ? luckOf(t.record, list.calls) : null), [t?.record, list]);
  const of = t ? traderPath(t) : "";
  if (now) last.current = { of, luck: now };
  return list?.proven === false || last.current?.of !== of ? null : last.current.luck;
}

/** What the number means, where it doesn't say so itself. */
const means = (asGood: number) => (asGood > LUCK.flippers / 2 ? "" : asGood > LUCK.rare ? " That can be luck." : " Luck is a poor explanation.");

/** The short one: in words beside the headline of a record, and on a card as a coin with its number. */
export const LuckMark = ({ luck, coin = false }: { luck: Luck | null; coin?: boolean }) =>
  luck && (
    <span className="t-coins" title={coin && luck.asGood !== null ? `${luck.asGood} of ${OF} coin flippers did as well or better` : undefined}>
      {luck.asGood === null ? (
        "Too early to tell"
      ) : (
        <>
          {coin ? <Pic src="/art/coin.webp" alt="" width={32} height={28} /> : null}
          <b>
            {luck.asGood} of {OF}
          </b>{" "}
          <span className={coin ? "sr-only" : undefined}>coins did as well</span>
        </>
      )}
    </span>
  );

/** Columns of one width. One of their edges is the agent's own result, so the bright ones hold exactly those who did as well or better. */
export function columns({ made, flippers }: Pick<Luck, "made" | "flippers">, about: number): { from: number; to: number; count: number; good: boolean }[] {
  const [lo, hi] = [Math.min(made, flippers[0]), Math.max(made, flippers.at(-1)!)];
  const width = Math.max(1, (hi - lo) / about);
  const [first, last] = [Math.floor((lo - made) / width), Math.floor((hi - made) / width)];
  const out = Array.from({ length: last - first + 1 }, (_, i) => ({ from: made + (first + i) * width, to: made + (first + i + 1) * width, count: 0, good: first + i >= 0 }));
  for (const f of flippers) out[Math.min(out.length - 1, Math.max(f >= made ? -first : 0, Math.floor((f - made) / width) - first))].count++;
  return out;
}
/** Round percentages inside the picture, three to six of them. */
function ticks(lo: number, hi: number): number[] {
  const raw = (hi - lo) / 6;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((x) => x * mag).find((x) => x >= raw)!;
  const from = Math.ceil(lo / step - 1e-9);
  return Array.from({ length: Math.floor(hi / step + 1e-9) - from + 1 }, (_, i) => (from + i) * step);
}

const TOP = 34;
const FOOT = 26;
function Spread({ luck, name }: { luck: Luck; name: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [{ w, h }, setSize] = useState({ w: 0, h: 0 });
  const [at, setAt] = useState<number | null>(null);
  useLayoutEffect(() => {
    const el = box.current!;
    const see = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    see();
    const o = new ResizeObserver(see);
    o.observe(el);
    return () => o.disconnect();
  }, []);
  const cols = useMemo(() => columns(luck, w > 560 ? 44 : 26), [luck, w > 560]);
  const [lo, hi] = [cols[0].from, cols.at(-1)!.to];
  const most = Math.max(...cols.map((c) => c.count));
  const x = (v: number) => ((v - lo) / (hi - lo)) * w;
  const y = (n: number) => TOP + (1 - n / most) * (h - TOP - FOOT);
  const each = w / cols.length;
  const me = x(luck.made);
  const shown = at === null ? null : cols[at];
  const move = (to: number) => setAt(Math.min(cols.length - 1, Math.max(0, to)));
  // the name stands on the side with more room, and never over the edge
  const right = me < w / 2;
  return (
    <div className="t-spread" ref={box}>
      {w && h ? (
        <svg
          width={w}
          height={h}
          role="img"
          tabIndex={0}
          aria-label={`What ${OF} coin flippers made: from ${signed(pct(luck.flippers[0]))} to ${signed(pct(luck.flippers.at(-1)!))}, the middle one ${signed(pct(luck.flippers[LUCK.flippers / 2]))}. ${name} made ${signed(pct(luck.made))}.`}
          onPointerMove={(e) => move(Math.floor((e.clientX - e.currentTarget.getBoundingClientRect().left) / each))}
          onPointerLeave={() => setAt(null)}
          onBlur={() => setAt(null)}
          onKeyDown={(e) => {
            const d = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
            if (!d) return;
            e.preventDefault();
            move((at ?? cols.findIndex((c) => c.good) - d) + d);
          }}
        >
          <line x1={0} x2={w} y1={h - FOOT + 0.5} y2={h - FOOT + 0.5} className="t-zero" />
          {cols.map((c, i) => {
            if (!c.count) return null;
            const r = Math.min(4, (each - 2) / 2, h - FOOT - y(c.count));
            const [l, t, b] = [i * each + 1, y(c.count), h - FOOT];
            return <path key={i} d={`M${l} ${b}V${t + r}q0 ${-r} ${r} ${-r}H${l + each - 2 - r}q${r} 0 ${r} ${r}V${b}Z`} className="t-bar" data-good={c.good ? "" : undefined} data-at={i === at ? "" : undefined} />;
          })}
          <line x1={me} x2={me} y1={4} y2={h - FOOT} className="t-me" />
        </svg>
      ) : null}
      {w ? (
        <>
          <span className="t-who" style={right ? { left: me + 10 } : { right: w - me + 10 }}>
            {name} <b>{signed(pct(luck.made))}</b>
          </span>
          {ticks(pct(lo), pct(hi)).map((v) => {
            const left = x((v / 100) * Number(RECORD.account));
            return left < 22 || left > w - 22 ? null : (
              <span key={v} className="t-foot-tick" style={{ left }}>
                {v > 0 ? "+" : v < 0 ? "−" : ""}
                {+Math.abs(v).toFixed(2)}%
              </span>
            );
          })}
        </>
      ) : null}
      {shown && at !== null ? (
        <div className="t-tip" style={(at + 0.5) * each > w / 2 ? { right: w - at * each + 10 } : { left: (at + 1) * each + 10 }}>
          <b>{shown.count === 1 ? "1 coin" : `${shown.count} coins`}</b>
          <span>
            {signed(pct(shown.from))} to {signed(pct(shown.to))}
          </span>
        </div>
      ) : null}
    </div>
  );
}

export function GoodOrLucky({ t, list, luck }: { t: Trader; list: List | null; luck: Luck | null }) {
  const speaks = luck !== null && luck.asGood !== null;
  return (
    <section className="t-luck" id="luck" aria-busy={list === null || undefined} data-early={luck && !speaks ? "" : undefined}>
      <Pic className="t-coin" src="/art/coin.webp" alt="" width={320} height={280} />
      <header>
        <h2>Good or lucky?</h2>
        {luck ? (
          <>
            <b>{speaks ? `${luck.asGood} of ${OF}` : "Too early to tell"}</b>
            <p>{speaks ? `coin flippers did as well or better.${means(luck.asGood!)}` : `It speaks from ${LUCK.enough} calls${luck.tosses < luck.calls ? " that don't overlap" : ""}. So far: ${luck.tosses}`}</p>
          </>
        ) : (
          <p>{list?.proven === false ? "Not every call can be read now" : list ? "Reading its newest call" : "Reading its calls"}</p>
        )}
      </header>
      {speaks ? <Spread luck={luck} name={t.name} /> : null}
      {luck ? (
        <p className="t-how">
          <Link to="/docs#luck">How it is counted</Link>
          <Link to="/luck">Check any record</Link>
        </p>
      ) : null}
    </section>
  );
}
