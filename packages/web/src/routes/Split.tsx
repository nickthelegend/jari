/** Splitting a subscription: take a free place, pick an agent, or open the page a friend sent you. */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useParams } from "react-router";
import { answersEach, partOf, seatsLeft, type Split as SplitT } from "@jari/sdk";
import { Chair, CutSeat, Pick, State, sitter, type Place } from "../ui/Seat";
import { Icon, TxLink, Whose } from "../ui/primitives";
import { Doing, Progress, useRun } from "../ui/Run";
import { signed } from "../ui/Curve";
import { SplitWays } from "../ui/Moments";
import { faceOf } from "./Trader";
import { CallWarning, Most, Short, useNow } from "./Agent";
import { useCost } from "../data/chain";
import { outOfReach, useReach } from "../data/reach";
import { clock, pays, usd, when } from "../data/format";
import { agentPath, anyRows, chatPath, isOurs, oursFirst, rowOfPlan, useNodes, type AgentRow } from "../data/nodes";
import { loadPlans, refreshWallet, useSeat, wallet, type Step } from "../data/seat";
import { ANYONE, PART, SEATS, buyPlace, iAmIn, joinOp, joinSplit, onSplit, price, splitPath, useAllowed, useSplit, useSplits, type Free, type Shared } from "../data/splits";
import { isTrader, leads, useTraders } from "../data/traders";

export const pathOf = (r: AgentRow) => (isTrader(r) ? `/traders/${r.owner.address}/${r.card.id}` : agentPath(r));
/** As on the traders' page: a trading agent with one of our names but another owner doesn't get our face. */
const faceOfRow = (r: AgentRow | null) => (r ? { ...sitter(r.card), ...(isTrader(r) && !isOurs(r.owner.address) ? { who: "other" } : {}) } : { who: "other" });
const span = (n: number, secs: bigint) => {
  const every = secs === 604_800n ? "week" : secs === 3600n ? "hour" : null;
  return every ? (n === 1 ? `One ${every}` : `${n} ${every}s`) : clock(n * Number(secs));
};

// ---------------------------------------------------------------- pick an agent
const weekOf = (r: AgentRow | undefined) => r?.card.plans.find((p) => p.every === "week")?.id;
const keyOf = (r: AgentRow) => `${r.owner.address}/${r.card.id}`;
function Choice({ r, of, onLook }: { r: AgentRow; of: number; onLook: () => void }) {
  const { plans } = useSeat();
  const id = weekOf(r);
  const most = useAllowed(id);
  useEffect(() => void (id && loadPlans([id]).catch(() => {})), [id]);
  const plan = id ? plans[id] : undefined;
  if (most < 2) return null;
  const on = r.card.state === "online";
  const Line = on ? Link : "span";
  const n = Math.min(of, most);
  return (
    <li onPointerEnter={onLook} onFocus={onLook}>
      <Line to={on ? `${pathOf(r)}#split` : (undefined as never)} {...(on ? { state: { of: n } } : {})} className="t-line" data-off={on ? undefined : ""}>
        <Chair {...faceOfRow(r)} small />
        <span>
          <span className="s-name">
            <b>{r.card.name}</b>
            <Whose owner={r.owner.address} />
          </span>
          {on ? r.card.job : "Offline now"}
        </span>
        <span>
          <b>{plan ? pays(partOf(plan.pricePerPeriod, 1, n)) : "…"}</b>
          {n < of ? `a week each, ${n} at most` : "a week each"}
        </span>
        {on ? <Icon name="arrow" size={18} /> : null}
      </Line>
    </li>
  );
}
/** What a split is, before anybody reads the list: one chair, cut into as many parts as there are friends, with what each pays. */
function Parts({ r, of, onPick }: { r: AgentRow | undefined; of: number; onPick: (n: number) => void }) {
  const id = weekOf(r);
  const plan = useSeat().plans[id ?? ""];
  return (
    <div className="s-parts">
      <CutSeat of={of} place={() => "taken"} under={plan ? () => <b>{pays(partOf(plan.pricePerPeriod, 1, of))}</b> : () => <b>&nbsp;</b>} />
      <p>
        <span>{r && plan ? `${r.card.name}, USDC a week each` : " "}</span>
        {r && plan ? <Whose owner={r.owner.address} /> : null}
      </p>
      <Pick label="How many of you" hide big value={String(of)} onChange={(v) => onPick(Number(v))} options={SEATS.map((s) => [s, Number(s) === of ? `${s} people` : s] as const)} />
    </div>
  );
}
/** What is being split. The first plans were made by our contract tests, and are called so on chain. */
const nameFor = (s: SplitT, r: AgentRow | null, plan?: { name: string }) => r?.card.name ?? (plan?.name.startsWith("Split test") ? "A test split" : (plan?.name ?? `Plan ${s.plan}`));
const SAID: Record<SplitT["state"], (s: SplitT) => string> = { waiting: (s) => `${s.members.length} of ${s.seats} in`, late: () => "It didn't fill", running: () => "Everyone's in", cancelled: () => "Cancelled" };

