/** The conversation: ask, watch it arrive, stop it, see what it cost, take the rest back. */
import { useLayoutEffect, useEffect, useRef, useState } from "react";
import { Link, Navigate, NavLink, useParams } from "react-router";
import { AnimatePresence, m as motion } from "motion/react";
import { Chair, Composer, Meter, Pick, Receipt, sitter } from "../ui/Seat";
import { Edits } from "../ui/Edits";
import { Past } from "../ui/Past";
import { Output, Said } from "../ui/Said";
import { Icon, TxLink, Whose } from "../ui/primitives";
import { clock, usd } from "../data/format";
import { errText } from "../data/chain";
import { agentPath, chatPath, findAgent, rowsOf, useNodes, type AgentRow } from "../data/nodes";
import { LIMITS, askAgent, interruptedCost, reconcileChats, leaveChat, chatKey, isBusy, left, loadPlans, openLimit, refreshLimits, refreshSubs, seatWith, spent, stopAnswer, takeBack, takeBackAlone, useSeat, type Limit, type Turn } from "../data/seat";
import { GetModel, LIMIT_PICK, useNow, usual } from "./Agent";

function OneTurn({ r, t, limit }: { r: AgentRow; t: Turn; limit?: Limit }) {
  const writing = t.state === "writing" || t.state === "stopping";
  return (
    <li className="j-turn">
      {r.card.edits && t.parts?.length ? null : <div className="j-you">{t.asked}</div>}
      {t.steps.length ? (
        <ul className="j-steps">
          {t.steps.map((s) => (
            <li key={s.id} data-state={s.ok === undefined ? "on" : s.ok ? "ok" : "no"}>
              {s.note}
              {s.hash ? <TxLink hash={s.hash} label="Stellar" /> : null}
            </li>
          ))}
        </ul>
      ) : null}
      {t.state === "waiting" && !t.steps.some((s) => s.ok === undefined) ? <p className="j-wait">{t.ahead ? `${t.ahead} in front of you` : "Reading"}</p> : null}
      <div aria-live={writing ? "off" : "polite"} data-writing={writing ? "" : undefined}>
        {t.parts?.length ? <Edits chat={chatKey(r)} turn={t} /> : t.text ? r.card.runs ? <Output text={t.text} /> : <Said text={t.text} /> : null}
      </div>
      {t.error ? (
        <p className="j-warn" role="alert">
          {t.error.code === "checked" ? interruptedCost(t, limit) : t.error.message}
        </p>
      ) : null}
      {t.error?.code === "dear" ? <Past r={r} /> : null}
      {t.receipt && !t.receipt.words && !t.receipt.units && !t.receipt.exit ? <p className="j-fine">Stopped before the first {r.card.runs ? "second" : "word"}. Nothing to pay.</p> : null}
      {t.receipt && (t.receipt.words || t.receipt.units || t.receipt.exit) ? <Receipt turn={t} limit={limit} model={r.card.model.name} runs={r.card.runs} /> : null}
    </li>
  );
}

