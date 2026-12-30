/** App shell: a floating island nav (the name, the links with a gliding pill, the wallet), a tab bar on a phone, route fade and the footer. */
import { useEffect } from "react";
import { Link, NavLink, useLocation, useOutlet } from "react-router";
import { m as motion, useReducedMotion } from "motion/react";
import { SearchButton } from "./Search";
import { WalletButton } from "./Wallet";
import { D } from "../data/recorded";

const LINKS = [
  ["/agents", "Agents"],
  ["/rankings", "Rankings"],
  ["/traders", "Rent"],
  ["/split", "Split"],
  ["/my-agent", "My agent"],
] as const;

/** The name is the logo. The chair on its tile stands alone where there is no room for a word: the browser tab, an app icon. */
export function Logo() {
  return (
    <Link to="/" className="logo" aria-label="Jari home">
      Jari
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
          <SearchButton />
          <WalletButton />
        </div>
      </div>
    </header>
  );
}

const FOOT = [["/agents", "Agents"], ["/rankings", "Rankings"], ["/traders", "Rent"], ["/split", "Split"], ["/work", "Whole jobs"], ["/team", "Teams"], ["/chat", "Chat"], ["/my-agent", "My agent"], ["/cheat", "Try to cheat"], ["/docs", "Docs"], ["/earlier", "Earlier work"]] as const;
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
