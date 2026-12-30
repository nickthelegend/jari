/** Every trading agent there is a record of, with its curve. The newest and the losing ones too. */
import { useEffect } from "react";
import { Link } from "react-router";
import { m as motion, useReducedMotion } from "motion/react";
import { Capsule } from "../ui/Capsule";
import { signed, together, type Beside } from "../ui/Curve";
import { LuckMark, useLuck } from "../ui/Luck";
import { Whose } from "../ui/primitives";
import { Chair } from "../ui/Seat";
import { SealedCall } from "../ui/Moments";
import { clock, day, when } from "../data/format";
import { refreshSubs, seatEnds, seatWith, sharedBy, useSeat } from "../data/seat";
import { runs, useGains } from "../data/gain";
import { PART } from "../data/splits";
import { traderPath, useCalls, useLists, useTraders, type Trader } from "../data/traders";
import { NoGain, Stake, Story, dueAt, faceOf, stopped } from "./Trader";
import { useNow } from "./Agent";

/** `beside`: the scale of the curves in the same row. The first of them says where 0% is. */
export function TraderTile({ t, now, beside, i = 0, eager = false }: { t: Trader; now: number; beside: Beside; i?: number; eager?: boolean }) {
  const reduce = useReducedMotion();
  const list = useCalls(t);
  const luck = useLuck(t, list);
  const { record: r } = t;
  const due = dueAt(t, now);
  const seat = useSeat();
  const sub = t.row && seatWith(seat, t.row, now);
  const split = sub && sharedBy(seat, sub);
  const gain = useGains(t.ref).find((m) => runs(m, now));
  const until = sub ? seatEnds(sub) : gain?.rental.endsAt;
  return (
    <motion.li initial={reduce ? false : { opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} transition={{ type: "spring", stiffness: 260, damping: 30, delay: i * 0.06 }}>
      <Link to={traderPath(t)} className="t-tile" data-off={stopped(t, now) ? "" : undefined}>
        <span className="t-tile-top">
          <Chair who={faceOf(t)} small eager={eager} />
          <span>
            <span className="j-tile-name">{t.name}</span>
            {t.ours ? null : <Whose owner={t.ref.owner} />}
            <span className="j-tile-job" data-mine={until ? "" : undefined}>{until ? `You ${split ? `have ${PART[split.seats]} of it` : "rent it"}, ${clock(Math.max(0, until - now))}` : stopped(t, now) ? `Stopped ${day(r.lastAt!)}` : (t.row?.card.job ?? (r.firstAt ? `Since ${day(r.firstAt)}` : "No calls yet"))}</span>
            <NoGain t={t} />
          </span>
          {t.ours ? <span className="j-tag">Ours</span> : null}
        </span>
        {r.finished ? <Story list={list} beside={beside} zero={i === 0} /> : <Capsule s="sealed" dim={!r.open.length} eager={eager} />}
        <span className="t-tile-row" data-wide={r.finished && Math.abs(r.resultPct) >= 10 ? "" : undefined}>
          <span>
            <b>{r.finished ? signed(r.resultPct) : r.open.length ? "Sealed" : due ? when(due) : "New"}</b>
            {!r.made ? (due ? "first call" : "no calls yet") : r.tooEarly ? (r.finished ? "too early to tell" : "first call") : `${r.finished} calls`}
          </span>
          <span>
            <b>{r.finished ? r.missed : "–"}</b> missed
          </span>
          {r.finished ? (
            <span>
              <b>{r.worstFallPct.toFixed(2)}%</b> worst fall
            </span>
          ) : null}
          {r.tooEarly ? null : <LuckMark luck={luck} coin />}
        </span>
        <Stake t={t} />
      </Link>
    </motion.li>
  );
}

export function Traders() {
  const { traders, loaded, error } = useTraders();
  const now = useNow();
  useEffect(() => void refreshSubs().catch(() => {}), []);
  const beside = together(useLists(traders).map((l) => l?.calls));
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
          <TraderTile key={`${t.ref.owner}/${t.ref.n}`} t={t} now={now} beside={beside} i={i} eager={i < 3} />
        ))}
        {loaded ? null : [0, 1].map((i) => <li key={i} className="t-tile is-loading" />)}
      </ul>
      {loaded ? (
        <p className="j-fine t-foot">
          Reflector's prices, not real fills. Past results are not a promise. <Link to="/luck">Check any record</Link>
        </p>
      ) : null}
      {traders.length ? <SealedCall traders={traders} /> : null}
    </div>
  );
}
