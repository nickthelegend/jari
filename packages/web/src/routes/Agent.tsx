/** One agent. Show its record before asking anyone to pay. */
import { StrKey } from "@stellar/stellar-sdk";
import { WorkRecord, RecordJobs } from "../ui/WorkRecord";
import { useRankings } from "../data/books";
import { Customers } from "../ui/Customers";
import { useEffect, useState } from "react";
import { Link, Navigate, useLocation, useNavigate, useParams } from "react-router";
import { OURS, newCallWithin, nextCall, seatsLeft, toUnits, type Plan, type Reach } from "@jari/sdk";
import { Chair, Composer, Meter, Pick, Seats, State, priceOf, sitter } from "../ui/Seat";
import { Icon, TxLink, Whose } from "../ui/primitives";
import { Past } from "../ui/Past";
import { Ratings, Score } from "../ui/Ratings";
import { clock, units, usd, whenIn } from "../data/format";
import { errText, useCost } from "../data/chain";
import { anyRows, chatPath, findAgent, isOurs, useNodes, type AgentRow } from "../data/nodes";
import { LIMITS, askAgent, cancelSeat, getModel, left, limitOp, loadPlans, nextSeat, nowSecs, openLimit, refreshLimits, refreshSubs, seatEnds, seatOp, seatWith, sharedBy, spent, subscribe, useSeat } from "../data/seat";
import { PART, splitPath } from "../data/splits";
import { outOfReach, useReach } from "../data/reach";
import { coverOf, recordRef, useStake } from "../data/bond";
import { takesJobs } from "../data/court";
import { Doing, Progress, Slow, Wrong, useRun } from "../ui/Run";
import { SplitCard } from "../ui/SplitCard";

/** The usual limit. An agent that hires others writes more, over several minutes: our recorded goals came to 0.26 and 0.33. */
export const usual = (card?: AgentRow["card"]): (typeof LIMITS)[number] => (card?.hires ? "0.50" : "0.10");
export const LIMIT_PICK = LIMITS.map((l) => [l, l] as const);
export function useNow(everyMs = 1000) {
  const [now, set] = useState(nowSecs());
  useEffect(() => {
    const t = setInterval(() => set(nowSecs()), everyMs);
    return () => clearInterval(t);
  }, [everyMs]);
  return now;
}

/** The model has to arrive first. Only the owner, on this computer, can start that. */
export function GetModel({ r }: { r: AgentRow }) {
  const d = r.card.download;
  const [error, setError] = useState<string | null>(null);
  const getting = r.card.state === "getting-model";
  if (!r.owner.here)
    return (
      <div className="j-need">
        <h2>Not ready yet</h2>
      </div>
    );
  return (
    <div className="j-need">
      <h2>{getting ? (d && d.got >= d.bytes ? "Checking the file" : `${((d?.got ?? 0) / 1e9).toFixed(2)} of 1.28 GB`) : `It needs ${r.card.model.name} first`}</h2>
      {getting ? (
        <span className="j-meter-bar" role="progressbar" aria-label="Model download" aria-valuenow={Math.round((100 * (d?.got ?? 0)) / (d?.bytes ?? 1))}>
          <span style={{ transform: `scaleX(${(d?.got ?? 0) / (d?.bytes ?? 1)})` }} />
        </span>
      ) : (
        <button type="button" className="btn btn-primary btn-xl" onClick={() => void getModel(r.owner.url).catch((e) => setError(errText(e)))}>
          Get it: 1.28 GB, once
        </button>
      )}
      {error || d?.error ? (
        <p className="j-warn" role="alert">
          {error ?? d?.error}
        </p>
      ) : null}
    </div>
  );
}