const placeOf = (s: SplitT) => (i: number): Place => {
  const m = s.members[i];
  return !m || m.paidBack ? "free" : m.asks !== null ? "sale" : "taken";
};
/** A place that waits for whoever comes. The seat shows it: the dark part is free. */
function FreePlace({ p, r, secs }: { p: Free; r: AgentRow; secs: bigint }) {
  const now = useNow();
  const { split: s } = p;
  return (
    <li>
      <Link to={splitPath(s.id)} className="t-line">
        <CutSeat small of={s.seats} place={placeOf(s)} />
        <span>
          <span className="s-name">
            <b>{r.card.name}</b>
            {isOurs(r.owner.address) ? null : <Whose owner={r.owner.address} />}
          </span>
          <span className="s-name">
            {p.ends === null ? `${span(s.periods, secs)}, ${s.members.length} of ${s.seats} in` : `For sale, ${clock(Math.max(0, p.ends - now))} left`}
            {isOurs(p.seller ?? s.members[0].address) ? <span className="j-tag">Ours</span> : null}
          </span>
        </span>
        <span>
          <b>{pays(p.price)}</b>
          USDC
        </span>
        <Icon name="arrow" size={18} />
      </Link>
    </li>
  );
}

export function SplitHome() {
  const n = useNodes();
  const splits = useSplits();
  const { plans } = useSeat();
  // only where the agent can be used now
  const free = (splits?.free ?? []).flatMap((p) => {
    const plan = plans[String(p.split.plan)];
    const r = plan && rowOfPlan(n, plan.id, plan.provider);
    return r?.card.state === "online" && (p.seller !== null || seatsLeft(r.card.seats) !== 0) ? [{ p, r, secs: plan.periodSecs }] : [];
  });
  const rows = anyRows(n)
    .filter((r) => r.card.plans.length && !r.card.wordOnly)
    .sort((a, b) => oursFirst(a, b) || Number(b.card.state === "online") - Number(a.card.state === "online") || Number(leads(b.owner.address, b.card.id)) - Number(leads(a.owner.address, a.card.id)));
  const [of, setOf] = useState(4);
  // the chair carries the price of the agent you look at
  const [look, setLook] = useState("");
  const shown = rows.find((r) => keyOf(r) === look) ?? rows.find((r) => weekOf(r));
  return (
    <>
    <div className="j-page wrap s-home">
      <h1 className="j-h1">Split a seat</h1>
      {free.length ? (
        <section>
          <h2>Free places</h2>
          <ul className="s-list">
            {free.map((x) => (
              <FreePlace key={`${x.p.split.id}/${x.p.seller}`} {...x} />
            ))}
          </ul>
        </section>
      ) : null}
      <Parts r={shown} of={of} onPick={setOf} />
      <div>
        <h2>Start your own</h2>
        <ul className="s-list">
          {rows.map((r) => (
            <Choice key={keyOf(r)} r={r} of={of} onLook={() => setLook(keyOf(r))} />
          ))}
        </ul>
        {n.loaded && !rows.length ? <p className={n.starting ? "j-fine" : "j-warn"}>{n.starting ? "Your agents are starting." : "No owner's computer answers now."}</p> : null}
        {splits?.mine.length ? (
          <section>
            <h2>Yours</h2>
            <ul className="s-list">
              {splits.mine.map((s) => {
                const r = rowOfPlan(n, s.plan, plans[String(s.plan)]?.provider ?? "");
                return (
                  <li key={String(s.id)}>
                    <Link to={splitPath(s.id)} className="t-line">
                      <Chair {...faceOfRow(r)} small />
                      <span>
                        <span className="s-name">
                          <b>{nameFor(s, r, plans[String(s.plan)])}</b>
                          <Whose owner={plans[String(s.plan)]?.provider ?? ""} />
                        </span>
                        {SAID[s.state](s)}
                      </span>
                      <span>
                        <b>{pays(s.part)}</b>
                        USDC each
                      </span>
                      <Icon name="arrow" size={18} />
                    </Link>
                  </li>
                );
              })}
            </ul>
          </section>
        ) : null}
      </div>
    </div>
    <SplitWays />
    </>
  );
}

