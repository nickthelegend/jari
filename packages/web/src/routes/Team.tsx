/** One job for up to five agents: they sit in a row, one limit is for all of them, and one receipt says what each was paid. */
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { m as motion, useReducedMotion } from "motion/react";
import { Chair, Pick } from "../ui/Seat";
import { Field, faceOfRow } from "../ui/Search";
import { Panel } from "../ui/Drawer";
import { Icon, TxLink, Whose } from "../ui/primitives";
import { Doing, Progress, useRun } from "../ui/Run";
import { Said } from "../ui/Said";
import { Most, Short } from "./Agent";
import { errText, useCost } from "../data/chain";
import { ago, usd } from "../data/format";
import { useTrees, type Tree } from "../data/foreman";
import { everyRow, isOurs, useNodes, type AgentRow } from "../data/nodes";
import { outOfReach, useReach } from "../data/reach";
import { agentsFor, rowPath } from "../data/search";
import { limitOp, refreshLimits } from "../data/seat";
import { MOST, TEAM_LIMITS, canJoin, giveWork, reconcileTeams, settleLate, shareOf, useTeams, type Part, type Team as Work } from "../data/team";
import { toUnits } from "@jari/sdk";

interface Seat {
  key: number;
  row: AgentRow;
  task: string;
}
const DOES: Record<Part["state"], string> = { waiting: "Waiting", paying: "Setting its limit", working: "Working", settling: "Being paid", done: "Done", limit: "Stopped at your limit", failed: "Stopped" };

function Choose({ rows, onPick, onClose }: { rows: AgentRow[]; onPick: (r: AgentRow) => void; onClose: () => void }) {
  const [q, setQ] = useState("");
  const fit = agentsFor(q, rows);
  return (
    <Panel title="Who else?" open onClose={onClose}>
      <Field value={q} onChange={setQ} placeholder="What do you need done?" />
      <ul className="tm-choose">
        {fit.map((r) => (
          <li key={rowPath(r)}>
            <button type="button" onClick={() => onPick(r)}>
              <Chair {...faceOfRow(r)} small />
              <span>
                <b>{r.card.name}</b>
                {r.card.job}
              </span>
              <Icon name="plus" size={20} weight="bold" />
            </button>
          </li>
        ))}
      </ul>
      {fit.length ? null : <p className="j-fine">Nobody online does that.</p>}
    </Panel>
  );
}

/** The row they sit in. Before the work each seat is a choice; while they work it says how far they are. */
function Row({ seats, on, onLook, onAdd, onDrop, parts }: { seats: { key: number | string; face: { who: string; off?: boolean }; name: string }[]; on?: number; onLook?: (i: number) => void; onAdd?: () => void; onDrop?: (i: number) => void; parts?: Part[] }) {
  const reduce = useReducedMotion();
  return (
    <ul className="tm-row">
      {seats.map((s, i) => (
        <motion.li key={s.key} layout={!reduce} initial={reduce ? false : { opacity: 0, scale: 0.94 }} animate={{ opacity: 1, scale: 1 }} transition={{ type: "spring", stiffness: 320, damping: 32 }} data-on={i === on ? "" : undefined} data-state={parts?.[i]?.state}>
          <button type="button" onClick={() => onLook?.(i)} aria-pressed={onLook ? i === on : undefined} disabled={!onLook}>
            <Chair {...s.face} small eager />
            <b>{s.name}</b>
            {parts ? <span>{DOES[parts[i].state]}</span> : null}
          </button>
          {onDrop && seats.length > 1 ? (
            <button type="button" className="tm-drop" aria-label={`Leave ${s.name} out`} onClick={() => onDrop(i)}>
              <Icon name="x" size={16} weight="bold" />
            </button>
          ) : null}
        </motion.li>
      ))}
      {onAdd ? (
        <li className="tm-add">
          <button type="button" onClick={onAdd}>
            <Chair who="empty" small eager />
            <b>
              <Icon name="plus" size={18} weight="bold" /> Add one
            </b>
          </button>
        </li>
      ) : null}
    </ul>
  );
}

