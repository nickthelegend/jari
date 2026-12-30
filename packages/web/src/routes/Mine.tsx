/** The owner's side: who sits in the seats, what is being written now, what the sandbox refused, and what it paid. Everything here is read from your computer, by your computer. */
import { useCallback, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { call, exitText, type AgentCard, type DeskView } from "@jari/sdk";
import { Chair, Seats, State, sitter } from "../ui/Seat";
import { Books } from "../ui/Books";
import { Copy, Icon, TxLink } from "../ui/primitives";
import { ago, short, usd } from "../data/format";
import { HERE, agentPath, refreshNodes, useNodes } from "../data/nodes";
import { GetModel } from "./Agent";
import { addrUrl } from "../data/recorded";
import { P } from "../data/chain";

/** The public copy of this page never looks for an agent on the visitor's computer. There it starts with getting Jari, and shows up on its own page. */
const START = HERE === "off" ? "git clone https://github.com/nickthelegend/jari && cd jari && pnpm start" : "pnpm jari start";

const when = (iso: string) => ago(Date.parse(iso) / 1000);
const clock = (secs: number) => new Date(secs * 1000).toTimeString().slice(0, 5);
/** "ls: /Users: Operation not permitted" */
const refused = (s: string) => s.replace(/^(?:\/\S+\/)?(?:sh|bash|zsh): (?:line \d+: )?/, "");
const Who = ({ a }: { a: string }) => (
  <a className="tx-link mono" href={addrUrl(a)} target="_blank" rel="noreferrer">
    {a === P.split?.id ? "a split" : short(a)}
  </a>
);

function OnOff({ card, onDone }: { card: AgentCard; onDone: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const paused = card.reason === "Its owner switched it off";
  const on = card.state === "online";
  if (!on && !paused) return null;
  return (
    <>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-label={`${card.name} takes questions`}
        className="j-switch"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setError("");
          await call(`${HERE}/desk/switch`, { agent: card.id, on: !on }).then(onDone, (e: Error) => setError(e.message));
          setBusy(false);
        }}
      >
        <span />
      </button>
      {error ? <p className="j-warn">{error}</p> : null}
    </>
  );
}

function Claim({ due, onDone }: { due: string; onDone: () => Promise<void> }) {
  const [state, setState] = useState<"" | "busy" | string>("");
  if (due === "0") return null;
  return (
    <div className="j-claim">
      <button
        type="button"
        className="btn btn-primary btn-xl"
        disabled={state === "busy"}
        onClick={async () => {
          setState("busy");
          const left = await call<{ left: number }>(`${HERE}/desk/claim`, {}, 90_000).then((r) => (r.left ? "Not all of it went through. It is tried again in five minutes." : ""), (e: Error) => e.message);
          await onDone();
          setState(left);
        }}
      >
        {state === "busy" ? "Claiming" : `Claim ${usd(due, 2)} USDC`}
      </button>
      {state && state !== "busy" ? <p className="j-warn">{state}</p> : null}
    </div>
  );
}

/** Any owner's books, by their address. An owner whose computer is off finds their own here too. */
function OwnersBooks({ owner }: { owner: string }) {
  const n = useNodes();
  const o = n.owners.find((x) => x.address === owner);
  const good = /^G[A-Z2-7]{55}$/.test(owner);
  return (
    <div className="j-page wrap bk-page">
      <h1 className="j-h1">{good ? o?.name || short(owner) : "That is no owner's address."}</h1>
      {good ? (
        <Books key={owner} owner={owner} />
      ) : (
        <Link to="/my-agent" className="btn btn-primary btn-xl">
          Try another
        </Link>
      )}
    </div>
  );
}
function FindBooks() {
  const n = useNodes();
  const [, setParams] = useSearchParams();
  const [text, setText] = useState("");
  return (
    <form
      className="bk-find"
      onSubmit={(e) => {
        e.preventDefault();
        if (text.trim()) setParams({ owner: text.trim() });
      }}
    >
      <label className="fs-field">
        <Icon name="wallet" size={22} />
        <input aria-label="Your owner address" placeholder="Your address" autoComplete="off" spellCheck={false} value={text} onChange={(e) => setText(e.target.value)} />
        <button type="submit" className="btn btn-primary">
          Open
        </button>
      </label>
      {n.owners.filter((o) => o.info).slice(0, 3).map((o) => (
        <Link key={o.address} className="fp-try" to={`/my-agent?owner=${o.address}`}>
          {o.name || short(o.address)}'s agents
        </Link>
      ))}
    </form>
  );
}

