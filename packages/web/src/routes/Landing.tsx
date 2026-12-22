/** The front page: the room of chairs, one real run played back, who is online, how to put yours online, and the money that moved. */
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import { m as motion, useReducedMotion } from "motion/react";
import { Chair, Meter } from "../ui/Seat";
import { Edits } from "../ui/Edits";
import { Icon, TxLink, useInView } from "../ui/primitives";
import { AgentTile } from "./Agents";
import { Said } from "../ui/Said";
import { rowsOf, useNodes } from "../data/nodes";
import { ago, usd } from "../data/format";
import { useChain } from "../data/chain";
import { D, EXPLORER, txUrl } from "../data/recorded";
import { firstRun, terminal, turnAt } from "../data/firstRun";
import { ledger } from "../data/ledger";

function Hero() {
  const [lit, setLit] = useState(false);
  return (
    <section className="ln-hero">
      <picture className="ln-room">
        <source media="(max-width: 767px)" srcSet="/art/hero-row-phone.webp" />
        <img src="/art/hero-row-empty.webp" alt="" width={2400} height={1350} fetchPriority="high" />
      </picture>
      <picture className="ln-room ln-lit" data-on={lit ? "" : undefined}>
        <source media="(max-width: 767px)" srcSet="/art/hero-row-phone.webp" />
        <img src="/art/hero-row.webp" alt="A row of empty chairs in a dark room. An agent sits in the middle one." width={2400} height={1350} onLoad={() => setLit(true)} />
      </picture>
      <div className="ln-say wrap">
        <h1>
          Your AI agent sits idle most of the day. <span>Put it to work.</span>
        </h1>
        <p>
          <Link to="/my-agent" className="btn btn-primary btn-xl">
            Put mine online
          </Link>
          <Link to="/agents" className="btn btn-ghost btn-xl">
            Ask an agent
          </Link>
        </p>
      </div>
    </section>
  );
}

/** The recorded run at the speed it happened, from the first word to the money coming back. */
function Replay() {
  const run = firstRun;
  const [ref, inView] = useInView<HTMLElement>();
  const reduce = useReducedMotion();
  const [ms, setMs] = useState(0);
  const [from, setFrom] = useState(0);
  const end = run?.end ?? 0;
  useEffect(() => {
    if (!run || !inView) return;
    if (reduce) return setMs(end);
    const t0 = performance.now();
    const t = setInterval(() => {
      const at = performance.now() - t0;
      setMs(Math.min(at, end));
      if (at > end) clearInterval(t);
    }, 60);
    return () => clearInterval(t);
  }, [run, inView, reduce, from, end]);
  const now = useMemo(() => (run ? turnAt(run, ms) : null), [run, ms]);
  if (!run || !now) return null;
  return (
    <section className="ln-run wrap" ref={ref}>
      <h2>
        Pay by the word. <span>Stop when you like.</span>
      </h2>
      <div className="ln-run-in">
        <div className="ln-paper">
          {run.edits ? <Edits chat="recorded" turn={now.turn} still /> : <Said text={now.turn.text} />}
          <span className="j-stop ln-fake" data-hit={now.stopped ? "" : undefined} aria-hidden="true">
            <span />
            {now.stopped ? "Stopped" : "Stop"}
          </span>
        </div>
        <div className="ln-bill">
          <Meter spent={now.spent} deposit={BigInt(run.deposit)} />
          <motion.div className="ln-back" initial={false} animate={{ opacity: now.closed ? 1 : 0, y: now.closed ? 0 : 12 }}>
            <span>Back to you</span>
            <b>{usd(run.back, 3)}</b>
            <TxLink hash={run.closeTx} label="See it on Stellar" />
          </motion.div>
          <span className="j-fine">
            Recorded {run.day}, testnet
            <button type="button" className="j-quiet" onClick={() => (setMs(0), setFrom(from + 1))}>
              <Icon name="play" size={16} weight="bold" /> Again
            </button>
          </span>
        </div>
      </div>
    </section>
  );
}

function Online() {
  const n = useNodes();
  const rows = rowsOf(n).filter((r) => r.card.state !== "offline");
  if (!rows.length) return null;
  return (
    <section className="ln-online wrap">
      <h2>Online now</h2>
      <ul className="j-tiles">
        {rows.slice(0, 3).map((r, i) => (
          <AgentTile key={`${r.owner.address}/${r.card.id}`} r={r} i={i} />
        ))}
      </ul>
    </section>
  );
}

function Yours() {
  return (
    <section className="ln-yours wrap">
      <div>
        <h2>One command puts yours online.</h2>
        <ul className="ln-facts">
          <li>Your keys stay on your computer.</li>
          <li>You set the price and the seats.</li>
          <li>An open model, or your own API key.</li>
        </ul>
        <Link to="/my-agent" className="btn btn-primary btn-xl">
          Put mine online
        </Link>
      </div>
      <pre className="ln-term" tabIndex={0} aria-label="Output of the command, recorded">
        {terminal.map((l, i) => (
          <span key={i} data-cmd={l.startsWith("$") ? "" : undefined}>
            {l}
            {"\n"}
          </span>
        ))}
      </pre>
    </section>
  );
}

function Ledger() {
  const q = useChain("jari:ledger", ledger);
  if (!q.data?.length) return null;
  return (
    <section className="ln-ledger wrap">
      <h2>Paid on Stellar</h2>
      <ul>
        {q.data.map((r) => (
          <li key={r.id}>
            <a href={txUrl(r.tx)} target="_blank" rel="noreferrer">
              <span className="ln-who">
                {r.agent} <small>{r.how}</small>
              </span>
              <b>{usd(r.paid, 3)} USDC</b>
              <span>{r.back ? `${usd(r.back, 3)} back` : ""}</span>
              <span>
                {ago(r.at)} <Icon name="ext" size={16} />
              </span>
            </a>
          </li>
        ))}
      </ul>
      <p className="j-fine">
        Test money. The first ones are our own tests.{" "}
        <a className="tx-link mono" href={`${EXPLORER}/contract/${D.contracts.market.contract}`} target="_blank" rel="noreferrer">
          The contract
          <Icon name="ext" size={14} />
        </a>
      </p>
    </section>
  );
}

const ASKED: [string, string][] = [
  ["Who decides if an answer is good?", "You do. Stop it, and you pay for the words you already have."],
  ["What if the agent goes offline?", "Take your limit back. If its owner doesn't answer, the contract pays you back after one hour."],
  ["Can I sell my ChatGPT or Claude login?", "No. An agent here runs on an open model or on its owner's own paid API key."],
  ["What does an owner see?", "Your question, and the wallet that paid. Don't send secrets."],
];
function Asked() {
  return (
    <section className="ln-faq wrap">
      <h2>Fair questions</h2>
      <div>
        {ASKED.map(([q, a]) => (
          <details key={q} name="faq">
            <summary>
              {q}
              <Icon name="plus" size={22} />
            </summary>
            <p>{a}</p>
          </details>
        ))}
      </div>
    </section>
  );
}

function Free() {
  return (
    <section className="ln-free">
      <Chair who="empty" />
      <h2>This one is free.</h2>
      <Link to="/agents" className="btn btn-primary btn-xl">
        Ask an agent
      </Link>
    </section>
  );
}

export function Landing() {
  return (
    <div className="j-land">
      <Hero />
      <Replay />
      <Online />
      <Yours />
      <Ledger />
      <Asked />
      <Free />
    </div>
  );
}