function Money({ r }: { r: AgentRow }) {
  const seat = useSeat();
  const now = useNow();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mine = seatWith(seat, r, now);
  const open = openLimit(seat, r);
  const alone = seat.limits.find((l) => l.owner === r.owner.address && l.closingAt && !l.closed);
  const last = seat.limits.find((l) => l.owner === r.owner.address && l.closed);
  const talking = isBusy(seat.chats[chatKey(r)]);
  const ids = r.card.plans.map((p) => p.id).join();
  useEffect(() => void loadPlans(ids ? ids.split(",") : []).catch(() => {}), [ids]);
  const run = async (job: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    await job().catch((e) => setError(errText(e)));
    setBusy(false);
  };
  if (mine) {
    const period = Math.floor((now - Number(mine.start)) / Number(mine.periodSecs));
    const plan = seat.plans[String(mine.plan)];
    return (
      <div className="j-money">
        <span className="j-fine">Your seat</span>
        <b className="j-num">{clock(Number(mine.start) + Number(mine.periodSecs) * mine.periods - now)}</b>
        {plan ? <span className="j-fine">{`${plan.periodSecs === 3600n ? "Hour" : "Week"} ${period + 1} of ${mine.periods}`}</span> : null}
        <Link to={agentPath(r)} className="btn btn-ghost">
          Manage
        </Link>
      </div>
    );
  }
  if (open)
    return (
      <div className="j-money">
        <Meter spent={spent(open)} deposit={BigInt(open.deposit)} />
        <button type="button" className="btn btn-ghost" disabled={busy || talking} onClick={() => void run(() => takeBack(open.channel))}>
          {busy ? "Sending it back" : `Take back ${usd(left(open), 3)}`}
        </button>
        {error ? (
          <>
            <p className="j-warn" role="alert">
              {error}
            </p>
            <button type="button" className="j-quiet" disabled={busy} onClick={() => void run(() => takeBackAlone(open.channel))}>
              Take it back without them
            </button>
          </>
        ) : null}
      </div>
    );
  if (alone) {
    const wait = alone.closingAt! + 5 - now;
    return (
      <div className="j-money">
        <span className="j-fine">{wait > 0 ? "Yours again in" : "The hour is over"}</span>
        <b className="j-num">{wait > 0 ? clock(wait) : usd(alone.deposit, 2)}</b>
        <span className="j-fine">{wait > 0 ? `${usd(alone.deposit, 2)} USDC, less what its owner can prove` : "USDC"}</span>
        {wait > 0 ? null : (
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void run(() => takeBackAlone(alone.channel))}>
            {busy ? "Taking it back" : "Take it back"}
          </button>
        )}
        {error ? (
          <p className="j-warn" role="alert">
            {error}
          </p>
        ) : null}
      </div>
    );
  }
  if (last?.closed)
    return (
      <motion.div className="j-money" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}>
        <span className="j-fine">Back to you</span>
        <b className="j-num">{usd(last.closed.back, 3)}</b>
        <span className="j-fine">{usd(last.closed.paid, 3)} USDC paid</span>
        {last.closed.hash ? <TxLink hash={last.closed.hash} label="On Stellar" /> : null}
      </motion.div>
    );
  return null;
}