/** How long, picked once for the whole seat and for a part of it. */
export function useTerms(rent: boolean, first: "hour" | "week" = "week") {
  // a trading agent is worth a longer look than an hour
  const [picked, setEvery] = useState<"hour" | "week" | null>(null);
  const every = picked ?? (rent ? first : "hour");
  const [n, setN] = useState(rent ? 1 : 3);
  return { every, n, setN, setEvery: (v: "hour" | "week") => (setEvery(v), setN(v === "hour" && !rent ? 3 : 1)) };
}
export type Terms = ReturnType<typeof useTerms>;
export function HowLong({ terms: { every, setEvery, n, setN } }: { terms: Terms }) {
  return (
    <div className="j-when">
      <Pick label="Pay by the" hide value={every} onChange={setEvery} options={[["hour", "Hour"], ["week", "Week"]]} />
      <div className="j-count">
        <button type="button" aria-label={`One ${every} less`} disabled={n <= 1} onClick={() => setN(n - 1)}>
          −
        </button>
        <output>
          {n} {n === 1 ? every : `${every}s`}
        </output>
        <button type="button" aria-label={`One ${every} more`} disabled={n >= 12} onClick={() => setN(n + 1)}>
          +
        </button>
      </div>
    </div>
  );
}
/** One of our agents that follows a written rule. Anyone can work out its calls alone, so whoever pays for them hears it first. */
export const plainRule = (r: AgentRow) => Boolean(r.card.trades) && r.card.model.id === "own" && isOurs(r.owner.address);

export function CallWarning({ r, now, periods, plan }: { r: AgentRow; now: number; periods: number; plan: Plan }) {
  const trades = r.card.trades;
  if (!trades || newCallWithin(trades, now, periods * Number(plan.periodSecs))) return null;
  const every = plan.periodSecs === 3600n ? "hour" : "week";
  return (
    <p className="j-short" role="status">
      No new call in {periods === 1 ? `this ${every}` : `these ${periods} ${every}s`}. The next one is {whenIn(nextCall(trades, now))}.
    </p>
  );
}

