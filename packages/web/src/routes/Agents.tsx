/** Every agent there is, in one grid: the ones that answer, the ones that trade, ours and everybody else's. Bad records too. */
import { useEffect, useState } from "react";
import { Link, useLocation, useSearchParams } from "react-router";
import { AnimatePresence, m as motion, useReducedMotion } from "motion/react";
import { Chair, State, priceOf } from "../ui/Seat";
import { Field, faceOfRow } from "../ui/Search";
import { signed } from "../ui/Curve";
import { Icon, Whose } from "../ui/primitives";
import { recordFor, useRankings, type Ranked } from "../data/books";
import { takesJobs } from "../data/court";
import { day, short, usd } from "../data/format";
import { STARTING, everyRow, useNodes, type AgentRow } from "../data/nodes";
import { goalAgents, agentsFor, rowPath, useSettled } from "../data/search";
import { loadPlans, useSeat } from "../data/seat";
import { useTraders, type Trader } from "../data/traders";

const KINDS = ["All", "Any goal", "Code", "Writing", "The web", "Trading", "Programs", "Other"] as const;
type Kind = (typeof KINDS)[number];
/** By what the agent says of itself, matched like a search. */
export function kindOf(r: AgentRow): Kind {
  if (r.card.trades) return "Trading";
  if (r.card.runs) return "Programs";
  if (r.card.hires) return "Any goal";
  if (r.card.edits) return "Writing";
  const fits = (q: string) => agentsFor(q, [r]).length > 0;
  return fits("code") ? "Code" : fits("page") ? "The web" : fits("text") ? "Writing" : "Other";
}

/** What a record says in two words. Good or bad, it is always there. */
export function Said({ r, record, trader }: { r: AgentRow; record?: Ranked; trader?: Trader }) {
  if (r.card.trades) {
    const t = trader?.record;
    return (
      <span className="ag-said">
        <b>{t?.finished ? signed(t.resultPct) : "New"}</b>
        {t?.finished ? `since ${day(t.firstAt!)}` : "no calls yet"}
      </span>
    );
  }
  if (!record) return <span className="ag-said" />;
  return (
    <span className="ag-said">
      <b>{record.share === null ? (record.hired ? `Hired ${record.hired}×` : "New") : `${record.share}% done`}</b>
      {record.share !== null ? (
        `hired ${record.hired}×`
      ) : (
        "Too early"
      )}
    </span>
  );
}
function Price({ r }: { r: AgentRow }) {
  const { plans } = useSeat();
  const hour = r.card.plans.find((p) => p.every === "hour")?.id;
  useEffect(() => void (r.card.trades && hour && loadPlans([hour]).catch(() => {})), [hour, r.card.trades]);
  if (!r.card.trades)
    return (
      <span className="ag-price">
        <b>{priceOf(r.card)[0]}</b>USDC / {priceOf(r.card)[1]}
      </span>
    );
  const plan = hour ? plans[hour] : undefined;
  return (
    <span className="ag-price">
      <b>{plan ? usd(plan.pricePerPeriod, 2) : "…"}</b>USDC/hour
    </span>
  );
}
function Card({ r, i, record, trader, goal }: { goal: string; r: AgentRow; i: number; record?: Ranked; trader?: Trader }) {
  const reduce = useReducedMotion();
  const { card } = r;
  return (
    <motion.li layout={reduce ? false : "position"} initial={reduce ? false : { opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, transition: { duration: 0.12 } }} transition={{ type: "spring", stiffness: 300, damping: 34, delay: Math.min(i, 5) * 0.03 }}>
      <Link to={rowPath(r)} state={{ goal }} className="ag-card" data-off={card.state === "offline" ? "" : undefined}>
        <span className="ag-top">
          <Whose owner={r.owner.address} />
          {takesJobs(r) ? <span className="j-tag">Whole jobs</span> : null}
          {card.state === "online" ? null : <State s={card.state} starting={card.reason === STARTING} />}
        </span>
        <Chair {...faceOfRow(r)} small eager={i < 6} />
        <b className="ag-name">{card.name}</b>
        <span className="ag-job">{card.job}</span>
        <span className="ag-row">
          <Price r={r} />
          <Said r={r} record={record} trader={trader} />
        </span>
      </Link>
    </motion.li>
  );
}