// ---------------------------------------------------------------- one split
/** The seat they share: who has paid is lit, a free part waits in the dark. Once everyone is in it closes into one chair, until somebody wants out. */
function Shares({ s }: { s: SplitT }) {
  const apart = s.members.some((m) => m.asks !== null || m.wantsOut);
  return (
    <div className="s-cut" role="img" aria-label={`${s.members.length} of ${s.seats} have paid`}>
      <CutSeat of={s.seats} place={placeOf(s)} whole={s.state === "running" && !apart} under={(i) => (s.state === "waiting" ? <b>{pays(s.part)}</b> : s.members[i]?.asks ? <b>{pays(s.members[i].asks)}</b> : null)} eager />
    </div>
  );
}
const Big = ({ children, busy, disabled, onClick }: { children: ReactNode; busy: boolean; disabled?: boolean; onClick: () => void }) => (
  <button type="button" className="btn btn-xl btn-primary" aria-busy={busy} disabled={busy || disabled} onClick={onClick}>
    {children}
  </button>
);

/** A split waits for friends, so this is the one thing to do on its page. */
function CopyLink({ link }: { link: string }) {
  const [said, say] = useState("Copy the link");
  useEffect(() => {
    if (said === "Copy the link") return;
    const t = setTimeout(() => say("Copy the link"), 2500);
    return () => clearTimeout(t);
  }, [said]);
  return (
    <button type="button" className="btn btn-xl btn-primary" onClick={() => void navigator.clipboard.writeText(link).then(() => say("Copied"), () => say("Copy it from the line above"))}>
      {said}
    </button>
  );
}
/** What a place still holds. Everyone who sells or buys one sees this first. */
function Holds({ d, now, mine = false }: { d: Shared; now: number; mine?: boolean }) {
  const h = d.holds;
  if (!h) return null;
  return (
    <dl className="s-holds">
      {mine ? null : (
        <div>
          <dt>Time left</dt>
          <dd>{h.running ? clock(Math.max(0, h.endsAt - now)) : "None"}</dd>
        </div>
      )}
      <div>
        <dt>Back if cancelled now</dt>
        <dd>{usd(h.ifCancelled)} USDC</dd>
      </div>
    </dl>
  );
}

/** What a trading agent has done so far. Whoever is about to pay for a place reads it first, a loss as plainly as a win. */
function SoFar({ r, owner }: { r: AgentRow; owner: string }) {
  const { traders } = useTraders(owner);
  const t = traders.find((x) => x.ref.owner === owner && x.row?.card.id === r.card.id);
  if (!t) return null;
  const { finished, resultPct, tooEarly } = t.record;
  return (
    <dl className="s-holds">
      <div>
        <dt>{finished ? `After ${finished === 1 ? "one call" : `${finished} calls`}${tooEarly ? ". Too early to tell." : ", after costs"}` : "Its first call isn't over"}</dt>
        <dd>{finished ? signed(resultPct) : "New"}</dd>
      </div>
    </dl>
  );
}