export function TakeSeat({ r, terms }: { r: AgentRow; terms?: Terms }) {
  const seat = useSeat();
  const now = useNow();
  const rent = Boolean(r.card.trades);
  const own = useTerms(rent);
  const { every, n } = terms ?? own;
  const doing = useRun();
  const { busy, dear, error, run, setError } = doing;
  const [back, setBack] = useState<{ hash: string; back: bigint } | null>(null);
  const ids = r.card.plans.map((p) => p.id).join();
  useEffect(() => void loadPlans(ids ? ids.split(",") : []).catch((e) => setError(errText(e))), [ids]);
  const offered = r.card.plans.find((p) => p.every === every);
  const plan: Plan | undefined = offered && seat.plans[offered.id];
  const good = plan && plan.provider === r.owner.address;
  const away = r.card.state !== "online";
  const mine = seatWith(seat, r, now);
  const stake = useStake(rent ? recordRef(r) : null);
  const cover = good ? coverOf(r, stake, plan) : null;
  const fee = useCost(good && !mine && !busy && !away ? `seat:${plan.id}:${n}:${Boolean(cover)}` : null, () => seatOp(plan!.id, n, cover));
  const reach = useReach(fee, good ? plan.pricePerPeriod * BigInt(n) : 0n);
  if (mine) {
    const split = sharedBy(seat, mine);
    const ends = seatEnds(mine);
    const begun = Math.floor((now - Number(mine.start)) / Number(mine.periodSecs)) + 1;
    const rest = BigInt(Math.max(0, mine.periods - begun)) * mine.pricePerPeriod;
    return (
      <section className="j-seat is-yours" aria-label="Your seat">
        <Chair who="you" small />
        <div>
          <h2>{split ? `You have ${PART[split.seats]} of it` : rent ? "You rent it" : "Your seat"}</h2>
          <b className="j-num">{clock(Math.max(0, ends - now))}</b>
        </div>
        {split ? (
          <Link to={splitPath(split.id)} className="btn btn-ghost">
            See who's in
          </Link>
        ) : mine.status === "Active" && rest > 0n ? (
          <button type="button" className="btn btn-ghost" aria-busy={busy} disabled={busy} onClick={() => void run(async (step) => setBack(await cancelSeat(mine.id, step)))}>
            {busy ? <Doing r={doing} or="Cancelling" /> : `Cancel, ${usd(rest, 2)} USDC back`}
          </button>
        ) : null}
        {back ? (
          <p className="j-ok">
            {usd(back.back, 2)} USDC is back. <TxLink hash={back.hash} label="Stellar" />
          </p>
        ) : null}
        <Slow r={doing} />
        <Wrong text={error} />
      </section>
    );
  }
  const total = good ? plan.pricePerPeriod * BigInt(n) : null;
  const full = seatsLeft(r.card.seats) === 0;
  return (
    <>
      <div className="j-terms">
        <p className="j-price">
          <b>{good ? usd(plan.pricePerPeriod, 2) : "…"}</b> USDC / {every}
        </p>
        <Seats {...r.card.seats} />
      </div>
      {!full || busy ? (
        <>
          <HowLong terms={terms ?? own} />
          <p className="j-fine">
            {!good ? (offered ? "Reading the price" : "Its plans are being listed") : rent ? "You see each call before it starts. It doesn't trade for you." : `${plan.callsPerPeriod} ${plan.callsPerPeriod === 1 ? "answer" : "answers"} each ${every}.`}
            {good && plainRule(r) ? (
              <>
                {" "}
                <Link to="/docs#rules">Its rule is public.</Link>
              </>
            ) : null}
            {!good ? null : n === 1 ? " You can’t cancel this term." : ` Cancel returns unstarted ${every}s.`}
          </p>
          {stake?.stake && good ? <p className="j-cover">{cover ? `Missed call? One ${every} refunded per rental.` : !stake.plans.includes(plan.id) ? `${every === "hour" ? "Hourly" : "Weekly"} rentals exclude missed-call refunds.` : `${usd(stake.stake - stake.held, 2)} USDC free. Missed-call cover needs ${usd(plan.pricePerPeriod, 2)} USDC. This rental wouldn't be covered.`}</p> : null}
          {good && !away && !busy ? <CallWarning r={r} now={now} periods={n} plan={plan} /> : null}
          <Short reach={busy ? null : reach} trades={rent} />
          <button type="button" className="btn btn-primary btn-xl" aria-busy={busy} disabled={!total || busy || away || outOfReach(reach)} onClick={() => total && void run((step) => subscribe(r, plan!, n, step, cover))}>
            {away && !busy ? "Offline now" : busy ? <Doing r={doing} or={rent ? "Renting" : "Subscribing"} /> : `${rent ? "Rent" : "Subscribe"}${total ? `, ${usd(total, 2)} USDC` : ""}`}
          </button>
          <Most usdc={rent ? undefined : total === null ? "…" : usd(total, 2)} fee={fee} />
        </>
      ) : (
        <Full r={r} now={now} />
      )}
      <Progress r={doing} />
      {dear || reach === "nobody" ? <Past r={r} /> : null}
    </>
  );
}

/** No seat left: when the next one is free, and a trading agent that has one now. */
function Full({ r, now }: { r: AgentRow; now: number }) {
  const next = nextSeat(useSeat(), r, now);
  const other = anyRows(useNodes()).find((x) => r.card.trades && x.card.trades && x.card.state === "online" && seatsLeft(x.card.seats));
  useEffect(() => void refreshSubs().catch(() => {}), []); // others took seats since this page was opened
  return (
    <>
      <h2>Every seat is taken</h2>
      {next ? <p className="j-fine">The next one is free {whenIn(next)}.</p> : null}
      {other ? (
        <Link to={`/traders/${other.owner.address}/${other.card.id}`} className="btn btn-primary btn-xl">
          See {other.card.name}, {seatsLeft(other.card.seats)} left
        </Link>
      ) : null}
    </>
  );
}

