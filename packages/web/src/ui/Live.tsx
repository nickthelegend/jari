/** What a renter paid for, first on the agent's page: the call that runs now, what it is worth, and when the next one comes. */
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { m as motion, useReducedMotion } from "motion/react";
import type { CallMessage, PriceMark } from "@jari/sdk";
import { Capsule } from "./Capsule";
import { signed } from "./Curve";
import { Icon, TxLink } from "./primitives";
import { show } from "./Run";
import { callTime, clock, when } from "../data/format";
import { standing, useMarks, useNotices } from "../data/live";
import { paidAt } from "../data/seat";
import { utcReasons, type Trader } from "../data/traders";

export const coinLine = (c: { coin?: string; up?: boolean }) => `${c.coin} ${c.up ? "up" : "down"}`;
export const price = (p: number) => p.toLocaleString("en-US", p >= 1000 ? { maximumFractionDigits: 0 } : { maximumSignificantDigits: 5, minimumSignificantDigits: 5 });
/** Only the time: the day is said once, or not at all. */
export const hour = (at: number) => when(at).replace(/^.*, /, "");
const usd = (p: bigint) => Number(p) / 1e14;

/** The price since the call began. Its whole time is as wide as the box, so the empty part is what is still to come. */
function Path({ c, marks }: { c: CallMessage; marks: PriceMark[] }) {
  const box = useRef<HTMLDivElement>(null);
  const [{ w, h }, setSize] = useState({ w: 0, h: 0 });
  const id = useId();
  useLayoutEffect(() => {
    const el = box.current!;
    const see = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    see();
    const o = new ResizeObserver(see);
    o.observe(el);
    return () => o.disconnect();
  }, []);
  const v = marks.map((m) => usd(m.price));
  const from = v[0] ?? 0;
  // a quiet hour stays quiet: the box is never less than a fifth of a percent high
  const most = Math.max(from * 0.001, ...v.map((p) => Math.abs(p - from))) * 1.15;
  const x = (at: number) => ((at - c.startsAt) / (c.endsAt - c.startsAt)) * (w - 14) + 7;
  const y = (p: number) => h / 2 - ((p - from) / most) * (h / 2 - 8);
  const line = marks.map((m, i) => `${i ? "L" : "M"}${x(m.at).toFixed(1)} ${y(v[i]).toFixed(1)}`).join("");
  const last = marks.at(-1);
  return (
    <div className="t-path-box" ref={box}>
      {w && last ? (
        <svg width={w} height={h} role="img" aria-label={`${c.coin} since the call began: from ${price(from)} to ${price(v.at(-1)!)}`}>
          <defs>
            <linearGradient id={id} x1="0" x2="1" y1="0" y2="0">
              <stop offset="0" stopColor="#fffffd" stopOpacity="0.02" />
              <stop offset="1" stopColor="#fffffd" stopOpacity="0.16" />
            </linearGradient>
          </defs>
          <line x1={0} x2={w} y1={y(from)} y2={y(from)} className="t-zero" />
          <path d={`${line}L${x(last.at)} ${y(from)}L${x(c.startsAt)} ${y(from)}Z`} fill={`url(#${id})`} />
          <path d={line} className="t-path" />
          <circle cx={x(last.at)} cy={y(v.at(-1)!)} r={5} className="t-dot" />
        </svg>
      ) : last ? null : (
        <p role="status">Waiting for the first price</p>
      )}
    </div>
  );
}

function Running({ c, now, utc }: { c: CallMessage; now: number; utc: boolean }) {
  const hour = (at: number) => callTime(at, utc, true);
  const marks = useMarks(c);
  const reduce = useReducedMotion();
  const last = standing(c, marks, now);
  const [began, over] = [now >= c.startsAt, now >= c.endsAt];
  return (
    <motion.section className="t-live" data-mine="" aria-label="The call you rented" initial={reduce ? false : { opacity: 0, y: -16 }} animate={{ opacity: 1, y: 0 }} transition={{ type: "spring", stiffness: 280, damping: 30 }}>
      <Capsule s="open" small eager />
      <div className="t-live-what">
        <h2>{coinLine(c)}</h2>
        {c.why ? <p>{c.why}</p> : null}
      </div>
      <p className="t-until">
        <b className="j-num">{over ? "Ended" : clock((began ? c.endsAt : c.startsAt) - now)}</b>
        <span>{over ? `to be opened by ${hour(c.openBy)}` : began ? `ends at ${hour(c.endsAt)}` : `starts at ${hour(c.startsAt)}`}</span>
      </p>
      {began ? (
        <>
          <Path c={c} marks={marks} />
          <dl hidden={!marks.length}>
            <div>
              <dt>At the start</dt>
              <dd>{marks.length ? price(usd(marks[0].price)) : "…"}</dd>
            </div>
            <div>
              <dt>{over ? "At the end" : "Now"}</dt>
              <dd>{last.price === null ? "…" : price(usd(last.price))}</dd>
            </div>
            <div>
              <dt>{over ? "Result" : "So far"}, on 10%, after costs</dt>
              <dd>{last.pct === null ? "…" : signed(last.pct)}</dd>
            </div>
          </dl>
        </>
      ) : null}
      <p className="t-yours">
        <Icon name="lock" size={16} />
        <span>Only renters see this.</span>
        <TxLink hash={c.commitTx} label="It matches the seal" />
      </p>
    </motion.section>
  );
}

/** `id`: the rental. `next`: when the next call is due, or null while the agent isn't running, or the rental is over before it. `opening`: a call is sealed, and its content is on its way here. */
export function Live({ t, id, mine, next, opening, now }: { t: Trader; id: string; mine: Map<number, CallMessage>; next: number | null; opening: boolean; now: number }) {
  const notices = useNotices({ id: `${t.ref.owner}/${t.ref.n}`, name: t.name }, id, t.record.made - 1, mine);
  // whoever has just paid is taken to what they paid for, if it is out of sight
  const at = useRef<HTMLDivElement>(null);
  const sees = mine.size > 0;
  useEffect(() => {
    const { top, bottom } = at.current!.getBoundingClientRect();
    if (Date.now() - paidAt < 60_000 && (top < 0 || bottom > innerHeight - 90)) show(at.current, "center");
  }, [sees]);
  return (
    <div className="t-lives" ref={at}>
      {[...mine.values()].sort((a, b) => b.index - a.index).map((c) => (
        <Running utc={utcReasons(t)} key={c.index} c={c} now={now} />
      ))}
      {!mine.size && opening ? (
        <p className="t-live-next" aria-busy="true">
          Opening the call for you
        </p>
      ) : null}
      {next ? (
        <div className="t-live-next">
          <p>
            Next call at <b>{callTime(next, utcReasons(t), true)}</b>
          </p>
          {notices.possible ? (
            <button type="button" className="btn btn-ghost" aria-pressed={notices.on} onClick={() => void notices.toggle()}>
              {notices.on ? (
                <>
                  <Icon name="check" size={18} /> You'll hear, while this page is open
                </>
              ) : notices.blocked ? (
                "Your browser blocks notices"
              ) : (
                "Tell me when it comes"
              )}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