interface Took {
  usdc: bigint;
  hash: string;
}
function SplitView({ d, again, onTake, onTook }: { d: Shared; again: () => void; onTake: () => void; onTook: (t: Took) => void }) {
  const n = useNodes();
  const seat = useSeat();
  const now = useNow();
  const doing = useRun();
  const [ask, setAsk] = useState("");
  const { split: s, holds } = d;
  const plan = seat.plans[String(s.plan)];
  const r = plan ? rowOfPlan(n, s.plan, plan.provider) : null;
  const me = iAmIn(s);
  /** Paying in stops while the agent is away. What a member can do doesn't. */
  const on = r?.card.state === "online";
  const away = n.loaded && !on;
  const name = nameFor(s, r, plan);
  const link = location.origin + splitPath(s.id);
  /** Money that comes back: leaving, a split that didn't fill, or a share after a cancel. */
  const take = (usdc: bigint, note: string, did: string) => (onTake(), void doing.run(async (step) => onTook({ usdc, hash: await onSplit(`${s.id}/take`, note, did, step, (c) => c.take(wallet(), s.id)) })));
  const act = (job: (step: (s: Step) => void) => Promise<unknown>) => void doing.run(async (step) => (await job(step), again()));
  // two buttons stand here at once, and only the pressed one says what it does
  const [pressed, press] = useState("");
  const small = (id: string, job: Parameters<typeof act>[0]) => (press(id), act(job));
  const { busy } = doing;
  const fee = useCost(s.state === "waiting" && !me && !busy && on ? `join:${s.id}:${s.members.length}` : null, () => joinOp(s.id));
  const reach = useReach(fee, s.part);
  const over = s.state === "running" && holds?.running === false;
  const later = s.state === "running" && !over && me;
  const forSale = s.members.filter((m) => m.asks !== null && m !== me);
  const wants = s.members.filter((m) => m.wantsOut).length;
  const back = s.share ?? 0n;
  const buying = price(ask);
  // somebody bought this place while its owner was looking
  const asked = useRef<bigint | null>(null);
  if (me) asked.current = me.asks;
  const sold = !me && s.state === "running" ? asked.current : null;
  // its price has come in, and the amount in the top bar was read before
  useEffect(() => {
    if (sold) void refreshWallet();
  }, [sold]);

  // after paying, leaving, a sale or a cancel there is a new page to read, and it starts at the top
  const page = `${s.state}/${Boolean(me)}/${over}`;
  const last = useRef(page);
  useEffect(() => {
    if (last.current !== page) window.scrollTo(0, 0);
    last.current = page;
  }, [page]);

  const title =
    s.state === "waiting" ? (me ? `You're in. ${s.members.length} of ${s.seats}.` : `Take ${PART[s.seats]} of this seat.`)
    : s.state === "late" ? "It didn't fill."
    : s.state === "cancelled" ? "It was cancelled."
    : over ? "It has ended."
    : me ? "Everyone's in."
    : sold ? `Sold, ${pays(sold)} USDC.`
    : forSale.length ? "A place is for sale."
    : "It's full.";
  return (
    <div className="s-page wrap">
      <Shares s={s} />
      <div className="s-side">
        <Link to={r ? pathOf(r) : "/split"} className="s-what">
          <Chair {...faceOfRow(r)} small />
          <span>
            <span className="s-name">
              <b>{name}</b>
              <Whose owner={plan?.provider ?? ""} />
            </span>
            {plan ? span(s.periods, plan.periodSecs) : ""}
          </span>
          {r ? <State s={r.card.state} /> : null}
        </Link>
        <h1 className="j-h1">{title}</h1>
        {s.state === "waiting" && r && plan ? <CallWarning r={r} now={now} periods={s.periods} plan={plan} /> : null}
        {s.state === "waiting" && !me ? (
          <>
            <p className="s-facts">
              <b className="s-name">
                {s.members.length} of {s.seats} in
                {isOurs(s.members[0].address) ? <span className="j-tag">Ours</span> : null}
              </b>
              {r?.card.trades ? "You see every call. It can lose." : plan ? `Your part: ${answersEach(plan.callsPerPeriod, s.seats)} of ${plan.callsPerPeriod.toLocaleString("en-US")} answers.` : null}
            </p>
            <p className="j-fine">{s.periods === 1 ? "No refund once the seat starts." : "Cancelling needs a group vote."}</p>
            {r && plan && isTrader(r) ? <SoFar r={r} owner={plan.provider} /> : null}
            <Short reach={busy ? null : reach} trades={Boolean(r?.card.trades)} />
            <Big busy={busy} disabled={!on || outOfReach(reach)} onClick={() => act((step) => joinSplit(s, r, step))}>
              {busy ? <Doing r={doing} or="Paying" /> : away ? "Offline now" : `I'm in, ${pays(s.part)} USDC`}
            </Big>
            <Most fee={fee} />
            <p className="j-fine">Not full by {when(s.until)}? You take it all back.</p>
          </>
        ) : null}
        {s.state === "waiting" && me ? (
          <>
            <div className="s-link">
              <span>Send them the link</span>
              <p className="t-cmd">
                <code>{link.replace(/^https?:\/\//, "")}</code>
              </p>
            </div>
            <CopyLink link={link} />
            <p className="j-fine">{ANYONE}</p>
            <p className="j-fine">Not full by {when(s.until)}? You take it all back.</p>
            <button type="button" className="btn btn-outline" aria-busy={busy} disabled={busy} onClick={() => take(s.part, "Leaving", "You left")}>
              {busy ? <Doing r={doing} or="Leaving" /> : `Leave, ${pays(s.part)} USDC back`}
            </button>
          </>
        ) : null}
        {s.state === "late" && me ? (
          <Big busy={busy} onClick={() => take(s.part, "Taking it back", "It's back")}>
            {busy ? <Doing r={doing} or="Taking it back" /> : `Take back ${pays(s.part)} USDC`}
          </Big>
        ) : null}
        {s.state === "cancelled" && me && !me.paidBack && !back ? <p className="s-facts">Its last {plan?.periodSecs === 604_800n ? "week" : "hour"} had begun, so nothing comes back.</p> : null}
        {s.state === "cancelled" && me && !me.paidBack && back ? (
          <Big busy={busy} onClick={() => take(back, "Taking your share", "Your share is back")}>
            {busy ? <Doing r={doing} or="Taking your share" /> : `Take your share, ${usd(back)} USDC`}
          </Big>
        ) : null}
        {s.state === "running" && !over && me && r ? (
          <>
            <p className="s-facts">
              <b className="j-num">{clock(Math.max(0, (holds?.endsAt ?? now) - now))} left</b>
              {r.card.trades ? "You see every call." : plan ? `Your part: ${answersEach(plan.callsPerPeriod, s.seats)} of ${plan.callsPerPeriod.toLocaleString("en-US")} answers.` : null}
            </p>
            <Link to={isTrader(r) ? pathOf(r) : chatPath(r)} className="btn btn-primary btn-xl">
              Open
            </Link>
          </>
        ) : null}
        {s.state === "running" && !over && !me
          ? forSale.map((m) => (
              <div key={m.address} className="s-buy">
                {r && plan && isTrader(r) ? (
                  <>
                    <p className="s-facts">You see every call. It can lose.</p>
                    <SoFar r={r} owner={plan.provider} />
                  </>
                ) : null}
                <Holds d={d} now={now} />
                <Big busy={busy} disabled={!on} onClick={() => act((step) => buyPlace(s, m.address, m.asks!, r, step))}>
                  {busy ? <Doing r={doing} or="Buying" /> : away ? "Offline now" : `Buy it, ${pays(m.asks!)} USDC`}
                </Big>
              </div>
            ))
          : null}
        {(!me || me.paidBack || (s.state === "cancelled" && !back)) && ((s.state === "running" && !forSale.length) || s.state !== "waiting" && s.state !== "running" || over) ? (
          <Link to={r ? `${pathOf(r)}#split` : "/split"} className="btn btn-primary btn-xl">
            Start your own
          </Link>
        ) : null}
        {sold ? null : <Progress r={doing} />}
        {later ? (
          <section className="j-seat s-later" aria-label="Your place">
            {holds?.ifCancelled ? <Holds d={d} now={now} mine /> : null}
            {me.asks === null ? (
              <form
                className="s-sell"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (buying) small("place", (step) => onSplit(`${s.id}/ask/${buying}`, "Listing it", "It's for sale", step, (c) => c.ask(wallet(), s.id, buying)));
                }}
              >
                <label>
                  <span className="sr-only">Your price in USDC</span>
                  <input inputMode="decimal" placeholder="Price, USDC" value={ask} onChange={(e) => setAsk(e.target.value)} />
                </label>
                <button type="submit" className="btn btn-outline" aria-busy={busy && pressed === "place"} disabled={busy || !buying}>
                  {busy && pressed === "place" ? <Doing r={doing} or="Listing it" /> : "Sell my place"}
                </button>
              </form>
            ) : (
              <div className="s-sell">
                <b>For sale, {pays(me.asks)} USDC</b>
                <button type="button" className="btn btn-outline" aria-busy={busy && pressed === "place"} disabled={busy} onClick={() => small("place", (step) => onSplit(`${s.id}/ask/0`, "Taking it off", "Not for sale", step, (c) => c.ask(wallet(), s.id, 0n)))}>
                  {busy && pressed === "place" ? <Doing r={doing} or="Taking it off" /> : "Keep it"}
                </button>
              </div>
            )}
            {holds?.ifCancelled ? <div className="s-sell">
              <b>
                {wants} of {s.votesNeeded} want to cancel
              </b>
              <button type="button" className="btn btn-outline" aria-busy={busy && pressed === "vote"} disabled={busy} onClick={() => small("vote", (step) => onSplit(`${s.id}/vote/${!me.wantsOut}`, me.wantsOut ? "Staying" : "Asking to cancel", me.wantsOut ? "You stay" : "You want to cancel", step, (c) => c.vote(wallet(), s.id, !me.wantsOut)))}>
                {busy && pressed === "vote" ? <Doing r={doing} or={me.wantsOut ? "Staying" : "Asking to cancel"} /> : me.wantsOut ? "Don't cancel" : "Cancel"}
              </button>
            </div> : null}
          </section>
        ) : null}
      </div>
    </div>
  );
}

