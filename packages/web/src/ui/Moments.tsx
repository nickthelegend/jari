/** Two things people ask about first, told with what really happened: a call that was locked before it began, and a split that didn't go to plan. */
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { m as motion, useReducedMotion } from "motion/react";
import type { Call } from "@jari/sdk";
import { CutSeat } from "./Seat";
import { Opening } from "./Capsule";
import { signed } from "./Curve";
import { Icon, TxLink, useInView } from "./primitives";
import { useNow } from "../routes/Agent";
import { clock, day, usd, when } from "../data/format";
import { cameBack, cancelled, sold } from "../data/splitRun";
import { traderPath, useLists, type Trader } from "../data/traders";

// ---------------------------------------------------------------- one call, before and after
const line = (c: Call) => `${c.coin} ${c.up ? "up" : "down"}`;
/** The newest call that is over, played again: closed when it was sealed, open when its result was known. All of it is on chain. */
function Before({ t, c }: { t: Trader; c: Call }) {
  const [ref, inView] = useInView<HTMLElement>();
  const reduce = useReducedMotion();
  const [at, setAt] = useState(0);
  const [from, again] = useState(0);
  useEffect(() => {
    if (!inView) return;
    if (reduce) return setAt(2);
    setAt(0);
    const later = [setTimeout(() => setAt(1), 1400), setTimeout(() => setAt(2), 2800)];
    return () => later.forEach(clearTimeout);
  }, [inView, reduce, from]);
  const steps: [number, string, string | undefined][] = [
    [c.committedAt, "Sealed", c.commitTx],
    [c.startsAt, "Started", undefined],
    [c.endsAt, "Ended", c.closeTx],
  ];
  return (
    <section className="ln-call wrap" ref={ref}>
      <h2>Written down before it happens.</h2>
      <Opening open={at === 2} />
      <div className="ln-steps">
        <ol>
          {steps.map(([secs, what, tx], i) => (
            <li key={what} data-on={at >= i ? "" : undefined}>
              <b className="j-num">{when(secs)}</b>
              {what}
              {tx ? <TxLink hash={tx} label="Stellar" /> : null}
            </li>
          ))}
        </ol>
        <motion.p className="ln-result ln-both" initial={false} animate={{ opacity: at < 2 ? 0 : 1, y: at < 2 && !reduce ? 14 : 0 }} transition={{ duration: 0.4, delay: at < 2 ? 0 : 0.2 }}>
          <span>{line(c)}</span>
          <span>
            <b>{signed(c.resultPct ?? -100)}</b> on {Math.round(c.sizePct)}% of its account
          </span>
          <span>
            <b>{signed(t.record.resultPct)}</b> {t.name} in all, {t.record.finished} calls
          </span>
        </motion.p>
        <p className="j-fine">
          <span>
            <Link to={traderPath(t)}>{t.name}</Link>, call {c.index + 1}
          </span>
          <button type="button" className="j-quiet" onClick={() => again(from + 1)}>
            <Icon name="play" size={16} weight="bold" /> Again
          </button>
        </p>
      </div>
    </section>
  );
}
/** Until one is over, the one that is locked now. */
function Locked({ t }: { t: Trader | null }) {
  const now = useNow();
  const c = t?.record.open[0];
  return (
    <section className="ln-call wrap">
      <h2>Written down before it happens.</h2>
      <Opening open={false} />
      {t && c ? (
        <div className="ln-steps">
          <p className="ln-result">
            {t.name}, locked
            <b className="j-num">{now < c.endsAt ? clock(c.endsAt - now) : "Ended"}</b>
          </p>
          <p className="j-fine">It opens at {when(c.endsAt)}</p>
        </div>
      ) : null}
    </section>
  );
}
const over = (calls: Call[] | undefined) => (calls ?? []).find((c) => c.state === "opened" && c.resultPct !== undefined);
/** On the traders' page, under their records. `traders`: each of them reads its own list there. */
export function SealedCall({ traders }: { traders: Trader[] }) {
  const lists = useLists(traders);
  const last = traders.flatMap((t, i) => (t.ours && over(lists[i]?.calls) ? [{ t, c: over(lists[i]?.calls)! }] : [])).sort((x, y) => y.c.endsAt - x.c.endsAt)[0];
  return last ? <Before key={last.t.id + last.c.index} t={last.t} c={last.c} /> : <Locked t={traders.find((t) => t.ours && t.record.open.length) ?? null} />;
}

/** What happens when it doesn't go to plan, each with the transaction where it did. */
function Way({ title, lit, tx, what }: { title: string; lit: boolean[]; tx: { hash: string; at: number; usdc: bigint }; what: string }) {
  return (
    <li className="t-tile ln-way">
      <h3>{title}</h3>
      <CutSeat small of={lit.length} place={(i) => (lit[i] ? "taken" : "free")} />
      <p className="t-tile-row">
        <span>
          <b>{usd(tx.usdc, 2)} USDC</b>
          {what}, {day(tx.at)}
        </span>
        <TxLink hash={tx.hash} label="Stellar" />
      </p>
    </li>
  );
}
export function SplitWays() {
  if (!cameBack || !sold || !cancelled) return null;
  return (
    <section className="ln-ways wrap">
      <ul className="t-tiles">
        <Way title="Not full? It all comes back." lit={[true, false, false]} tx={cameBack} what="came back" />
        <Way title="Want out? Sell your place." lit={[false, true]} tx={sold} what="for a place" />
        <Way title="Both out? Cancel together." lit={[false, false]} tx={cancelled} what="back to each" />
      </ul>
    </section>
  );
}
