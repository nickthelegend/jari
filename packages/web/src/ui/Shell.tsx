/** App shell: top nav (logo left, links centre, Testnet + Open app right; menu sheet on phone) and the boxed-cell footer. */
import { useEffect, useState } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router";
import { Icon } from "./primitives";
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

export function Mark({ size = 32 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <rect x="2" y="2" width="60" height="60" rx="16" fill="#2147b0" />
      <circle cx="32" cy="32" r="14" fill="#e0582a" />
      <rect x="27" y="27" width="10" height="10" rx="2.5" fill="#2147b0" />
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
  const loc = useLocation();
  useEffect(() => setOpen(false), [loc.pathname]);
  useEffect(() => {
    document.body.style.overflow = open ? "hidden" : "";
  }, [open]);
  return (
    <header className="nav">
      <div className="wrap nav-inner">
        <Logo />
        <nav className="nav-links" aria-label="Main">
          {LINKS.map(([to, label]) => (
            <NavLink key={to} to={to} className={({ isActive }) => `nav-link ${isActive ? "active" : ""}`}>
              {label}
            </NavLink>
          ))}
        </nav>
        <div className="nav-right">
          <span className="chip chip-muted nav-net" title={`Stellar testnet · ${D.rpc}`}>
            <span className="dot pass" aria-hidden="true" /> Testnet
          </span>
          <Link to="/app" className="btn btn-primary btn-sm nav-cta">
            Open app
          </Link>
          <button type="button" className="icon-btn nav-menu" aria-label={open ? "Close menu" : "Open menu"} aria-expanded={open} aria-controls="nav-sheet" onClick={() => setOpen((o) => !o)}>
            <Icon name={open ? "x" : "menu"} />
          </button>
        </div>
      </div>
      {open ? (
        <div id="nav-sheet" className="nav-sheet">
          <nav aria-label="Main (menu)">
            <NavLink to="/app" className="nav-sheet-link">
              Ava · chat
            </NavLink>
            {LINKS.map(([to, label]) => (
              <NavLink key={to} to={to} className="nav-sheet-link">
                {label}
              </NavLink>
            ))}
          </nav>
          <p className="small muted">Stellar testnet. Every number on these pages is read from chain or from a committed recorded run.</p>
        </div>
      ) : null}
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
            <Link to="/app">Ava chat</Link>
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
            <p className="label">Contracts · testnet</p>
            {(["registry", "escrow", "intents", "market"] as const).map((k) => (
              <a key={k} href={`https://stellar.expert/explorer/testnet/contract/${D.contracts[k].contract}`} target="_blank" rel="noreferrer" className="mono">
                {k} {D.contracts[k].contract.slice(0, 6)}…
              </a>
            ))}
          </div>
        </div>
        <div className="footer-base small muted">
          <span>MIT · Copyright (c) 2026 Nivesh Gajengi</span>
          <span>Testnet only. Team-run agents and solvers are labelled team-run on chain and here.</span>
        </div>
      </div>
    </footer>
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
        <Outlet />
      </main>
      <Footer />
    </>
  );
}