/** What each one did, and what all of it cost: one slip for the whole work. */
const awaitingSettlement = (w: Work) => w.parts.some((p) => p.channel && p.paid === undefined);
function Slip({ w }: { w: Work }) {
  const sum = (k: "paid" | "back") => w.parts.reduce((n, p) => n + BigInt(p[k] ?? 0), 0n);
  const [error, setError] = useState<string | null>(null);
  const outstanding = awaitingSettlement(w);
  return (
    <section className="tm-slip" aria-label="Receipt">
      <h2>{w.over && !outstanding ? usd(sum("paid"), 7) : "…"}</h2>
      <p>of {w.limit} USDC</p>
      <ul>
        {w.parts.map((p, i) => (
          <li key={i}>
            <b>{p.name}</b>
            <span>{p.words ? `${p.words} words` : DOES[p.state]}</span>
            <b>{p.paid === undefined ? "–" : usd(BigInt(p.paid), 7)}</b>
            <span className="tm-tx">
              {p.limitTx ? <TxLink hash={p.limitTx} label="Limit" /> : null}
              {p.settleTx ? <TxLink hash={p.settleTx} label="Paid" /> : null}
              {w.over && p.channel && p.paid === undefined ? (
                <button type="button" className="j-quiet" onClick={() => void settleLate(w.id, i).catch((e) => setError(errText(e)))}>
                  Take the rest back
                </button>
              ) : null}
            </span>
          </li>
        ))}
      </ul>
      {w.over && !outstanding ? <p>Refunded {usd(sum("back"), 7)} USDC.</p> : null}
      {error && outstanding ? <p role="alert">{error}</p> : null}
    </section>
  );
}
function Working({ w, rows, onNew }: { w: Work; rows: AgentRow[]; onNew: () => void }) {
  const [on, setOn] = useState(0);
  const p = w.parts[on];
  const face = (p: Part) => {
    const r = rows.find((x) => x.owner.address === p.owner && x.card.id === p.agent);
    return r ? faceOfRow(r) : { who: "other" };
  };
  return (
    <>
      <Row seats={w.parts.map((p, i) => ({ key: i, face: face(p), name: p.name }))} parts={w.parts} on={on} onLook={setOn} />
      <div className="tm-out">
        <article aria-live="polite" aria-busy={p.state !== "done" && p.state !== "limit" && p.state !== "failed"}>
          <h2>{p.name}</h2>
          {p.hires ? <p className="j-fine">Your share is capped at {usd(p.most, 7)} USDC. {p.name} pays hires separately.</p> : null}
          {p.text ? <Said text={p.text} /> : null}
          {p.ending === "limit" ? <p className="j-warn">Stopped at your limit. Completion needed more than {usd(p.most, 7)} USDC.</p> : null}
          {p.error ? <p className="j-warn">{p.error}</p> : null}
          {!p.text && !p.error ? <p className="j-wait">{DOES[p.state]}</p> : null}
        </article>
        <Slip w={w} />
      </div>
      {w.over ? (
        <button type="button" className="btn btn-primary btn-xl" onClick={onNew}>
          Give them more
        </button>
      ) : null}
    </>
  );
}

/** One job of an agent that hires others: the person paid it, and it paid them. Hidden until there is a real one. */
function WhoHired({ t, rows }: { t: Tree; rows: AgentRow[] }) {
  const chair = (owner: string, name: string) => {
    const r = rows.find((x) => x.owner.address === owner && x.card.name === name);
    return <Chair {...(r ? faceOfRow(r) : { who: isOurs(owner) ? name.toLowerCase() : "other" })} small />;
  };
  return (
    <li className="tm-hired">
      <div>
        {chair(t.owner, t.name)}
        {t.row ? <Link to={rowPath(t.row)}>{t.name}</Link> : <b>{t.name}</b>}
        <Whose owner={t.owner} />
        <strong>{t.working ? "Working" : t.first ? `Got ${usd(t.first.paid, 4)}` : ago(t.at)}</strong>
      </div>
      <ul aria-label={`Hired by ${t.name}`}>
        {t.hired.map((h) => (
          <li key={h.id}>
            {chair(h.owner, h.agent)}
            <b>{h.agent}</b>
            <Whose owner={h.owner} />
            <strong>{h.open ? "Working" : usd(h.paid, 4)}</strong>
            {h.tx ? <TxLink hash={h.tx} label="Stellar" /> : null}
          </li>
        ))}
      </ul>
    </li>
  );
}

