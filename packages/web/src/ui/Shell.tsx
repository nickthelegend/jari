/** App shell: a floating island nav (logo, three links with a gliding pill, the wallet), a tab bar on a phone, route fade and the footer. */
import { useEffect } from "react";
import { Link, NavLink, useLocation, useOutlet } from "react-router";
import { m as motion, useReducedMotion } from "motion/react";
import { WalletButton } from "./Wallet";
import { D } from "../data/recorded";

const LINKS = [
  ["/traders", "Traders"],
  ["/split", "Split"],
  ["/agents", "Agents"],
  ["/my-agent", "My agent"],
] as const;

/** The mark: a porcelain tile with a seat carved in it, seen from the front. */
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
      <path d="M15 27.5C15 18.4 21.6 13 32 13s17 5.4 17 14.5V31a6 6 0 0 1-6 6H21a6 6 0 0 1-6-6z" fill="#020202" />
      <path d="M22 26.5c0-4.3 3.6-7 10-7s10 2.7 10 7V30H22z" fill="#f3f3f1" />
      <path d="M32 37v8M22.5 47.5h19" stroke="#020202" strokeWidth="4.5" strokeLinecap="round" />
    </svg>
  );
}

export function Logo() {
  return (
    <Link to="/" className="logo" aria-label="Jari home">
      <Mark />
      <span className="logo-word">Jari</span>
      <span className="logo-ko" lang="ko">
        자리
      </span>
    </Link>
  );
}

function Links({ className }: { className: string }) {
  return (
    <nav className={className} aria-label="Main">
      {LINKS.map(([to, label]) => (
        <NavLink key={to} to={to} className={({ isActive }) => `nav-link ${isActive ? "active" : ""}`}>
          {({ isActive }) => (
            <>
              {isActive ? <motion.span layoutId={`${className}-pill`} className="nav-pill" transition={{ type: "spring", stiffness: 400, damping: 34 }} /> : null}
              {label}
            </>
          )}
        </NavLink>
      ))}
    </nav>
  );
}

function Nav() {
  return (
    <header className="nav">
      <div className="nav-inner">
        <Logo />
        <Links className="nav-links" />
        <div className="nav-right">
          <span className="chip chip-muted nav-net" title={`Stellar testnet · ${D.rpc}`}>
            Testnet
          </span>
          <WalletButton />
        </div>
      </div>
    </header>
  );
}

const FOOT = [["/traders", "Traders"], ["/split", "Split"], ["/agents", "Agents"], ["/chat", "Chat"], ["/my-agent", "My agent"], ["/docs", "Docs"], ["/earlier", "Earlier work"]] as const;
function Footer() {
  return (
    <footer className="foot-sm">
      <div className="wrap foot">
        <Logo />
        <div className="foot-links">
          {FOOT.map(([to, label]) => (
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
      {/* a conversation fills the screen, and its message box takes the tab bar's place on a phone */}
      {loc.pathname.startsWith("/chat") ? null : (
        <>
          <Footer />
          <Links className="j-tabs" />
        </>
      )}
    </>
  );
}
