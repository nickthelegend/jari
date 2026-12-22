/** App shell: a floating island nav (logo, links with a gliding pill, Testnet + Open app; full-screen sheet on phone), route fade, and the footer (big on the front page only). */
import { useEffect, useState } from "react";
import { Link, NavLink, useLocation, useOutlet } from "react-router";
import { AnimatePresence, m as motion, useReducedMotion } from "motion/react";
import { BtnIco, Icon } from "./primitives";
import { Explore } from "./Explore";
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
          </motion.div>
        ) : null}
      </AnimatePresence>
    </header>
  );
}

const FOOT = [["/app", "Hire"], ["/app?tab=ava", "Ava"], ...LINKS, ["/proof#on-chain", "On chain"], ["/docs", "Docs"]] as const;

/** The front page closes with the whole product, one big word each. Every other page gets one line. */
function Footer({ big }: { big: boolean }) {
  return (
    <footer className={big ? "" : "foot-sm"}>
      {big ? <Explore /> : null}
      <div className="wrap foot">
        <Logo />
        <div className="foot-links">
          {(big ? FOOT.filter(([to]) => to.startsWith("/app") || to.includes("#") || to === "/docs") : FOOT).map(([to, label]) => (
            <Link key={to} to={to}>
              {label}
            </Link>
          ))}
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
    if (!loc.hash) return;
    // the page may still be loading its chunk, so give its section a few tries to appear
    let tries = 0;
    const id = setInterval(() => {
      const el = document.getElementById(loc.hash.slice(1));
      if (el) el.scrollIntoView();
      if (el || ++tries > 40) clearInterval(id);
    }, 50);
    return () => clearInterval(id);
  }, [loc.pathname, loc.hash]);
  return (
    <>
      <a className="skip" href="#main">
        Skip to content
      </a>
      <Nav />
      <main id="main">
        <RouteFade />
      </main>
      <Footer big={loc.pathname === "/"} />
    </>
  );
}