export function Chat() {
  const { owner = "", agent = "" } = useParams();
  const n = useNodes();
  const seat = useSeat();
  const [text, setText] = useState("");
  const [picked, setLimit] = useState<(typeof LIMITS)[number]>();
  const end = useRef<HTMLDivElement>(null);
  const r = findAgent(n, owner, agent);
  const limit = picked ?? usual(r?.card);
  const key = r ? chatKey(r) : `${owner}/${agent}`;
  useLayoutEffect(() => () => leaveChat(key), [key]);
  const turns = seat.chats[key] ?? [];
  const busy = isBusy(turns);
  const last = turns.at(-1);
  useEffect(() => {
    void refreshSubs().catch(() => {});
    if (navigator.onLine) void refreshLimits().then(reconcileChats).catch(() => {});
  }, []);
  // stay with the newest words unless the person scrolled up to read
  const near = useRef(true);
  useEffect(() => {
    const on = () => (near.current = innerHeight + scrollY > document.documentElement.scrollHeight - 220);
    addEventListener("scroll", on, { passive: true });
    return () => removeEventListener("scroll", on);
  }, []);
  useEffect(() => {
    if (near.current) end.current?.scrollIntoView({ block: "end", behavior: "instant" });
  }, [turns.length, last?.text, last?.state, last?.steps.length]);
  // a conversation opens at its end; the page's own scroll to the top on a new route comes first
  useEffect(() => {
    const id = setTimeout(() => {
      near.current = true;
      end.current?.scrollIntoView({ block: "end", behavior: "instant" });
    }, 30);
    return () => clearTimeout(id);
  }, [key, n.loaded]);

  const tabs = useRef<HTMLElement>(null);
  useEffect(() => {
    // braces on purpose: in new browsers scrollIntoView returns a promise, and an effect must not
    tabs.current?.querySelector(".active")?.scrollIntoView({ block: "nearest", inline: "center" });
  }, [key, n.loaded]);

  const rows = rowsOf(n);
  if (!r) {
    if (!n.loaded) return <div className="j-page" aria-busy="true" />;
    if (!turns.length)
      return (
        <div className="j-page wrap">
          <div className="j-none">
            <Chair who="empty" off eager />
            <h1>{!navigator.onLine ? "You're offline." : n.error || n.owners.some((o) => o.address === owner && !o.info) ? "Can't check this agent now." : "No such agent."}</h1>
            <Link to="/agents" className="btn btn-primary btn-xl">
              See who's online
            </Link>
          </div>
        </div>
      );
  }
  const mine = r ? seatWith(seat, r) : null;
  const open = r ? openLimit(seat, r) : undefined;
  const send = () => {
    near.current = true;
    if (r) void askAgent(r, text, limit);
    setText("");
  };
  const ready = r?.card.state === "online";
  return (
    <div className="j-chat">
      <div className="j-talk">
        <nav className="j-who" ref={tabs} aria-label="Agents online">
          <Link to="/agents" className="j-who-back" aria-label="All agents">
            <Icon name="arrow" size={20} />
          </Link>
          {rows
            .filter((x) => x.card.state === "online" || (x.owner.address === owner && x.card.id === agent))
            .map((x) => (
              <NavLink key={chatPath(x)} to={chatPath(x)}>
                {x.card.name}
                <Whose owner={x.owner.address} />
              </NavLink>
            ))}
        </nav>
        {turns.length ? (
          <ol className="j-turns">
            {r ? turns.map((t) => <OneTurn key={t.id} r={r} t={t} limit={seat.limits.find((l) => l.channel === t.limit)} />) : null}
          </ol>
        ) : (
          <div className="j-hello">
            {r ? <Chair {...sitter(r.card)} eager /> : null}
            <h1>{r?.card.name}</h1>
          </div>
        )}
        <div ref={end} className="j-end" />
        <div className="j-dock">
          {r && !ready ? (
            r.card.state === "offline" ? (
              <p className="j-warn">{r.card.reason ?? "This agent is offline."}</p>
            ) : (
              <GetModel r={r} />
            )
          ) : r ? (
            <Composer value={text} onChange={setText} onSend={send} onStop={last?.state === "preparing" ? undefined : () => stopAnswer(key)} busy={busy} stopping={last?.state === "stopping"} placeholder={r.card.placeholder} sample={turns.length ? undefined : r.card.sample} max={r.card.maxChars ?? 24000} autoFocus>
              {mine || open || busy ? null : <Pick label="Limit, USDC" value={limit} onChange={setLimit} options={LIMIT_PICK} />}
            </Composer>
          ) : (
            <p className="j-warn">This agent is offline.</p>
          )}
          {r?.card.caution ? <p className="j-fine">{`${r.card.model.name}. ${r.card.caution}`}</p> : r ? <p className="j-fine">{`${r.card.model.name}. Check what matters.`}</p> : null}
        </div>
      </div>
      {r ? (
        <aside className="j-rail" aria-label="Your money">
          {turns.length ? (
            <Link to={agentPath(r)} aria-label={`About ${r.card.name}`}>
              <Chair {...sitter(r.card)} eager />
            </Link>
          ) : null}
          <AnimatePresence>
            <Money r={r} />
          </AnimatePresence>
        </aside>
      ) : null}
    </div>
  );
}

/** /chat on its own: the last conversation, or the first agent that can answer. */
export function ChatHome() {
  const n = useNodes();
  const seat = useSeat();
  if (!n.loaded && !rowsOf(n).length) return <div className="j-page" aria-busy="true" />;
  const last = Object.entries(seat.chats)
    .filter(([, t]) => t.length)
    .sort((a, b) => b[1].at(-1)!.at - a[1].at(-1)!.at)[0]?.[0];
  const rows = rowsOf(n);
  const to = rows.find((r) => chatKey(r) === last) ?? rows.find((r) => r.card.state === "online") ?? rows[0];
  return <Navigate to={to ? chatPath(to) : "/agents"} replace />;
}