export function Team() {
  const n = useNodes();
  const rows = canJoin(n);
  const teams = useTeams();
  const needsCheck = teams.some((t) => t.over && awaitingSettlement(t));
  useEffect(() => {
    if (needsCheck && navigator.onLine) void refreshLimits().then(reconcileTeams).catch(() => {});
  }, [needsCheck]);
  const trees = useTrees(everyRow(n));
  const doing = useRun();
  const { busy } = doing;
  const next = useRef(0);
  const [seats, setSeats] = useState<Seat[]>([]);
  const [on, setOn] = useState(0);
  const [adding, add] = useState(false);
  const [limit, setLimit] = useState<(typeof TEAM_LIMITS)[number]>("0.25");
  const [look, setLook] = useState<string | null>(null);
  // whoever works sits at the top of the page, and the button that started them was at its end
  useEffect(() => {
    if (look) window.scrollTo(0, 0);
  }, [look]);
  const seat = (row: AgentRow): Seat => ({ key: next.current++, row, task: "" });
  // two of them sit there already, so that the page starts as a team
  useEffect(() => {
    if (!seats.length && rows.length) setSeats(rows.slice(0, 2).map(seat));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows.length]);
  const field = useRef<HTMLTextAreaElement>(null);
  const now = seats[Math.min(on, seats.length - 1)];
  const share = shareOf(limit, seats.length);
  const thin = seats.find((s) => toUnits(share) < BigInt(s.row.card.unitPrice));
  const long = seats.find((s) => s.task.length > (s.row.card.maxChars ?? 24000));
  const blank = seats.findIndex((s) => !s.task.trim());
  const fee = useCost(seats.length && !busy && !thin ? `team:${share}:${rowPath(seats[0].row)}` : null, () => limitOp(seats[0].row, share));
  const all = fee === null ? null : fee * BigInt(seats.length);
  const reach = useReach(all, toUnits(limit));
  const open = teams.find((t) => t.id === look);
  const start = () => {
    if (blank >= 0) return setOn(blank), field.current?.focus();
    void doing.run((step) => giveWork(limit, seats.map((s) => ({ row: s.row, task: s.task.trim() })), step, setLook));
  };
  return (
    <div className="j-page wrap tm">
      <h1 className="j-h1">One job, up to five agents.</h1>
      {open ? (
        <Working key={open.id} w={open} rows={rows} onNew={() => setLook(null)} />
      ) : now ? (
        <>
          <Row seats={seats.map((s) => ({ key: s.key, face: faceOfRow(s.row), name: s.row.card.name }))} on={seats.indexOf(now)} onLook={(i) => (setOn(i), field.current?.focus({ preventScroll: true }))} onAdd={seats.length < MOST && !busy ? () => add(true) : undefined} onDrop={busy ? undefined : (i) => (setSeats(seats.filter((_, j) => j !== i)), setOn(0))} />
          <div className="tm-desk">
            <textarea ref={field} aria-label={`What ${now.row.card.name} should do`} placeholder={`${now.row.card.name}: ${now.row.card.placeholder.replace(/^./, (c) => c.toLowerCase())}`} value={now.task} disabled={busy} onChange={(e) => setSeats(seats.map((s) => (s === now ? { ...s, task: e.target.value } : s)))} />
            <div className="tm-pay">
              <Pick label="Limit for all, USDC" value={limit} onChange={setLimit} options={TEAM_LIMITS.map((l) => [l, l] as const)} />
              <button type="button" className="btn btn-primary btn-xl" aria-busy={busy} disabled={busy || Boolean(thin) || Boolean(long) || outOfReach(reach)} onClick={start}>
                {busy ? <Doing r={doing} or="Setting the limits" /> : thin ? "This limit is too small" : long ? `Too long for ${long.row.card.name}` : blank >= 0 ? `Tell ${seats[blank].row.card.name} what to do` : `Start, at most ${limit} USDC`}
              </button>
            </div>
          </div>
          <Short reach={busy ? null : reach} trades={false} />
          <Most fee={all} />
          <Progress r={doing} />
        </>
      ) : (
        <div className="tm-none">
          <Row seats={[0, 1, 2, 3, 4].map((i) => ({ key: i, face: { who: "empty" }, name: "" }))} />
          <h2>{n.loaded && !n.starting ? "Nobody is online." : "Looking for agents"}</h2>
        </div>
      )}
      {teams.length && !open ? (
        <section className="tm-past">
          <h2>Earlier work</h2>
          <ul>
            {teams.slice(0, 6).map((t) => (
              <li key={t.id}>
                <button type="button" onClick={() => setLook(t.id)}>
                  <b>{t.parts.map((p) => p.name).join(", ")}</b>
                  <span>{!t.over || awaitingSettlement(t) ? "Settlement pending" : usd(t.parts.reduce((n, p) => n + BigInt(p.paid ?? 0), 0n), 7) + " USDC"}</span>
                  <time>{ago(t.at)}</time>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {trees.length ? (
        <section className="tm-tree" id="hired">
          <h2>Who hired whom</h2>
          <ul>
            {trees.slice(0, 3).map((x) => (
              <WhoHired key={x.id} t={x} rows={everyRow(n)} />
            ))}
          </ul>
        </section>
      ) : null}
      {adding ? <Choose rows={rows} onClose={() => add(false)} onPick={(r) => (setSeats([...seats, seat(r)]), setOn(seats.length), add(false))} /> : null}
    </div>
  );
}
