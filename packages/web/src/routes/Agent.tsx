/** One agent: take a seat, or ask it one thing. Both are on the first screen. */
import { useEffect, useState } from "react";
import { Link, Navigate, useNavigate, useParams } from "react-router";
import type { Plan } from "@jari/sdk";
import { Chair, Composer, Meter, Pick, Seats, State, per100, sitter } from "../ui/Seat";
import { Icon, TxLink } from "../ui/primitives";
import { Past } from "../ui/Past";
import { Ratings, Score } from "../ui/Ratings";
import { units, usd } from "../data/format";
import { errText, useCost } from "../data/chain";
import { chatPath, findAgent, useNodes, type AgentRow } from "../data/nodes";
import { LIMITS, askAgent, cancelSeat, getModel, left, limitOp, loadPlans, nowSecs, openLimit, refreshLimits, refreshSubs, seatEnds, seatOp, seatWith, spent, subscribe, tooDear, useSeat, type Step } from "../data/seat";

export const LIMIT_PICK = LIMITS.map((l) => [l, l] as const);
export const clock = (secs: number) => {
  const d = Math.floor(secs / 86400);
  const h = Math.floor((secs % 86400) / 3600);
  const m = Math.floor((secs % 3600) / 60);
  return d ? `${d} d ${h} h` : h ? `${h} h ${m} min` : `${m}:${String(Math.floor(secs % 60)).padStart(2, "0")}`;
};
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

function Steps({ steps }: { steps: Step[] }) {
  return (
    <ul className="j-steps" aria-live="polite">
      {steps.map((s) => (
        <li key={s.id} data-state={s.ok === undefined ? "on" : s.ok ? "ok" : "no"}>
          {s.note}
          {s.hash ? <TxLink hash={s.hash} label="Stellar" /> : null}
        </li>
      ))}
    </ul>
  );
}

export function TakeSeat({ r }: { r: AgentRow }) {
  const seat = useSeat();
  const now = useNow();
  // a trading agent is worth a longer look than an hour
  const rent = Boolean(r.card.trades);
  const [every, setEvery] = useState<"hour" | "week">(rent ? "week" : "hour");
  const [n, setN] = useState(rent ? 1 : 3);
  const [steps, setSteps] = useState<Step[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dear, setDear] = useState(false);
  const [back, setBack] = useState<{ hash: string; back: bigint } | null>(null);
  const ids = r.card.plans.map((p) => p.id).join();
  useEffect(() => void loadPlans(ids ? ids.split(",") : []).catch((e) => setError(errText(e))), [ids]);
  const step = (s: Step) => setSteps((x) => (x.some((y) => y.id === s.id) ? x.map((y) => (y.id === s.id ? s : y)) : [...x, s]));
  const run = async (job: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    setDear(false);
    try {
      await job();
    } catch (e) {
      setError(errText(e));
      setDear(tooDear(e));
      setSteps((x) => x.map((s) => (s.ok === undefined ? { ...s, ok: false } : s)));
    }
    setBusy(false);
  };
  const offered = r.card.plans.find((p) => p.every === every);
  const plan: Plan | undefined = offered && seat.plans[offered.id];
  const good = plan && plan.provider === r.owner.address;
  const mine = seatWith(seat, r, now);
  const fee = useCost(good && !mine && !busy ? `seat:${plan.id}:${n}` : null, () => seatOp(plan!.id, n));
  if (mine) {
    const ends = seatEnds(mine);
    const begun = Math.floor((now - Number(mine.start)) / Number(mine.periodSecs)) + 1;
    const rest = BigInt(Math.max(0, mine.periods - begun)) * mine.pricePerPeriod;
    return (
      <section className="j-seat is-yours" aria-label="Your seat">
        <Chair who="you" />
        <div>
          <h2>{rent ? "You rent it" : "Your seat"}</h2>
          <b className="j-num">{clock(Math.max(0, ends - now))}</b>
        </div>
        {mine.status === "Active" && rest > 0n ? (
          <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => void run(async () => setBack(await cancelSeat(mine.id)))}>
            {busy ? "Cancelling" : `Cancel, ${usd(rest, 2)} USDC back`}
          </button>
        ) : null}
        {back ? (
          <p className="j-ok">
            {usd(back.back, 2)} USDC is back. <TxLink hash={back.hash} label="Stellar" />
          </p>
        ) : null}
        {error ? (
          <p className="j-warn" role="alert">
            {error}
          </p>
        ) : null}
      </section>
    );
  }
  const total = good ? plan.pricePerPeriod * BigInt(n) : null;
  const free = r.card.seats.total - r.card.seats.taken;
  return (
    <>
      <div className="j-terms">
        <p className="j-price">
          <b>{good ? usd(plan.pricePerPeriod, 2) : "…"}</b> USDC / {every}
        </p>
        <Seats {...r.card.seats} />
      </div>
      {free || busy ? (
        <>
          <div className="j-when">
            <Pick label="Pay by the" hide value={every} onChange={(v) => (setEvery(v), setN(v === "hour" && !rent ? 3 : 1))} options={[["hour", "Hour"], ["week", "Week"]]} />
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
          <p className="j-fine">{good ? `${rent ? "You see each call the moment it is sealed." : `${plan.callsPerPeriod} answers each ${every}.`}${rent && n < 2 ? "" : ` Cancel returns the ${every}s that haven't begun.`}` : offered ? "Reading the price" : "Its plans are being listed"}</p>
          <button type="button" className="btn btn-primary btn-xl" disabled={!total || busy} onClick={() => total && void run(() => subscribe(r, plan!, n, step))}>
            {busy ? (rent ? "Renting" : "Subscribing") : `${rent ? "Rent" : "Subscribe"}${total ? `, ${usd(total, 2)} USDC` : ""}`}
          </button>
          <Most usdc={total === null ? "…" : usd(total, 2)} fee={fee} word={rent ? "You pay" : undefined} />
        </>
      ) : (
        <h2>Every seat is taken</h2>
      )}
      {steps.length ? <Steps steps={steps} /> : null}
      {error ? (
        <p className="j-warn" role="alert">
          {error}
        </p>
      ) : null}
      {dear ? <Past agent={r.card.id} /> : null}
    </>
  );
}

