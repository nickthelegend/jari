/** Run a solver from this page: one button, seven steps that tick as their transactions land, and what it earned. */
import { Link } from "react-router";
import { AnimatePresence, m as motion } from "motion/react";
import type { GuestStep, GuestUpdate } from "@pumasi/solver-sdk";
import { STEPS, guestName, useGuestSolver } from "../data/guest";
import { units } from "../data/format";
import { BtnIco, Icon, TxLink } from "./primitives";

const xlm = (v: unknown, dp = 2) => `${units(v as bigint, dp)}`;
const TITLES: Record<GuestStep, string> = {
  wallets: "Make two testnet wallets",
  register: "Register your solver",
  post: "Post a 20 XLM trade to solve",
  route: "Search every Soroswap pool",
  bid: "Bid what your route delivers",
  window: "Win the bidding",
  settle: "Settle and get paid",
};
function said(step: GuestStep, u?: GuestUpdate): string {
  if (!u) return "";
  if (step === "wallets") return "Funded by Friendbot";
  if (step === "register") return u.txs?.length ? "On the public registry now" : "Already on the registry";
  if (step === "post") return `Intent ${u.intent}: at least ${xlm(u.floor, 4)} USDC`;
  if (step === "route") return `${u.pools} pools, best route ${xlm(u.expected, 4)} USDC`;
  if (step === "bid") return `Promised ${xlm(u.promised, 4)} USDC`;
  if (step === "window") return `${u.bids} ${u.bids === 1 ? "bid" : "bids"}, yours is best`;
  return "Trader and solver paid in one transaction";
}

export function SolverRace() {
  const { st, run, address } = useGuestSolver();
  const r = st.result;
  const live = st.phase === "running";
  return (
    <section className="race" aria-label="Run a solver">
      <div className="race-go">
        <h2 className="h2">Be a solver for a minute</h2>
        <p>Your browser gets its own testnet wallet, registers as {guestName(address)}, bids on a real trade against anyone else who wants it, and settles it on Stellar.</p>
        <p className="race-clock" aria-live="off">
          {st.secs}
          <small>seconds</small>
        </p>
        <button type="button" className="btn btn-primary" onClick={() => void run()} disabled={live}>
          {live ? "Solving…" : st.phase === "done" ? "Solve another" : "Run a solver"} {live ? null : <BtnIco />}
        </button>
        {st.phase === "error" ? (
          <p className="race-err" role="alert">
            <strong>It stopped.</strong> {st.error}
          </p>
        ) : null}
      </div>
      <ol className="race-steps">
        {STEPS.map((s, i) => {
          const u = st.done[s];
          const on = !u && st.started.has(s) && live;
          const tx = u?.txs?.[u.txs.length - 1];
          return (
            <li key={s} className={`race-step ${u ? "ok" : on ? "on" : ""}`}>
              <span className="race-dot" aria-hidden="true">
                {u ? <Icon name="check" size={16} weight="bold" /> : on ? "" : i + 1}
              </span>
              <div>
                <strong>{TITLES[s]}</strong>
                {u ? <span>{said(s, u)}</span> : null}
              </div>
              {tx ? <TxLink hash={tx.hash} label="Transaction" /> : null}
            </li>
          );
        })}
      </ol>
      <AnimatePresence>
        {r ? (
          <motion.div className="race-won" initial={{ opacity: 0, clipPath: "inset(0 0 100% 0)" }} animate={{ opacity: 1, clipPath: "inset(0 0 0% 0)" }} transition={{ duration: 0.35, ease: [0.23, 1, 0.32, 1] }}>
            <div>
              <b>
                +{units(r.receipt.solverOut, 5)}
                <i>USDC</i>
              </b>
              <span>your solver's share</span>
            </div>
            <div>
              <b>
                +{units(r.receipt.userOut - r.receipt.reference, 5)}
                <i>USDC</i>
              </b>
              <span>extra for the trader, over the {units(r.receipt.reference, 4)} one pool pays</span>
            </div>
            <div>
              <Link to={`/swap/${r.intent}`} className="btn btn-dark">
                See the receipt <BtnIco />
              </Link>
              <span>Intent {r.intent.toString()}, read back from chain</span>
            </div>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </section>
  );
}
