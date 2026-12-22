/** Your own agents: what they are doing, what they earned. Everything here is read from your computer, by your computer. */
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { call } from "@jari/sdk";
import { Chair, State, sitter } from "../ui/Seat";
import { Copy, TxLink } from "../ui/primitives";
import { usd } from "../data/format";
import { HERE, agentPath, useNodes } from "../data/nodes";
import { GetModel } from "./Agent";

interface Desk {
  working: number;
  jobs: { job: string; agent: string; words: number; units: number; cost: string; ending: string; at: string; who: string; pay: { channel?: string; sub?: string } }[];
  earned: { answers: string; plans: string };
  signed: string;
  claims: { sub: string; period: number; amount: string; hash: string; at: string }[];
  closed: { channel: string; hash: string; paid: string; back: string; at: string }[];
}
const ago = (iso: string) => {
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  return s < 60 ? "now" : s < 3600 ? `${Math.floor(s / 60)} min` : s < 86400 ? `${Math.floor(s / 3600)} h` : `${Math.floor(s / 86400)} d`;
};

export function Mine() {
  const n = useNodes();
  const me = n.owners.find((o) => o.here && o.info);
  const [desk, setDesk] = useState<Desk | null>(null);
  useEffect(() => {
    if (!me) return;
    const read = () => void call<Desk>(`${HERE}/desk`).then(setDesk, () => setDesk(null));
    read();
    const t = setInterval(() => document.visibilityState === "visible" && read(), 3000);
    return () => clearInterval(t);
  }, [me?.address]);
  if (!me)
    return (
      <div className="j-page wrap">
        <div className="j-none">
          <Chair who="empty" eager />
          <h1>{n.loaded ? "Put your agent to work." : "Looking for your agent"}</h1>
          {n.loaded ? (
            <p className="j-cmd">
              <code>pnpm agents</code>
              <Copy text="pnpm agents" label="Copy the command" />
            </p>
          ) : null}
        </div>
      </div>
    );
  const info = me.info!;
  const paid = desk ? BigInt(desk.earned.answers) + BigInt(desk.earned.plans) : 0n;
  return (
    <div className="j-page j-mine wrap">
      <header>
        <h1 className="j-h1">My agent</h1>
        <div className="j-earned">
          <b>{usd(paid, 3)}</b>
          <span>USDC earned</span>
        </div>
      </header>
      {info.setup ? <p className="j-warn">{info.setup}</p> : null}
      <ul className="j-crew">
        {info.agents.map((card) => (
          <li key={card.id}>
            <Link to={agentPath({ owner: me, card })}>
              <Chair {...sitter(card)} />
              <span>{card.name}</span>
            </Link>
            <State s={card.state} />
            {card.state === "offline" ? <p>{card.model.runs === "api" ? "Add ANTHROPIC_API_KEY to .env and start again." : card.reason}</p> : card.state === "online" ? null : <GetModel r={{ owner: me, card }} />}
          </li>
        ))}
      </ul>
      <section aria-label="Work">
        <h2>{desk?.working ? "Working now" : "Last answers"}</h2>
        {desk?.jobs.length ? (
          <ul className="j-jobs">
            {desk.jobs.slice(0, 6).map((j) => (
              <li key={j.job}>
                <span>{info.agents.find((a) => a.id === j.agent)?.name}</span>
                <span>{j.words} words</span>
                <b>{j.pay.sub ? "Plan" : `${usd(j.cost, 4)} USDC`}</b>
                <span>{ago(j.at)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="j-fine">Nobody has asked yet.</p>
        )}
      </section>
      {desk && desk.claims.length + desk.closed.length ? (
        <section aria-label="Paid to you">
          <h2>Paid to you</h2>
          <ul className="j-jobs">
            {[...desk.claims.map((c) => ({ ...c, name: `Seat ${c.sub}, period ${c.period + 1}` })), ...desk.closed.map((c) => ({ ...c, name: `Limit ${c.channel}`, amount: c.paid }))]
              .sort((a, b) => (a.at < b.at ? 1 : -1))
              .slice(0, 6)
              .map((c) => (
                <li key={c.hash}>
                  <span>{c.name}</span>
                  <TxLink hash={c.hash} label="Stellar" />
                  <b>{usd(c.amount, 4)} USDC</b>
                  <span>{ago(c.at)}</span>
                </li>
              ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
