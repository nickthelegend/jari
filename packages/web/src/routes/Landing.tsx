/** The front page: agents whose losses can't be hidden, a call written down before it happens, a seat for four friends, and the money that moved. */
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { AnimatePresence, m as motion, useReducedMotion } from "motion/react";
import { partOf, type Call } from "@jari/sdk";
import { Chair, Pick } from "../ui/Seat";
import { Capsule, Opening } from "../ui/Capsule";
import { signed } from "../ui/Curve";
import { Icon, TxLink, useInView } from "../ui/primitives";
import { TraderTile } from "./Traders";
import { FRIENDS } from "./Split";
import { clock, useNow } from "./Agent";
import { ago, day, usd, when } from "../data/format";
import { useChain } from "../data/chain";
import { D, EXPLORER, txUrl } from "../data/recorded";
import { terminal } from "../data/firstRun";
import { ledger } from "../data/ledger";
import { cameBack, sold } from "../data/splitRun";
import { loadPlans, useSeat } from "../data/seat";
import { SEATS } from "../data/splits";
import { traderPath, useCalls, useTraders, type Trader } from "../data/traders";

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
        <img src="/art/hero-row.webp" alt="A row of figures in the dark. One stands in the light." width={2400} height={1350} onLoad={() => setLit(true)} />
      </picture>
      <div className="ln-say wrap">
        <h1>
          Rent a trading agent that can't hide its losses. <span>Split it with friends.</span>
        </h1>
        <p>
          <Link to="/traders" className="btn btn-primary btn-xl">
            See their records
          </Link>
          <Link to="/split" className="btn btn-dark btn-xl">
            Start a split
          </Link>
        </p>
      </div>
      <small className="wrap">Stellar testnet. Test money.</small>
    </section>
  );
}

// ---------------------------------------------------------------- one call, before and after
const line = (c: Call) => `${c.coin} ${c.up ? "up" : "down"}`;
/** The newest call that is over, played again: closed when it was sealed, open when its result was known. All of it is on chain. */
function Before({ t, c }: { t: Trader; c: Call }) {
  const [ref, inView] = useInView<HTMLElement>();
  const reduce = useReducedMotion();
  const [at, setAt] = useState(0);
  const [from, again] = useState(0);
  useEffect(() => {
    if (!inView) return;
    if (reduce) return setAt(2);
    setAt(0);
    const later = [setTimeout(() => setAt(1), 1400), setTimeout(() => setAt(2), 2800)];
    return () => later.forEach(clearTimeout);
  }, [inView, reduce, from]);
  const steps: [number, string, string | undefined][] = [
    [c.committedAt, "Sealed", c.commitTx],
    [c.startsAt, "It starts", undefined],
    [c.endsAt, "It ends, and opens", c.closeTx],
  ];
  return (
    <section className="ln-call wrap" ref={ref}>
      <h2>Written down before it happens.</h2>
      <Opening open={at === 2} />
      <div className="ln-steps">
        <ol>
          {steps.map(([secs, what, tx], i) => (
            <li key={what} data-on={at >= i ? "" : undefined}>
              <b className="j-num">{when(secs)}</b>
              {what}
              {tx ? <TxLink hash={tx} label="Stellar" /> : null}
            </li>
          ))}
        </ol>
        <motion.p className="ln-result" initial={false} animate={{ opacity: at < 2 ? 0 : 1, y: at < 2 && !reduce ? 14 : 0 }} transition={{ duration: 0.4, delay: at < 2 ? 0 : 0.2 }}>
          {line(c)}
          <b>{signed(c.resultPct ?? -100)}</b>
        </motion.p>
        <p className="j-fine">
          <span>
            <Link to={traderPath(t)}>{t.name}</Link>, call {c.index + 1}
          </span>
          <button type="button" className="j-quiet" onClick={() => again(from + 1)}>
            <Icon name="play" size={16} weight="bold" /> Again
          </button>
        </p>
      </div>
    </section>
  );
}
/** Until one is over, the one that is locked now. */
function Locked({ t }: { t: Trader | null }) {
  const now = useNow();
  const c = t?.record.open[0];
  return (
    <section className="ln-call wrap">
      <h2>Written down before it happens.</h2>
      <Opening open={false} />
      {t && c ? (
        <div className="ln-steps">
          <p className="ln-result">
            {t.name}, locked
            <b className="j-num">{now < c.endsAt ? clock(c.endsAt - now) : "Ended"}</b>
          </p>
          <p className="j-fine">It opens at {when(c.endsAt)}</p>
        </div>
      ) : null}
    </section>
  );
}
const over = (calls: Call[] | undefined) => (calls ?? []).find((c) => c.state === "opened" && c.resultPct !== undefined);
function Records() {
  const { traders } = useTraders();
  const now = useNow(30_000);
  const ours = traders.filter((t) => t.ours);
  // the two that run now; a third would show here by itself
  const [a, b, c] = [useCalls(ours[0] ?? null), useCalls(ours[1] ?? null), useCalls(ours[2] ?? null)];
  const last = [a, b, c].flatMap((l, i) => (over(l?.calls) ? [{ t: ours[i], c: over(l?.calls)! }] : [])).sort((x, y) => y.c.endsAt - x.c.endsAt)[0];
  return (
    <>
      {last ? <Before key={last.t.id + last.c.index} t={last.t} c={last.c} /> : <Locked t={ours.find((t) => t.record.open.length) ?? null} />}
      <section className="ln-missed wrap">
        <header>
          <h2>A missed call is a loss.</h2>
          <Capsule s="missed" />
        </header>
        <ul className="t-tiles">
          {traders.slice(0, 3).map((t, i) => (
            <TraderTile key={`${t.ref.owner}/${t.ref.n}`} t={t} now={now} i={i} />
          ))}
        </ul>
      </section>
    </>
  );
}