/** Above a button that the wallet can't pay for as it is: what happens, or what to do. */
export const Short = ({ reach, trades }: { reach: Reach | null; trades: boolean }) =>
  reach === null || reach === "has it" ? null : (
    <p className="j-short" role="status">
      {reach === "top-up" ? "The faucet gives you more test XLM first." : reach === "new wallet" ? "This wallet is used up: open Jari in a private window." : trades ? "Too dear to store today. Finished calls are free to read." : "Too dear to store today. Here is a real past run."}
    </p>
  );

/** `fee` is what Stellar asks to store it at this minute; it gives back what it doesn't use, about a seventh. Testnet's faucet pays it. */
export const Most = ({ usdc, fee }: { usdc?: string; fee?: bigint | null }) => (
  <p className="j-most">
    {usdc ? `Most you can lose: ${usdc} USDC` : null}
    {fee ? <span>{`Fee: up to ${fee < 100_000_000n ? units(fee + 99_999n, 2) : units(fee + 9_999_999n, 0)} test XLM`}</span> : null}
  </p>
);

/** Pay by the word: a limit, a question, and the rest comes back. */
function AskOnce({ r }: { r: AgentRow }) {
  const seat = useSeat();
  const go = useNavigate();
  const [text, setText] = useState<string>(useLocation().state?.goal ?? "");
  const [limit, setLimit] = useState(usual(r.card));
  const mine = seatWith(seat, r);
  const open = openLimit(seat, r);
  const { card } = r;
  const fee = useCost(mine || open ? null : `limit:${r.owner.address}/${card.id}:${limit}`, () => limitOp(r, limit));
  const reach = useReach(fee, toUnits(limit));
  const ask = async () => {
    await go(chatPath(r));
    if (location.pathname === chatPath(r)) void askAgent(r, text, limit);
  };
  const box = (
    <Composer value={text} onChange={setText} onSend={ask} placeholder={card.placeholder} sample={card.sample} max={card.maxChars ?? 24000}>
      {mine || open ? null : <Pick label="Limit, USDC" value={limit} onChange={setLimit} options={LIMIT_PICK} />}
    </Composer>
  );
  if (mine) return box;
  return (
    <>
      <div className="j-terms">
        <p className="j-price">
          <b>{priceOf(card)[0]}</b> USDC / {priceOf(card)[1]}
        </p>
      </div>
      {open ? <Meter spent={spent(open)} deposit={BigInt(open.deposit)} /> : null}
      <Short reach={reach} trades={false} />
      {outOfReach(reach) ? null : box}
      <p className="j-fine">Stop when you like. The rest comes back.</p>
      <Most usdc={open ? usd(open.deposit, 2) : limit} fee={fee} />
      {reach === "nobody" ? <Past r={r} /> : null}
    </>
  );
}

const WAYS = [["seat", "Subscribe"], ["once", "Ask once"]] as const;
/** Both ways to pay, on one card. */
function Deal({ r }: { r: AgentRow }) {
  const seat = useSeat();
  const terms = useTerms(false);
  const full = seatsLeft(r.card.seats) === 0;
  const [picked, pick] = useState<(typeof WAYS)[number][0] | null>(null);
  const goal = useLocation().state?.goal;
  const way = r.card.wordOnly ? "once" : (picked ?? (goal?.trim() || full || openLimit(seat, r) ? "once" : "seat"));
  if (seatWith(seat, r))
    return (
      <>
        <AskOnce r={r} />
        <TakeSeat r={r} />
      </>
    );
  return (
    <>
    <section className="j-seat" aria-label="Ways to pay">
      {r.card.wordOnly ? null : <Pick label="How to pay" hide big value={way} onChange={pick} options={WAYS} />}
      {way === "seat" ? <TakeSeat r={r} terms={terms} /> : <AskOnce r={r} />}
    </section>
    {r.card.wordOnly ? null : <SplitCard r={r} terms={terms} />}
    </>
  );
}

