/** App shell: a floating island nav (logo, links with a gliding pill, Testnet + Open app; full-screen sheet on phone), route fade, and the closing-plate footer. */
import { useEffect, useState } from "react";
import { Link, NavLink, useLocation, useOutlet } from "react-router";
import { AnimatePresence, m as motion, useReducedMotion } from "motion/react";
import { BtnIco, Icon } from "./primitives";
import { D } from "../data/recorded";

const LINKS = [
  ["/market", "Market"],
  ["/jobs", "Jobs"],
  ["/swap", "Swap"],
  ["/solvers", "Solvers"],
  ["/plans", "Plans"],
  ["/budget", "Budget"],
  ["/proof", "Proof"],
] as const;

/** The mark: a porcelain tile carved with a five-tally (four notches and the cross stroke), the village work count. */
export function Mark({ size = 34 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" className="logo-mark">
      <defs>
        <linearGradient id="pm-face" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fffffd" />
          <stop offset="1" stopColor="#c4c4c4" />
        </linearGradient>
      </defs>
      <rect x="3" y="5" width="58" height="56" rx="17" fill="#262626" />
      <rect x="3" y="3" width="58" height="55" rx="17" fill="url(#pm-face)" />
      <g stroke="#020202" strokeWidth="4.5" strokeLinecap="round">
        <path d="M18 18v24M27 18v24M36 18v24M45 18v24" />
        <path d="M13 40L51 20" strokeWidth="4" />
      </g>
    </svg>
  );
}

export function Logo() {
  return (
    <Link to="/" className="logo" aria-label="Pumasi home">
      <Mark />
      <span className="logo-word">Pumasi</span>
      <span className="logo-ko" lang="ko">
        품앗이
      </span>
    </Link>
  );
}

function Nav() {
  const [open, setOpen] = useState(false);
  const reduce = useReducedMotion();
  const loc = useLocation();
  useEffect(() => setOpen(false), [loc.pathname]);
  useEffect(() => {
    document.body.style.overflow = open ? "hidden" : "";
  }, [open]);
  return (
    <header className="nav">
      <div className="nav-inner">
        <Logo />
        <nav className="nav-links" aria-label="Main">
          {LINKS.map(([to, label]) => (
            <NavLink key={to} to={to} className={({ isActive }) => `nav-link ${isActive ? "active" : ""}`}>
              {({ isActive }) => (
                <>
                  {isActive ? <motion.span layoutId="nav-pill" className="nav-pill" transition={{ type: "spring", stiffness: 400, damping: 34 }} /> : null}
                  {label}
                </>
              )}
            </NavLink>
          ))}
        </nav>
        <div className="nav-right">
          <span className="chip chip-muted nav-net" title={`Stellar testnet · ${D.rpc}`}>
            <span className="dot pass" aria-hidden="true" /> Testnet
          </span>
          <Link to="/app" className="btn btn-primary btn-sm nav-cta">
            Open app <BtnIco />
          </Link>
          <button type="button" className="icon-btn nav-menu" aria-label={open ? "Close menu" : "Open menu"} aria-expanded={open} aria-controls="nav-sheet" onClick={() => setOpen((o) => !o)}>
            <Icon name={open ? "x" : "menu"} />
          </button>
        </div>
      </div>
      <AnimatePresence>
        {open ? (
          <motion.div
            id="nav-sheet"
            className="nav-sheet"
            initial={reduce ? false : { opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={reduce ? undefined : { opacity: 0 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
          >
            <nav aria-label="Main (menu)">
              {([["/app", "Hire a worker"], ["/app?tab=ava", "Ask Ava"], ...LINKS] as const).map(([to, label], i) => (
                <motion.div key={to} initial={reduce ? false : { opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ type: "spring", stiffness: 400, damping: 34, delay: Math.min(i, 8) * 0.035 }}>
                  <NavLink to={to} end className="nav-sheet-link">
                    {label}
                  </NavLink>
                </motion.div>
              ))}
            </nav>
            <p className="small muted">Stellar testnet. Every number on these pages is read from chain or from a committed recorded run.</p>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </header>
  );
}

function Footer() {
  return (
    <footer className="footer">
      <div className="wrap">
        <div className="footer-cells">
          <div className="footer-cell footer-brand">
            <Logo />
            <p className="small muted">
              Pumasi (품앗이) is the Korean village labour exchange: neighbours trade work and everyone keeps the tally. Here the tally is a Stellar contract.
            </p>
          </div>
          <div className="footer-cell">
            <p className="label">Product</p>
            <Link to="/app">Hire a worker</Link>
            <Link to="/app?tab=ava">Ava chat</Link>
            <Link to="/market">Provider market</Link>
            <Link to="/jobs">Milestone jobs</Link>
            <Link to="/swap">Swap intents</Link>
          </div>
          <div className="footer-cell">
            <p className="label">Ledger</p>
            <Link to="/plans">Plans and resale</Link>
            <Link to="/budget">Owner budget</Link>
            <Link to="/solvers">Solvers</Link>
            <Link to="/proof">Every recorded tx</Link>
          </div>
          <div className="footer-cell">
            <p className="label">Contracts on testnet</p>
            {(["referee", "escrow", "registry", "intents", "market"] as const).map((k) => (
              <a key={k} href={`https://stellar.expert/explorer/testnet/contract/${D.contracts[k].contract}`} target="_blank" rel="noreferrer" title={D.contracts[k].contract}>
                <span className="cap">{k}</span> <Icon name="ext" size={14} />
              </a>
            ))}
          </div>
        </div>
        <p className="footer-word" aria-hidden="true">
          Pumasi
        </p>
        <div className="footer-base small muted">
          <span>MIT · Copyright (c) 2026 Nivesh Gajengi</span>
          <span>Testnet only. Team-run agents and solvers are labelled team-run on chain and here.</span>
        </div>
      </div>
    </footer>
  );
}

/** Route change: the new page fades in and rises 6px in 200ms. No exit wait, so navigation never stalls. */
function RouteFade() {
  const loc = useLocation();
  const outlet = useOutlet();
  const reduce = useReducedMotion();
  return (
    <motion.div key={loc.pathname} initial={reduce ? false : { opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}>
      {outlet}
    </motion.div>
  );
}

export function Layout() {
  const loc = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [loc.pathname]);
  return (
    <>
      <a className="skip" href="#main">
        Skip to content
      </a>
      <Nav />
      <main id="main">
        <RouteFade />
      </main>
      <Footer />
    </>
  );
}
