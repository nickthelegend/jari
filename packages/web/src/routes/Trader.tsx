/** One trading agent: its record first, then what it costs to see the calls, then every call it ever made. */
import { Customers } from "../ui/Customers";
import { useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import { AnimatePresence, m as motion, useReducedMotion } from "motion/react";
import { RECORD, callPath, nextCall, skippedCall, wholeFrom, type Call, type Luck } from "@jari/sdk";
import { Capsule } from "../ui/Capsule";
import { Curve, moved, signed, type Beside } from "../ui/Curve";
import { GoodOrLucky, LuckMark, useLuck } from "../ui/Luck";
import { Chair, State } from "../ui/Seat";
import { Copy, Icon, TxLink, Whose } from "../ui/primitives";
import { callTime, clock, day, usd } from "../data/format";
import { loadPlans, refreshSubs, seatWith, useSeat } from "../data/seat";
import { takeBack, useOwed, useStake } from "../data/bond";
import { Doing, Progress, useRun } from "../ui/Run";
import { Live, coinLine, price } from "../ui/Live";
import { utcReasons, traderPath, useCalls, useRented, useTraders, type List, type Trader } from "../data/traders";
import { SplitCard } from "../ui/SplitCard";
import { Ended, NO_GAIN, OfferCard, YoursAfter, YoursNow, theirs } from "../ui/Gain";
import { nextIn, offerFor, offersIt, runs, useGain, useGains } from "../data/gain";
import { TakeSeat, useNow, useTerms } from "./Agent";

/** Our agents have a face of their own; a name is easy to copy. */
export const faceOf = (t: Trader) => (t.ours ? t.id : "other");

// ---------------------------------------------------------------- the record
/**
 * Its curve, once the calls behind it are here: a line through some of them, or none, would tell another story. A public server that
 * is a little behind lacks the newest call. One that lacks an older one has dropped it, and waiting doesn't bring it back.
 */
export function Story({ list, beside, zero }: { list: List | null; beside?: Beside; zero?: boolean }) {
  const over = moved(list?.calls);
  const cut = list !== null && (list.proven === false || !wholeFrom(list.calls));
  if (over.length && !cut) return <Curve calls={over} beside={beside} zero={zero} />;
  return cut ? <p className="t-curve t-gap">Not every call can be read now</p> : <div className="t-curve t-gap" aria-busy="true" />;
}

function Record({ t, list, luck }: { t: Trader; list: List | null; luck: Luck | null }) {
  const { record: r } = t;
  return (
    <section className="t-stage" aria-label="Its record">
      <div className="t-lead">
        <h2 className="t-big">{signed(r.resultPct)}</h2>
        <p>{r.tooEarly ? `after ${r.finished === 1 ? "one call" : `${r.finished} calls`}. Too early to tell.` : "every call, after costs"}</p>
        {r.tooEarly ? null : (
          <a href="#luck">
            <LuckMark luck={luck} />
          </a>
        )}
      </div>
      <Story list={list} />
    </section>
  );
}

/** The best proof there is: work it all out again, from public data and without a key. */
function Check({ t }: { t: Trader }) {
  const cmd = `pnpm verify:record${t.ours ? "" : ` ${t.ref.owner}${t.row ? ` ${t.row.owner.url}` : ""}`}`;
  return (
    <section className="t-check">
      <h2>Check it yourself</h2>
      <p className="t-cmd">
        <code>{cmd}</code>
        <Copy text={cmd} label="Copy the command" />
      </p>
    </section>
  );
}

/** For another program: the address that sells the call that is sealed now, over x402. */
function OneCall({ t }: { t: Trader }) {
  const [card, one] = [t.row?.card, t.row?.card.trades?.one];
  if (!card || !one || card.state !== "online") return null;
  const at = `${t.row!.owner.url.replace(/\/$/, "")}${callPath(card.id)}`;
  return (
    <section className="t-check" id="one-call">
      <h2>One call, for your AI</h2>
      <p className="t-one">
        <b>{usd(BigInt(one))}</b> USDC <Link to="/docs#one-call">How it pays</Link>
      </p>
      <p className="t-cmd">
        <code>{at}</code>
        <Copy text={at} label="Copy the address" />
      </p>
    </section>
  );
}

/** When its next call is due. Nothing is promised for one that isn't running. */
export const dueAt = (t: Trader, now: number) => (t.row?.card.state === "online" && t.row.card.trades ? nextCall(t.row.card.trades, now) : null);

/** Before its first result there is no curve to show: only the call that waits, and when it can be read. */
function First({ t, now }: { t: Trader; now: number }) {
  const when = (at: number) => callTime(at, utcReasons(t));
  const c = t.record.open[0];
  const due = dueAt(t, now);
  return (
    <section className="t-stage t-first" aria-label="Its record" data-none={c ? undefined : ""}>
      <Capsule s="sealed" eager />
      <div>
        <h2>{c ? "Locked. Nobody can change it." : "No calls yet"}</h2>
        {c ? (
          <p>
            <b className="j-num">{now < c.endsAt ? clock(c.endsAt - now) : when(c.endsAt)}</b>
            {now < c.endsAt ? `Call ${c.index + 1} opens at ${when(c.endsAt)}` : "It has ended, and waits to be opened."}
          </p>
        ) : due ? (
          <p>
            <b className="j-num">{clock(due - now)}</b>
            the first is due at {when(due)}
          </p>
        ) : null}
      </div>
    </section>
  );
}

function Figures({ t }: { t: Trader }) {
  const { record: r } = t;
  // the numbers after the first add up to it
  const rows: [string, string][] = [
    ["Calls", String(r.made)],
    ["Won", String(r.won)],
    ["Lost", String(r.lost)],
    ["Missed", String(r.missed)],
    ...(r.noPrice ? [["No price", String(r.noPrice)] as [string, string]] : []),
    ["Open", String(r.open.length)],
    ["Worst fall", r.finished ? `${r.worstFallPct.toFixed(2)}%` : "–"],
  ];
  return (
    <dl className="t-figures">
      {rows.map(([k, v]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

// ---------------------------------------------------------------- the calls
/** Up to three wait at once, so each has its number. `say` is for one row only: what the lock is for. A renter's are open, and stand first on the page. */
function Waiting({ c, now, say, utc }: { utc: boolean; say?: boolean; c: Pick<Call, "index" | "startsAt" | "endsAt" | "openBy"> & Partial<Call>; now: number }) {
  const when = (at: number) => callTime(at, utc);
  const reduce = useReducedMotion();
  return (
    <motion.li layout={!reduce} className="t-now" initial={reduce ? false : { opacity: 0, y: -16 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ type: "spring", stiffness: 280, damping: 32 }}>
      <Capsule s="sealed" small />
      <div>
        <h3>Locked</h3>
        <p>
          Call {c.index + 1}
          {say ? ". Nobody can change it." : null}
        </p>
      </div>
      <p className="t-until">
        <b className="j-num">{now < c.startsAt ? clock(c.startsAt - now) : now < c.endsAt ? clock(c.endsAt - now) : "Ended"}</b>
        <span>{now < c.startsAt ? `starts at ${when(c.startsAt)}` : now < c.endsAt ? `ends at ${when(c.endsAt)}` : `to be opened by ${when(c.openBy)}`}</span>
      </p>
      <p className="t-size">
        {c.sizePct === undefined ? null : <span>Size {Math.round(c.sizePct)}%</span>}
        {c.commitTx ? <TxLink hash={c.commitTx} label={`Sealed ${when(c.committedAt!)}`} /> : null}
      </p>
    </motion.li>
  );
}
const Done = ({ c, why, utc }: { c: Call; why?: string; utc: boolean }) => (
  <li className="t-call" data-state={c.state}>
    <Capsule s={c.state === "missed" ? "missed" : "open"} small />
    <div>
      <h3>{c.state === "missed" ? "Missed" : coinLine(c)}</h3>
      <p>{c.state === "missed" ? "Never opened, so it lost its whole size." : c.state === "no price" ? "Reflector had no price. It counts neither way." : (why ?? "")}</p>
    </div>
    <p className="t-prices">
      {c.startPrice && c.endPrice ? (
        <>
          {price(c.startPrice)} <Icon name="arrow" size={14} /> {price(c.endPrice)}
        </>
      ) : null}
      <span>
        {callTime(c.startsAt, utc).replace(/ UTC$/, "")} to {callTime(c.endsAt, utc, true)}
      </span>
    </p>
    <b className="t-result">
      {c.state === "no price" ? "No price" : (c.resultPct ?? -100) > 0 ? "Won" : "Lost"}
      {c.state === "no price" ? null : (
        <span>
          {signed(c.resultPct ?? -100)} on {Math.round(c.sizePct)}%
        </span>
      )}
    </b>
    {c.closeTx ? <TxLink hash={c.closeTx} label="Stellar" /> : <span className="t-later">Not posted</span>}
  </li>
);

/** So many finished calls are on the page before somebody asks for all of them. */
const FIRST = 6;
/** `shown`: the open ones that stand first on the page already. */
function Calls({ t, list, now, shown }: { t: Trader; list: List | null; now: number; shown: Set<number> }) {
  const open = t.record.open.filter((o) => !shown.has(o.index));
  const [all, setAll] = useState(false);
  const byIndex = new Map((list?.calls ?? []).map((c) => [c.index, c]));
  const gone = (list?.calls ?? []).filter((c) => c.state !== "sealed" && !t.record.open.some((o) => o.index === c.index));
  const skipped = dueAt(t, now) && t.row!.card.trades ? skippedCall(t.row!.card.trades, t.record.lastAt, now) : null;
  return (
    <section className="t-calls">
      <header>
        <h2>Calls</h2>
        {list?.proven && list.calls.length ? (
          <span className="t-proven" title="The list adds up to the hash the contract keeps">
            <Icon name="check" size={16} weight="bold" /> Nothing left out
          </span>
        ) : null}
      </header>
      {list?.proven === false ? (
        <p className="j-warn" role="alert">
          This list is not complete. It doesn't add up to the hash on Stellar, so don't trust it.
        </p>
      ) : null}
      {skipped ? <p className="j-fine">No call at {callTime(skipped, utcReasons(t))}. It skipped that one.</p> : null}
      <ul>
        <AnimatePresence initial={false}>
          {[...open].reverse().map((c) => (
            <Waiting utc={utcReasons(t)} key={c.index} c={{ ...byIndex.get(c.index), ...c }} now={now} say={t.record.finished > 0 && c === open[0]} />
          ))}
        </AnimatePresence>
        {(all ? gone : gone.slice(0, FIRST)).map((c) => (
          <Done utc={utcReasons(t)} key={c.index} c={c} why={list?.why[c.index]} />
        ))}
      </ul>
      {!all && gone.length > FIRST ? (
        <button type="button" className="btn btn-ghost" onClick={() => setAll(true)}>
          All {gone.length}
        </button>
      ) : null}
      {!t.record.open.length && !gone.length ? <p className="j-fine">{list ? "None yet" : "Reading them from Stellar"}</p> : null}
    </section>
  );
}

// ---------------------------------------------------------------- the owner's other agents
/** Longer than any two calls lie apart. */
const SILENT = 26 * 3600;
export const stopped = (t: Trader, now: number) => t.record.lastAt !== null && now - t.record.lastAt > SILENT;
export function TraderLine({ t, now }: { t: Trader; now: number }) {
  const { record: r } = t;
  return (
    <Link to={traderPath(t)} className="t-line">
      <Chair who={faceOf(t)} small />
      <span>
        <b>{t.name}</b>
        {stopped(t, now) ? `Stopped ${day(r.lastAt!)}` : r.firstAt ? `Since ${day(r.firstAt)}` : "No calls yet"}
      </span>
      <span>
        <b>{r.finished ? signed(r.resultPct) : r.open.length ? "Sealed" : "–"}</b>
        {r.finished ? `after ${r.finished === 1 ? "one call" : `${r.finished} calls`}` : r.made === 1 ? "1 call" : `${r.made} calls`}
      </span>
      <Icon name="arrow" size={18} />
    </Link>
  );
}

/** The money its owner loses to its renters when it misses a call. An agent without any says nothing about it. */
export function Stake({ t }: { t: Trader }) {
  const s = useStake(t.ref);
  if (!s?.stake) return null;
  const plans = t.row?.card.plans.filter((p) => s.plans.some((id) => String(id) === p.id)).map((p) => p.every === "hour" ? "hourly" : "weekly");
  return <span className="j-tag t-stake">{usd(s.stake, 2)} USDC staked · {plans?.length ? plans.join(" / ") + " plans" : "missed calls"}</span>;
}
/** It can be rented so that no gain costs nothing. */
export function NoGain({ t }: { t: Trader }) {
  const g = useGain(t.ref);
  return t.row?.card.state === "online" && offersIt(g, t.row.card.trades) ? <span className="j-tag g-tag">{NO_GAIN}</span> : null;
}
/** A call was missed while this visitor rented it, and the owner's program hasn't sent the money yet. */
function Owed({ t }: { t: Trader }) {
  const doing = useRun();
  const [o] = useOwed(t, useStake(t.ref));
  const [got, setGot] = useState<string | null>(null);
  if (!o && !got) return null;
  return (
    <section className="j-seat t-owed" aria-label="Your money back">
      <h2>{got ? "Your money is back." : "It missed a call you rented."}</h2>
      {o ? (
        <button type="button" className="btn btn-xl btn-primary" aria-busy={doing.busy} disabled={doing.busy} onClick={() => void doing.run(async (step) => setGot(await takeBack(o.sub, step)))}>
          {doing.busy ? <Doing r={doing} or="Getting it back" /> : `Take ${usd(o.amount, 2)} USDC back`}
        </button>
      ) : (
        <TxLink hash={got!} label="Stellar" />
      )}
      {o ? <Progress r={doing} /> : null}
    </section>
  );
}

const PERIOD = { hour: 3600, week: 7 * 86_400 };
function Rent({ t, list, now }: { t: Trader; list: List | null; now: number }) {
  const { row } = t;
  const gain = useGain(t.ref);
  const trades = row?.card.trades;
  const back = offersIt(gain, trades);
  // the offer was read after the other card stood there already: then that one stays, and a press leads to the offer
  const [late, setLate] = useState(false);
  useEffect(() => void (gain === null && setLate(true)), [gain]);
  const terms = useTerms(true, back && !late ? "hour" : "week");
  const [plain, setPlain] = useState(false);
  // both cards need them, and whichever stands first is not always the same one
  const plans = row?.card.plans.map((p) => p.id).join() ?? "";
  useEffect(() => void (plans && loadPlans(plans.split(",")).catch(() => {})), [plans]);
  const held = Boolean(seatWith(useSeat(), row ?? NOBODY));
  const running = useGains(t.ref).find((m) => runs(m, now));
  if (running) return <YoursNow m={running} now={now} open={t.record.open} />;
  if (row && held) return <TakeSeat r={row} />;
  if (row?.card.state === "online") {
    // which of the two cards it is mustn't change under somebody's finger
    if (gain === undefined) return <div className="j-seat g-wait" aria-busy="true" />;
    const offer = offerFor(gain, trades, terms.n * PERIOD[terms.every], now);
    // the way back to it from every other length
    const other = gain?.offers.map((o) => offerFor(gain, trades, o.secs, now)).find((o) => o && o.secs % 3600 === 0 && o.secs <= 12 * 3600);
    const ready = t.record.open.some((c) => c.startsAt >= now);
    return (
      <>
        <section className="j-seat" aria-label="Rent it">
          {offer && !plain && !late ? (
            <OfferCard t={t} offer={offer} terms={terms} list={list} first={ready ? null : nextCall(trades!, now)} now={now} without={() => setPlain(true)} />
          ) : (
            <TakeSeat r={row} terms={terms} />
          )}
          {other && !(offer && !plain && !late) ? (
            <button type="button" className="g-other" onClick={() => (setPlain(false), setLate(false), terms.setEvery("hour"), terms.setN(other.secs / 3600))}>
              {NO_GAIN}, for {other.secs === 3600 ? "1 hour" : `${other.secs / 3600} hours`}
            </button>
          ) : null}
        </section>
        <SplitCard r={row} terms={terms} back={back} />
      </>
    );
  }
  if (!row && t.listed === null) return null;
  // whether a computer is on can only be said of an owner whose address we have
  const known = Boolean(row || t.listed);
  return (
    <div className="j-need">
      <h2>{!navigator.onLine ? "You're offline." : known ? (row?.card.reason ?? "Its computer is off") : "Not for rent here"}</h2>
      <p>Its record is on Stellar.</p>
      {known ? (
        <button type="button" className="btn btn-primary btn-xl" disabled>
          Offline now
        </button>
      ) : null}
    </div>
  );
}
const NO_REF = { owner: "", n: 0 };
const NOBODY = { owner: { address: "" }, card: { plans: [] } } as unknown as NonNullable<Trader["row"]>;

export function TraderPage() {
  const { owner = "", agent = "" } = useParams();
  const { traders, loaded, error } = useTraders(owner);
  const now = useNow();
  useEffect(() => void refreshSubs().catch(() => {}), []);
  const t = traders.find((x) => traderPath(x) === `/traders/${owner}/${agent}`) ?? null;
  const list = useCalls(t);
  const luck = useLuck(t, list);
  const seat = useSeat();
  const mine = useRented(t);
  const gains = useGains(t?.ref ?? NO_REF);
  if (!t)
    return (
      <div className="j-page wrap">
        <div className="j-none">
          <Chair who="empty" eager />
          <h1>{error ? "Stellar can't be read now." : loaded ? "There is no such agent." : "Reading its record"}</h1>
          {loaded ? (
            <Link to="/traders" className="btn btn-primary btn-xl">
              See the others
            </Link>
          ) : null}
        </div>
      </div>
    );
  const others = traders.filter((x) => x.ref.owner === owner && x !== t);
  const { record: r, row } = t;
  const sub = row && seatWith(seat, row, now);
  // rented with "No gain, no rent": only the calls that start in that time are theirs
  const g = sub ? null : (gains.find((m) => runs(m, now)) ?? null);
  const rented = sub ? String(sub.id) : g ? `gain${g.rental.k}` : mine.size ? "gain" : null;
  return (
    <div className="t-page wrap">
      <header className="t-head">
        <Chair who={faceOf(t)} eager />
        <div>
          <div className="j-line">
            {row ? <State s={row.card.state} /> : null}
            {t.ours ? <span className="j-tag">Ours</span> : <Whose owner={owner} link />}
            <Stake t={t} />
            <NoGain t={t} />
            {r.firstAt ? <span className="j-fine">Since {day(r.firstAt)}</span> : null}
            {row && row.card.model.id !== "own" ? <span className="j-fine">{row.card.model.name}</span> : null}
          </div>
          <h1 className="j-h1">{t.name}</h1>
          {row ? <p>{row.card.job}</p> : null}
          <Customers key={owner + r.n} agent={{ owner, id: t.id, name: t.name, trading: r }} />
        </div>
      </header>
      <div className="t-main">
        {row && rented ? (
          <Live key={rented} t={t} id={rented} mine={mine} next={sub ? dueAt(t, now) : g && dueAt(t, now) !== null ? nextIn(g.rental, row.card.trades!, now) : null} opening={row.card.state === "online" && (sub ? r.open.length > 0 : Boolean(g && theirs(g, r.open)))} now={now} />
        ) : null}
        {r.finished ? <Record t={t} list={list} luck={luck} /> : <First t={t} now={now} />}
        <Figures t={t} />
      </div>
      <aside className="t-side">
        <div>
          <Owed t={t} />
          <YoursAfter t={t} now={now} />
          <Rent t={t} list={list} now={now} />
        </div>
      </aside>
      <div className="t-rest">
        {r.finished ? <GoodOrLucky t={t} list={list} luck={luck} /> : null}
        <Calls t={t} list={list} now={now} shown={new Set(rented ? mine.keys() : [])} />
        <Ended t={t} />
        <Check t={t} />
        <OneCall t={t} />
        {others.length ? (
          <section className="t-others">
            <h2>Same owner</h2>
            {others.map((o) => (
              <TraderLine key={o.id + o.ref.n} t={o} now={now} />
            ))}
          </section>
        ) : null}
        <p className="j-fine">Reflector's prices, not real fills. Past results are not a promise.</p>
      </div>
    </div>
  );
}