export function AgentPage() {
  const { owner = "", agent = "" } = useParams();
  const entry = useLocation().key;
  const n = useNodes();
  useEffect(() => {
    void refreshSubs().catch(() => {});
    void refreshLimits().catch(() => {});
  }, []);
  const r = findAgent(n, owner, agent);
  const ranks = useRankings(n, owner, agent);
  const record = ranks.data?.find((x) => x.owner === owner && x.agent === agent);
  if (!StrKey.isValidEd25519PublicKey(owner)) return <div className="j-page wrap j-none"><h1>No such agent.</h1><Link to="/agents">See who’s online</Link></div>;
  if (!r && record) return (
    <div className="j-page wrap j-side">
      <div className="j-overview">
        <header>
          <div className="j-line"><span>Offline now</span><Whose owner={owner} link /></div>
          <h1 className="j-h1">{record.name}</h1>
        </header>
        <WorkRecord record={record} />
        <Customers agent={{ owner, id: agent, name: record.name }} />
      </div>
      <RecordJobs owner={owner} agent={agent} record={record} />
    </div>
  );
  if (!r)
    return (
      <div className="j-page wrap">
        <div className="j-none">
          <Chair who="empty" eager />
          <h1>{!n.loaded || ranks.status === "loading" ? "Looking for it" : !navigator.onLine ? "You're offline." : n.error || ranks.error || n.owners.some((o) => o.address === owner && !o.info) ? "Can't check this agent now." : "No such agent."}</h1>
          {n.loaded ? (
            <Link to="/agents" className="btn btn-primary btn-xl">
              See who's online
            </Link>
          ) : null}
        </div>
      </div>
    );
  const { card } = r;
  if (card.trades) return <Navigate to={`/traders/${owner}/${agent}`} replace />;
  return (
    <div className="j-agent wrap">
      <div className="j-stage">
        <Chair {...sitter(card)} eager />
      </div>
      <div className="j-side">
        <div className="j-overview">
          <header>
            <div className="j-line">
              <State s={card.state} />
              <Whose owner={r.owner.address} link />
              <Score r={r} />
            </div>
            <h1 className="j-h1">{card.name}</h1>
            <p>{card.job}</p>
          </header>
          <WorkRecord record={record} error={ranks.error} />
          <Customers key={owner + agent} agent={{ owner, id: card.id, name: card.name }} />
        </div>
        <div id="hire">
          {OURS.includes(owner) && agent === "reviewer" ? (
            <p className="j-fine">
              Our server may run your code. Claude chooses commands. Shell and Node use Linux bubblewrap. No external network. 30 seconds per command.{" "}
              <Link to="/docs#code-reviewer">Execution limits</Link>
            </p>
          ) : null}
          {card.hires ? (
            <p className="j-hires">
              Its hiring budget covers {usd(BigInt(card.hires.spends), 2)} USDC. <Link to="/team#hired">Who it hired</Link>
            </p>
          ) : null}
          {card.state === "online" ? (
            <Deal key={entry} r={r} />
          ) : card.state === "offline" ? (
            <>
              <div className="j-need">
                <h2>{card.reason}</h2>
                <button type="button" className="btn btn-primary btn-xl" disabled>
                  Offline now
                </button>
              </div>
              <YourSeat r={r} />
              <Past r={r} />
            </>
          ) : (
            <GetModel r={r} />
          )}
          {takesJobs(r) ? (
            <Link to={`/work?agent=${owner}/${agent}`} className="btn btn-outline">
              Hire for a whole job
            </Link>
          ) : null}
        </div>
        <p className="j-fine">
          {card.model.name}
          {card.model.runs === "computer" ? ", on its owner's computer" : ""}
        </p>
        {card.hires ? <p className="j-fine">Hired agents read their part. Answers can be wrong.</p> : null}
        <RecordJobs owner={owner} agent={agent} record={record} />
        <Ratings r={r} />
        <Link to="/agents" className="j-quiet j-backlink">
          <Icon name="arrow" size={18} /> All agents
        </Link>
      </div>
    </div>
  );
}
/** Someone who holds a seat can cancel it even while the agent is away. */
const YourSeat = ({ r }: { r: AgentRow }) => (seatWith(useSeat(), r) ? <TakeSeat r={r} /> : null);
