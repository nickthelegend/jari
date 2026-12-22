/** One agent: ask it something for a few cents first; take a seat if you like it. */
import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import type { Plan } from "@jari/sdk";
import { Chair, Composer, Meter, Pick, State, per100, sitter } from "../ui/Seat";
import { Icon, TxLink } from "../ui/primitives";
import { usd } from "../data/format";
import { errText } from "../data/chain";
import { chatPath, findAgent, useNodes, type AgentRow } from "../data/nodes";
import { LIMITS, askAgent, cancelSeat, getModel, left, loadPlans, nowSecs, openLimit, refreshLimits, refreshSubs, seatEnds, seatWith, spent, subscribe, useSeat, type Step } from "../data/seat";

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

function TakeSeat({ r }: { r: AgentRow }) {
  const seat = useSeat();
  const now = useNow();
  const [every, setEvery] = useState<"hour" | "week">("hour");
  const [n, setN] = useState(3);
  const [steps, setSteps] = useState<Step[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [back, setBack] = useState<{ hash: string; back: bigint } | null>(null);
  const ids = r.card.plans.map((p) => p.id).join();
  useEffect(() => void loadPlans(ids ? ids.split(",") : []).catch((e) => setError(errText(e))), [ids]);
  const step = (s: Step) => setSteps((x) => (x.some((y) => y.id === s.id) ? x.map((y) => (y.id === s.id ? s : y)) : [...x, s]));
  const run = async (job: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await job();
    } catch (e) {
      setError(errText(e));
      setSteps((x) => x.map((s) => (s.ok === undefined ? { ...s, ok: false } : s)));
    }
    setBusy(false);
  };
  const mine = seatWith(seat, r, now);
  if (mine) {
    const ends = seatEnds(mine);
    const begun = Math.floor((now - Number(mine.start)) / Number(mine.periodSecs)) + 1;
    const rest = BigInt(Math.max(0, mine.periods - begun)) * mine.pricePerPeriod;
    return (
      <section className="j-seat is-yours" aria-label="Your seat">
        <Chair who="you" />
        <h2>Your seat</h2>
        <b className="j-num">{clock(Math.max(0, ends - now))}</b>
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
  const offered = r.card.plans.find((p) => p.every === every);
  const plan: Plan | undefined = offered && seat.plans[offered.id];
  const good = plan && plan.provider === r.owner.address;
  const total = good ? plan.pricePerPeriod * BigInt(n) : null;
  const free = r.card.seats.total - r.card.seats.taken;
  const seats = (
    <ul className="j-row3" aria-label={`${free} of ${r.card.seats.total} seats free`}>
      {Array.from({ length: r.card.seats.total }, (_, i) => (
        <li key={i} data-taken={i < r.card.seats.taken ? "" : undefined}>
          <Chair who={i < r.card.seats.taken ? "other" : "empty"} />
        </li>
      ))}
    </ul>
  );
  if (!free && !busy)
    return (
      <section className="j-seat" aria-label="Seats">
        <h2>Every seat is taken</h2>
        {seats}
      </section>
    );
  return (
    <section className="j-seat" aria-label="Take a seat">
      <h2>Take a seat</h2>
      {seats}
      <Pick label="Pay by the" value={every} onChange={(v) => (setEvery(v), setN(v === "hour" ? 3 : 1))} options={[["hour", "Hour"], ["week", "Week"]]} />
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
      {good ? <p className="j-fine">{`${plan.callsPerPeriod} answers each ${every}. Cancel returns the ${every}s that haven't begun.`}</p> : null}
      <button type="button" className="btn btn-primary btn-xl" disabled={!total || busy} onClick={() => total && void run(() => subscribe(r, plan!, n, step))}>
        {busy ? "Subscribing" : !offered ? "Plans are being listed" : total ? `Subscribe, ${usd(total, 2)} USDC` : "Reading the price"}
      </button>
      {total ? <p className="j-fine">Most you can lose: {usd(total, 2)} USDC</p> : null}
      {steps.length ? <Steps steps={steps} /> : null}
      {error ? (
        <p className="j-warn" role="alert">
          {error}
        </p>
      ) : null}
    </section>
  );
}

export function AgentPage() {
  const { owner = "", agent = "" } = useParams();
  const n = useNodes();
  const go = useNavigate();
  const seat = useSeat();
  const [text, setText] = useState("");
  const [limit, setLimit] = useState<(typeof LIMITS)[number]>("0.10");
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
  const mine = seatWith(seat, r);
  const open = openLimit(seat, r);
  const ask = () => {
    void askAgent(r, text, limit);
    void go(chatPath(r));
  };
  return (
    <div className="j-agent wrap">
      <div className="j-stage">
        <Chair {...sitter(card)} eager />
      </div>
      <div className="j-side">
        <header>
          <State s={card.state} />
          <h1 className="j-h1">{card.name}</h1>
          <p>{card.job}</p>
          <p className="j-fine">
            {card.model.name}
            {card.model.runs === "computer" ? ", on its owner's computer" : ""}
          </p>
        </header>
        {card.state === "online" ? (
          <section className="j-try" aria-label="Ask it something">
            <Composer value={text} onChange={setText} onSend={ask} placeholder={card.placeholder} sample={card.sample} max={24000}>
              {mine || open ? null : <Pick label="Limit, USDC" value={limit} onChange={setLimit} options={LIMIT_PICK} />}
            </Composer>
            {open && !mine ? <Meter spent={spent(open)} deposit={BigInt(open.deposit)} /> : null}
            {mine ? null : (
              <p className="j-fine">
                {per100(card.unitPrice)} USDC per 100 words. {open ? `${usd(left(open), 3)} left.` : "The rest comes back."}
              </p>
            )}
          </section>
        ) : card.state === "offline" ? (
          <div className="j-need">
            <h2>{card.reason}</h2>
          </div>
        ) : (
          <GetModel r={r} />
        )}
        {card.state === "online" || mine ? <TakeSeat r={r} /> : null}
        <Link to="/agents" className="j-quiet j-backlink">
          <Icon name="arrow" size={18} /> All agents
        </Link>
      </div>
    </div>
  );
}