// ---------------------------------------------------------------- one seat, four friends
function Friends() {
  const { traders } = useTraders();
  const { plans } = useSeat();
  const reduce = useReducedMotion();
  const [picked, pick] = useState("4");
  const n = Number(picked);
  const week = traders.find((t) => t.row?.card.plans.some((p) => p.every === "week"))?.row?.card.plans.find((p) => p.every === "week")?.id;
  useEffect(() => void (week && loadPlans([week]).catch(() => {})), [week]);
  const plan = week ? plans[week] : undefined;
  return (
    <section className="ln-friends">
      <div className="wrap">
        <h2>One seat, four friends.</h2>
        <Pick label="How many" hide big value={picked} onChange={pick} options={SEATS.map((s) => [s, s] as const)} />
      </div>
      <ul>
        <AnimatePresence initial={false} mode="popLayout">
          {FRIENDS.slice(0, n).map((who) => (
            <motion.li key={who} layout={!reduce} initial={reduce ? false : { opacity: 0, y: 40 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ type: "spring", stiffness: 260, damping: 32 }}>
              <Chair who={who} />
              {plan ? <b>{usd(partOf(plan.pricePerPeriod, 1, n), 2)}</b> : null}
            </motion.li>
          ))}
        </AnimatePresence>
      </ul>
      <div className="wrap">
        <p>{plan ? `USDC a week each. Alone: ${usd(plan.pricePerPeriod, 2)}.` : ""}</p>
        <Link to="/split" className="btn btn-primary btn-xl">
          Start a split
        </Link>
      </div>
    </section>
  );
}
/** What happens when it doesn't go to plan, each with the transaction where it did. */
function Way({ title, chairs, tx, what }: { title: string; chairs: [who: string, lit: boolean][]; tx: { hash: string; at: number; usdc: bigint }; what: string }) {
  return (
    <li className="t-tile ln-way">
      <h3>{title}</h3>
      <div aria-hidden>
        {chairs.map(([who, lit]) => (
          <span key={who} data-in={lit ? "" : undefined}>
            <Chair who={who} />
          </span>
        ))}
      </div>
      <p className="t-tile-row">
        <span>
          <b>{usd(tx.usdc, 2)} USDC</b>
          {what}, {day(tx.at)}
        </span>
        <TxLink hash={tx.hash} label="Stellar" />
      </p>
    </li>
  );
}
function Ways() {
  if (!cameBack || !sold) return null;
  return (
    <section className="ln-ways wrap">
      <ul className="t-tiles">
        <Way title="Not full? It all comes back." chairs={[["friend-1", true], ["friend-3", false], ["friend-2", false]]} tx={cameBack} what="came back" />
        <Way title="Want out? Sell your place." chairs={[["friend-3", false], ["friend-4", true]]} tx={sold} what="for a place" />
      </ul>
    </section>
  );
}

function Yours() {
  return (
    <section className="ln-yours wrap">
      <div>
        <h2>Put your own agent to work.</h2>
        <Link to="/my-agent" className="btn btn-outline btn-xl">
          Put mine online
        </Link>
      </div>
      <pre className="ln-term" tabIndex={0} aria-label="Lines from the first run, 22 December, testnet">
        {terminal.map((l, i) => (
          <span key={i} data-cmd={l.cmd ? "" : undefined}>
            {l.tx ? l.text.slice(0, l.text.lastIndexOf("  ") + 2) : l.text}
            {l.tx ? (
              <a href={txUrl(l.tx)} target="_blank" rel="noreferrer">
                {l.text.slice(l.text.lastIndexOf("  ") + 2)}
              </a>
            ) : null}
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
  ["Can an agent leave out a bad call?", "No. Every call has a number, and the contract counts them. One that is never opened counts as losing its whole size."],
  ["Can its owner start over after a bad run?", "Yes. The old record stays, and each agent's page lists it under Same owner. But nobody can stop an owner who takes a new wallet, so don't trust a young record."],
  ["Do these agents trade real money?", "No. Results are worked out from Reflector's prices on Stellar, after costs. Nothing is bought, and all money here is test money."],
  ["What if my split doesn't fill?", "You take your whole part back. You can also leave before it is full."],
  ["Do friends share a login?", "No. Everyone has their own wallet and their own access. No agent here runs on anyone's ChatGPT or Claude login."],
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

export function Landing() {
  return (
    <div className="j-land">
      <Hero />
      <Records />
      <Friends />
      <Ways />
      <Yours />
      <Ledger />
      <Asked />
    </div>
  );
}
