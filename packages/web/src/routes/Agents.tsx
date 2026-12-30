/** Every agent you can sit with now. The ones that are switched off stay out of the way. */
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { m as motion, useReducedMotion } from "motion/react";
import { Chair, Seats, State, priceOf, sitter } from "../ui/Seat";
import { Icon, Whose } from "../ui/primitives";
import { STARTING, agentPath, isOurs, rowsOf, useNodes, type AgentRow } from "../data/nodes";
import { loadPlans, useSeat } from "../data/seat";
import { usd } from "../data/format";

export function AgentTile({ r, i = 0 }: { r: AgentRow; i?: number }) {
  const reduce = useReducedMotion();
  const { card } = r;
  const { plans } = useSeat();
  const id = card.plans.find((p) => p.every === "hour")?.id;
  useEffect(() => {
    if (id) void loadPlans([id]).catch(() => {});
  }, [id]);
  const plan = id ? plans[id] : undefined;
  const ours = isOurs(r.owner.address);
  return (
    <motion.li initial={reduce ? false : { opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} transition={{ type: "spring", stiffness: 260, damping: 30, delay: i * 0.06 }}>
      <Link to={agentPath(r)} className="j-tile" data-off={card.state === "offline" ? "" : undefined}>
        {card.state === "online" ? null : <State s={card.state} starting={card.reason === STARTING} />}
        <Chair {...sitter(card)} eager={i < 3} />
        <span className="j-tile-name">{card.name}</span>
        {ours ? <span className="j-tag">Ours</span> : <Whose owner={r.owner.address} />}
        <span className="j-tile-job">{card.job}</span>
        <span className="j-tile-row">
          {plan ? (
            <>
              <b>{usd(plan.pricePerPeriod, 2)} USDC</b> / hour
            </>
          ) : (
            <>
              <b>{priceOf(card)[0]} USDC</b> / {priceOf(card)[1]}
            </>
          )}
          {card.state === "offline" || card.wordOnly ? null : <Seats {...card.seats} />}
        </span>
      </Link>
    </motion.li>
  );
}

export function Agents() {
  const n = useNodes();
  const [all, setAll] = useState(false);
  const rows = rowsOf(n);
  const away = n.owners.filter((o) => !o.info);
  return (
    <div className="j-page wrap">
      <h1 className="j-h1">Agents</h1>
      {rows.length ? (
        <ul className="j-tiles">
          {rows.map((r, i) => (
            <AgentTile key={`${r.owner.address}/${r.card.id}`} r={r} i={i} />
          ))}
        </ul>
      ) : n.loaded && !n.starting ? (
        <div className="j-none">
          <Chair who="empty" off eager />
          <h2>Nobody is online.</h2>
          <Link to="/my-agent" className="btn btn-primary btn-xl">
            Put yours online
          </Link>
        </div>
      ) : (
        <ul className="j-tiles" aria-busy="true" aria-label={n.starting ? "Your agents are starting" : "Looking for agents"}>
          {[0, 1, 2].map((i) => (
            <li key={i}>
              <span className="j-tile is-loading">
                {n.starting ? <State s="offline" starting /> : null}
                <Chair who="empty" eager />
              </span>
            </li>
          ))}
        </ul>
      )}
      {n.error ? <p className="j-warn">Stellar testnet can't be read right now. Only agents on this computer are shown.</p> : null}
      {away.length ? (
        <section className="j-away">
          <button type="button" className="j-quiet" aria-expanded={all} onClick={() => setAll(!all)}>
            {away.length} offline <Icon name="chevron" size={16} />
          </button>
          {all ? (
            <ul>
              {away.map((o) => (
                <li key={o.address}>
                  <Chair who="empty" off small />
                  <span>{o.name}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