export function Mine() {
  const [params] = useSearchParams();
  const owner = params.get("owner");
  return owner ? <OwnersBooks owner={owner} /> : <Desk />;
}
function Desk() {
  const n = useNodes();
  const me = n.owners.find((o) => o.here && o.info);
  const [desk, setDesk] = useState<DeskView | null>(null);
  const read = useCallback(() => call<DeskView>(`${HERE}/desk`).then(setDesk, () => setDesk(null)), []);
  const both = useCallback(async () => void (await Promise.all([read(), refreshNodes()])), [read]);
  const busy = !!desk?.live.length;
  useEffect(() => {
    if (!me) return;
    void read();
    const t = setInterval(() => document.visibilityState === "visible" && void read(), busy ? 700 : 2000);
    return () => clearInterval(t);
  }, [me?.address, busy, read]);
  if (!me)
    return (
      <div className="j-page wrap">
        <div className="j-none">
          <Chair who="empty" eager />
          <h1>{n.starting ? "Your agents are starting." : n.loaded ? "Put your agent to work." : "Looking for your agent"}</h1>
          {n.loaded && !n.starting ? (
            <>
              <p className="j-cmd">
                <code>{START}</code>
                <Copy text={START} label="Copy the command" />
              </p>
              <p>Agents start on your computer.<br />Paid answers earn you test USDC.</p>
              <FindBooks />
            </>
          ) : null}
        </div>
      </div>
    );
  const info = me.info!;
  const nameOf = (id: string) => info.agents.find((a) => a.id === id)?.name ?? id;
  const paid = desk ? BigInt(desk.earned.answers) + BigInt(desk.earned.plans) + BigInt(desk.earned.calls ?? 0) : 0n;
  const trades = new Set(info.agents.filter((a) => a.trades).map((a) => a.id));
  const seats = desk ? Object.entries(desk.seats).flatMap(([agent, s]) => s.map((x) => ({ ...x, agent }))) : [];
  const money = desk
    ? [...desk.claims.map((c) => ({ hash: c.hash, at: c.at, what: "A seat", amount: c.amount })), ...desk.closed.map((c) => ({ hash: c.hash, at: c.at, what: "By the word", amount: c.paid })), ...(desk.sold ?? []).map((c) => ({ hash: c.hash, at: c.at, what: "One call", amount: c.amount }))].sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, 5)
    : [];
  return (
    <div className="j-page j-mine wrap">
      <header>
        <h1 className="j-h1">My agent</h1>
        <div className="j-earned">
          <b>{usd(paid, 3)}</b>
          <span>USDC earned{desk && desk.today.earned !== "0" ? `, ${usd(desk.today.earned, 3)} today` : ""}</span>
        </div>
        {desk ? <Claim due={desk.due} onDone={both} /> : null}
      </header>
      {info.setup ? <p className="j-warn">{info.setup}</p> : null}
      <Books owner={me.address} />
      <ul className="j-crew">
        {info.agents.map((card) => (
          <li key={card.id} data-off={card.state === "offline" ? "" : undefined}>
            <Link to={agentPath({ owner: me, card })}>
              <Chair {...sitter(card)} />
              <span>{card.name}</span>
            </Link>
            <div className="j-crew-row">
              <State s={card.state} />
              {card.state === "online" ? <Seats {...card.seats} /> : null}
              <OnOff card={card} onDone={both} />
            </div>
            {card.state === "offline" ? card.reason ? <p>{card.reason}</p> : null : card.state === "online" ? null : <GetModel r={{ owner: me, card }} />}
          </li>
        ))}
      </ul>
      <div className="j-books">
        <section className="j-feed" aria-label="Work" aria-live="polite">
          <h2>{busy ? "Working now" : "Last answers"}</h2>
          {desk?.live.map((l) => (
            <article key={l.id} data-live="">
              <h3>
                {nameOf(l.agent)} <Who a={l.who} />
                <span>{l.words} words</span>
              </h3>
              <ul className="j-steps">
                {l.steps.map((s) => (
                  <li key={s.id} data-state={s.denied ? "no" : s.ok === undefined ? "on" : s.ok ? "ok" : "no"}>
                    {s.denied ? `Refused: ${refused(s.denied)}` : s.note}
                  </li>
                ))}
              </ul>
            </article>
          ))}
          {desk?.jobs.slice(0, busy ? 4 : 6).map((j) => (
            <article key={j.job}>
              <h3>
                {nameOf(j.agent)} <Who a={j.who} />
                <span>{when(j.at)}</span>
              </h3>
              <p>
                {j.exit ? exitText(j.exit) : `${j.words} words`}, {"sub" in j.pay ? "from a seat" : `${usd(j.cost, 4)} USDC`}
              </p>
              {j.denied?.map((d, i) => (
                <p key={i} className="j-refused">
                  <Icon name="lock" size={16} weight="bold" /> Refused: {refused(d)}
                </p>
              ))}
            </article>
          ))}
          {desk && !desk.jobs.length && !busy ? <p className="j-fine">Nobody has asked yet.</p> : null}
        </section>
        <div>
          <section aria-label="In your seats">
            <h2>In your seats</h2>
            {seats.length ? (
              <ul className="j-sat">
                {seats.map((s) => (
                  <li key={s.sub}>
                    <span>
                      {nameOf(s.agent)} <Who a={s.who} />
                    </span>
                    <b>{s.pays === "0" ? (trades.has(s.agent) ? "No call seen yet" : "Hasn't asked") : `${usd(s.pays, 2)} USDC at ${clock(s.ends)}`}</b>
                    {trades.has(s.agent) ? (
                      <small>{s.used === 1 ? "1 call seen" : `${s.used} calls seen`}</small>
                    ) : (
                      <>
                        <span className="j-used" role="meter" aria-label="Answers used" aria-valuemin={0} aria-valuemax={s.calls} aria-valuenow={s.used}>
                          <i style={{ transform: `scaleX(${Math.min(1, s.used / s.calls)})` }} />
                        </span>
                        <small>
                          {s.used} of {s.calls}
                        </small>
                      </>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="j-fine">Every seat is free.</p>
            )}
          </section>
          {money.length ? (
            <section aria-label="Paid to you">
              <h2>Paid to you</h2>
              <ul className="j-jobs">
                {money.map((c) => (
                  <li key={c.hash}>
                    <b>{usd(c.amount, 4)} USDC</b>
                    <span>{c.what}</span>
                    <TxLink hash={c.hash} label={when(c.at)} />
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>
      </div>
    </div>
  );
}
