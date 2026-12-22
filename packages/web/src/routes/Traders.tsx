/** Every trading agent there is a record of, with its curve. The newest and the losing ones too. */
import { Link } from "react-router";
import { m as motion, useReducedMotion } from "motion/react";
import { RECORD } from "@jari/sdk";
import { Curve, signed } from "../ui/Curve";
import { Chair } from "../ui/Seat";
import { day, when } from "../data/format";
import { traderPath, useCalls, useTraders, type Trader } from "../data/traders";
import { dueAt, faceOf, stopped } from "./Trader";
import { useNow } from "./Agent";

export function TraderTile({ t, now, i = 0 }: { t: Trader; now: number; i?: number }) {
  const reduce = useReducedMotion();
  const list = useCalls(t);
  const { record: r } = t;
  const due = dueAt(t, now);
  const done = (list?.calls ?? []).filter((c) => c.account !== undefined && c.state !== "no price").reverse();
  return (
    <motion.li initial={reduce ? false : { opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} transition={{ type: "spring", stiffness: 260, damping: 30, delay: i * 0.06 }}>
      <Link to={traderPath(t)} className="t-tile" data-off={stopped(t, now) ? "" : undefined}>
        <span className="t-tile-top">
          <Chair who={faceOf(t)} eager={i < 3} />
          <span>
            <span className="j-tile-name">{t.name}</span>
            <span className="j-tile-job">{stopped(t, now) ? `Stopped ${day(r.lastAt!)}` : (t.row?.card.job ?? (r.firstAt ? `Since ${day(r.firstAt)}` : "No calls yet"))}</span>
          </span>
          {t.ours ? <span className="j-tag">Ours</span> : null}
        </span>
        {r.finished ? <Curve calls={done} small /> : <img className="t-capsule" data-none={r.open.length ? undefined : ""} src="/art/call-sealed.webp" alt="" width={386} height={645} />}
        <span className="t-tile-row">
          <span>
            <b>{r.finished ? signed(r.resultPct) : r.open.length ? "Sealed" : due ? when(due) : "New"}</b>
            {!r.made ? (due ? "first call" : "no calls yet") : r.tooEarly ? `${r.finished} of ${RECORD.enough} calls` : `${r.finished} calls`}
          </span>
          <span>
            <b>{r.missed}</b> missed
          </span>
          {r.finished ? (
            <span>
              <b>{r.worstFallPct.toFixed(2)}%</b> worst fall
            </span>
          ) : null}
        </span>
      </Link>
    </motion.li>
  );
}

export function Traders() {
  const { traders, loaded, error } = useTraders();
  const now = useNow(30_000);
  return (
    <div className="j-page wrap">
      <h1 className="j-h1">Traders</h1>
      {error ? (
        <p className="j-warn" role="alert">
          Stellar can't be read now: {error}
        </p>
      ) : null}
      <ul className="t-tiles" aria-busy={!loaded}>
        {traders.map((t, i) => (
          <TraderTile key={`${t.ref.owner}/${t.ref.n}`} t={t} now={now} i={i} />
        ))}
        {loaded ? null : [0, 1].map((i) => <li key={i} className="t-tile is-loading" />)}
      </ul>
      {loaded ? <p className="j-fine t-foot">Reflector's prices, not real fills. Past results are not a promise.</p> : null}
    </div>
  );
}
