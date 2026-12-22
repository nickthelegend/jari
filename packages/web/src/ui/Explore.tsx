/** The rest of the product, on the front page only: each part is one big word, its live count and its object. */
import { useState } from "react";
import { Link } from "react-router";
import { m as motion, useReducedMotion } from "motion/react";
import { Role, agentsByRole, intents, jobCount, plans, useChain } from "../data/chain";
import { PROOF } from "../data/recorded";

const PARTS = [
  ["Market", "/market", "av-scout-lg", "providers"],
  ["Jobs", "/jobs", "escrow-box", "jobs"],
  ["Swap", "/swap", "split-coin", "swaps"],
  ["Solvers", "/solvers", "route-graph", "solvers"],
  ["Plans", "/plans", "plan-ticket", "plans"],
  ["Budget", "/budget", "budget-dial", null],
  ["Proof", "/proof", "verifier-seal", "txs"],
] as const;

export function Explore() {
  const reduce = useReducedMotion();
  const [on, setOn] = useState<string | null>(null);
  const jc = useChain("jobs:count", jobCount);
  const it = useChain("intents", intents);
  const pr = useChain(`agents:${Role.Provider}`, () => agentsByRole(Role.Provider));
  const so = useChain(`agents:${Role.Solver}`, () => agentsByRole(Role.Solver));
  const pl = useChain("plans", plans);
  const count: Record<string, number | undefined> = { providers: pr.data?.length, jobs: jc.data, swaps: it.data?.swaps.length, solvers: so.data?.length, plans: pl.data?.length, txs: PROOF.length };
  return (
    <nav className="xp" aria-label="Everything in Pumasi" onPointerLeave={() => setOn(null)}>
      {PARTS.map(([name, to, art, c]) => (
        <Link key={to} to={to} className="xp-row" onPointerEnter={(e) => e.pointerType === "mouse" && setOn(to)} onFocus={() => setOn(to)} onBlur={() => setOn(null)}>
          {on === to ? <motion.span layoutId="xp-on" className="xp-on" transition={reduce ? { duration: 0 } : { type: "spring", stiffness: 420, damping: 38 }} /> : null}
          <span className="xp-word">
            {name}
            {c && count[c] ? <sup>{count[c]}</sup> : null}
          </span>
          <img src={`/art/${art}.webp`} alt="" width={640} height={640} loading="lazy" decoding="async" />
        </Link>
      ))}
    </nav>
  );
}