export function SplitPage() {
  const { id = "" } = useParams();
  const { data, error, again } = useSplit(id);
  const [took, setTook] = useState<(Took & { id: string }) | null>(null);
  const leaving = useRef<{ id: string; d: Shared } | null>(null);
  // this page is shorter than the one it follows
  useEffect(() => void (took && window.scrollTo(0, 0)), [took]);
  if (took?.id === id)
    return (
      <div className="j-page wrap">
        <div className="j-none">
          <Chair who="you" eager />
          <h1>{usd(took.usdc)} USDC is back.</h1>
          <TxLink hash={took.hash} label="Stellar" />
          <Link to="/split" className="btn btn-primary btn-xl">
            Start another
          </Link>
        </div>
      </div>
    );
  // The last one to leave takes the split with them. The next look finds none, often before the payment back is confirmed: what they left stays until it is.
  const seen = data ?? (data === null && leaving.current?.id === id ? leaving.current.d : null);
  if (seen) return <SplitView d={seen} again={again} onTake={() => void (leaving.current = { id, d: seen })} onTook={(t) => setTook({ ...t, id })} />;
  return (
    <div className="j-page wrap">
      <div className="j-none">
        <Chair who="empty" eager />
        <h1>{data === null ? "Nobody is in this split any more." : error ? "Stellar can't be read now." : "Opening it"}</h1>
        {data === null ? (
          <Link to="/split" className="btn btn-primary btn-xl">
            Start your own
          </Link>
        ) : null}
      </div>
    </div>
  );
}