/** `fee` is what Stellar takes to store it at this minute. Testnet's faucet gives it. */
const Most = ({ usdc, fee, word = "Most you can lose" }: { usdc: string; fee?: bigint | null; word?: string }) => (
  <p className="j-most">
    {word}: {usdc} USDC
    {fee ? <span>{`Network fee: ${units(fee, 0)} free test XLM`}</span> : null}
  </p>
);

/** Pay by the word: a limit, a question, and the rest comes back. */
function AskOnce({ r }: { r: AgentRow }) {
  const seat = useSeat();
  const go = useNavigate();
  const [text, setText] = useState("");
  const [limit, setLimit] = useState<(typeof LIMITS)[number]>("0.10");
  const mine = seatWith(seat, r);
  const open = openLimit(seat, r);
  const { card } = r;
  const fee = useCost(mine || open ? null : `limit:${r.owner.address}/${card.id}:${limit}`, () => limitOp(r, limit));
  const ask = () => {
    void askAgent(r, text, limit);
    void go(chatPath(r));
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
          <b>{per100(card.unitPrice)}</b> USDC / 100 words
        </p>
      </div>
      {open ? <Meter spent={spent(open)} deposit={BigInt(open.deposit)} /> : null}
      {box}
      <p className="j-fine">Stop when you like. The rest comes back.</p>
      <Most usdc={open ? usd(open.deposit, 2) : limit} fee={fee} />
    </>
  );
}

const WAYS = [["seat", "Subscribe"], ["once", "Ask once"]] as const;
/** Both ways to pay, on one card. */
function Deal({ r }: { r: AgentRow }) {
  const seat = useSeat();
  const full = r.card.seats.taken >= r.card.seats.total;
  const [picked, pick] = useState<(typeof WAYS)[number][0] | null>(null);
  const way = r.card.wordOnly ? "once" : (picked ?? (full || openLimit(seat, r) ? "once" : "seat"));
  if (seatWith(seat, r))
    return (
      <>
        <AskOnce r={r} />
        <TakeSeat r={r} />
      </>
    );
  return (
    <section className="j-seat" aria-label="Ways to pay">
      {r.card.wordOnly ? null : <Pick label="How to pay" hide big value={way} onChange={pick} options={WAYS} />}
      {way === "seat" ? <TakeSeat r={r} /> : <AskOnce r={r} />}
    </section>
  );
}

export function AgentPage() {
  const { owner = "", agent = "" } = useParams();
  const n = useNodes();
  useEffect(() => {
    void refreshSubs().catch(() => {});
    void refreshLimits().catch(() => {});
  }, []);
  const r = findAgent(n, owner, agent);
  if (!r)
    return (
      <div className="j-page wrap">
        <div className="j-none">
          <Chair who="empty" eager />
          <h1>{n.loaded ? "This agent is offline." : "Looking for it"}</h1>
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
        <header>
          <div className="j-line">
            <State s={card.state} />
            <Score r={r} />
          </div>
          <h1 className="j-h1">{card.name}</h1>
          <p>{card.job}</p>
          <p className="j-fine">
            {card.model.name}
            {card.model.runs === "computer" ? ", on its owner's computer" : ""}
          </p>
        </header>
        {card.state === "online" ? (
          <Deal r={r} />
        ) : card.state === "offline" ? (
          <>
            <div className="j-need">
              <h2>{card.reason}</h2>
            </div>
            <YourSeat r={r} />
            <Past agent={card.id} />
          </>
        ) : (
          <GetModel r={r} />
        )}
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