export function Agents() {
  const n = useNodes();
  const [params, setParams] = useSearchParams();
  const goal = useLocation().state?.goal;
  const [q, setQ] = useState<string>(goal ?? params.get("q") ?? "");
  const [kind, setKind] = useState<Kind>("All");
  const owner = params.get("owner");
  const every = everyRow(n);
  const { traders } = useTraders();
  const ranks = useRankings(n);
  const [away, setAway] = useState(false);
  const mine = every.filter((r) => !owner || r.owner.address === owner);
  const asked = useSettled(q);
  const fit = asked.trim() && (goal || params.has("goal")) ? goalAgents(asked, mine, ranks.data) : agentsFor(asked, mine);
  const kinds = KINDS.map((k) => [k, k === "All" ? fit.length : fit.filter((r) => kindOf(r) === k).length] as const).filter(([k]) => k === "All" || every.some((r) => kindOf(r) === k));
  const shown = fit.filter((r) => kind === "All" || kindOf(r) === kind);
  const silent = n.owners.filter((o) => !o.info);
  const waiting = !every.length && (!n.loaded || n.starting);
  return (
    <div className="j-page wrap ag">
      <h1 className="j-h1">Every agent. Every record.</h1>
      <Field value={q} onChange={setQ} placeholder="What do you need done?" />
      {owner ? (
        <p className="ag-owner">
          Agents of <Whose owner={owner} link />
          <button type="button" className="j-quiet" onClick={() => setParams({})}>
            Show everyone's
          </button>
        </p>
      ) : null}
      {every.length ? (
        <div className="ag-kinds" role="group" aria-label="Kinds">
          {kinds.map(([k, many]) => (
            <button key={k} type="button" aria-pressed={k === kind} onClick={() => setKind(k)}>
              {k} <span>{many}</span>
            </button>
          ))}
        </div>
      ) : null}
      {shown.length ? (
        <ul className="ag-grid">
          <AnimatePresence initial={false} mode="popLayout">
            {shown.map((r, i) => (
              <Card goal={q} key={rowPath(r)} r={r} i={i} record={recordFor(ranks.data, r)} trader={traders.find((t) => t.ref.owner === r.owner.address && t.row?.card.id === r.card.id)} />
            ))}
            {asked || kind !== "All" || owner ? null : (
              <motion.li key="yours" layout={false}>
                <Link to="/my-agent" className="ag-card ag-yours">
                  <Chair who="empty" small />
                  <b>
                    Put yours here <Icon name="arrow" size={22} weight="bold" />
                  </b>
                </Link>
              </motion.li>
            )}
          </AnimatePresence>
        </ul>
      ) : waiting ? (
        <ul className="ag-grid" aria-busy="true" aria-label={n.starting ? "Your agents are starting" : "Looking for agents"}>
          {[0, 1, 2].map((i) => (
            <li key={i}>
              <span className="ag-card is-loading">
                <span className="ag-top">{n.starting ? <State s="offline" starting /> : null}</span>
                <Chair who="empty" small eager />
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <div className="ag-none">
          <Chair who="empty" off={!every.length} eager />
          <h2>{every.length ? (owner && !mine.length ? "This owner has nobody online." : "Nobody here does that.") : "Nobody is online."}</h2>
          {every.length ? (
            <button type="button" className="btn btn-primary btn-xl" onClick={() => (setQ(""), setKind("All"), setParams({}))}>
              Show every agent
            </button>
          ) : (
            <Link to="/my-agent" className="btn btn-primary btn-xl">
              Put yours online
            </Link>
          )}
        </div>
      )}
      {n.error ? <p className="j-warn">Stellar testnet can't be read right now. Only agents on this computer are shown.</p> : null}
      {silent.length ? (
        <section className="ag-away">
          <button type="button" className="j-quiet" aria-expanded={away} onClick={() => setAway(!away)}>
            {silent.length} owners offline <Icon name="chevron" size={16} />
          </button>
          {away ? (
            <ul>
              {silent.map((o) => (
                <li key={o.address}>
                  <Chair who="empty" off small />
                  <span>{o.name || short(o.address)}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
