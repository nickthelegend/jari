/**
 * Live bid ladder (Freelancer bids + CoW tx table): best bid first as stacked enamel slabs, the
 * leader raised and inverted to porcelain, the reference (or signed floor before settle) as a
 * hatched divider, refused bids labelled. New rows slide in with layout motion (off under reduced motion).
 */
import { AnimatePresence, m as motion } from "motion/react";
import { units } from "../data/format";
import { nameOf } from "../data/recorded";
import { Avatar, Status, TeamRun, TxLink } from "./primitives";
import { EmptyState } from "./States";

export interface LadderBid {
  solver: string;
  promisedOut: bigint;
  ledger: number;
  wins?: number;
}
export interface LadderRefusal {
  who: string;
  label: string;
  hash: string;
  reason?: string;
}

export function BidLadder({
  title,
  status,
  bids,
  line,
  lineLabel,
  unit,
  solverBps,
  winner,
  window: win,
  refusals = [],
}: {
  title: string;
  status: string;
  bids: LadderBid[];
  line: bigint;
  lineLabel: string;
  unit: string;
  solverBps: number;
  winner?: string | null;
  window?: string;
  refusals?: LadderRefusal[];
}) {
  const sorted = [...bids].sort((a, b) => (b.promisedOut > a.promisedOut ? 1 : b.promisedOut < a.promisedOut ? -1 : 0));
  const leader = winner ?? sorted[0]?.solver;
  const lineAt = sorted.findIndex((b) => b.promisedOut < line);
  const rows: ({ kind: "bid"; b: LadderBid; rank: number } | { kind: "line" })[] = [];
  sorted.forEach((b, i) => {
    if (i === lineAt) rows.push({ kind: "line" });
    rows.push({ kind: "bid", b, rank: i + 1 });
  });
  if (lineAt === -1) rows.push({ kind: "line" });
  const vs = (out: bigint) => (line > 0n ? `${out >= line ? "+" : "−"}${(Math.abs(Number(((out - line) * 10000n) / line)) / 100).toFixed(2)}%` : "n/a");

  return (
    <section className="ladder card-flat" aria-label={`Bids for ${title}`}>
      <header className="ladder-head">
        <div>
          <p className="label">Bid ladder</p>
          <h3 className="h3">{title}</h3>
        </div>
        <div className="row">
          {win ? <span className="chip chip-muted mono">{win}</span> : null}
          <span className="chip chip-cobalt">
            {bids.length} bid{bids.length === 1 ? "" : "s"}
          </span>
          <Status s={status} />
        </div>
      </header>
      {bids.length === 0 ? (
        <EmptyState art="empty-bids" title="Waiting for solver bids">The registry is open: any registered solver may bid during the window. Hana and Dul are team-run.</EmptyState>
      ) : (
        <ol className="ladder-rows">
          <AnimatePresence initial={false}>
          {rows.map((r, i) =>
            r.kind === "line" ? (
              <motion.li layout key="line" className="ladder-line" transition={{ type: "spring", stiffness: 400, damping: 34 }}>
                <span className="mono">{lineLabel}</span>
                <span className="mono">
                  {units(line, 4)} {unit}
                </span>
              </motion.li>
            ) : (
              <motion.li
                layout
                key={r.b.solver + r.b.ledger}
                className={`ladder-row ${r.b.solver === leader ? "lead" : ""} ${status !== "Open" ? "closed" : ""}`}
                initial={{ opacity: 0, x: -12 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: 12 }}
                transition={{ type: "spring", stiffness: 400, damping: 34 }}
              >
                <span className="mono ladder-rank">{r.rank}</span>
                <span className="ladder-who">
                  <Avatar name={nameOf(r.b.solver) ?? "?"} size={28} />
                  <span className="ladder-name">{nameOf(r.b.solver) ?? r.b.solver.slice(0, 6)}</span>
                  <TeamRun />
                </span>
                <span className="mono ladder-out">
                  {units(r.b.promisedOut, 4)} <span className="muted">{unit}</span>
                </span>
                <span className={`mono ladder-vs ${r.b.promisedOut >= line ? "kaki" : "fail"}`}>{vs(r.b.promisedOut)}</span>
                <span className="mono ladder-share muted">{solverBps / 100}% of surplus</span>
                <span className="mono ladder-ledger muted">L{r.b.ledger.toLocaleString("en-US")}</span>
                {r.b.solver === leader ? <span className="chip chip-kaki ladder-flag">{status === "Settled" ? "winner" : "leading"}</span> : <span />}
              </motion.li>
            ),
          )}
          </AnimatePresence>
        </ol>
      )}
      {refusals.length ? (
        <div className="ladder-refusals">
          <p className="label">Refused on chain (labelled)</p>
          {refusals.map((x) => (
            <p key={x.hash} className="refusal-line small">
              <span className="chip chip-fail">{x.reason ?? "refused"}</span>
              <span>{x.label}</span>
              <TxLink hash={x.hash} />
            </p>
          ))}
        </div>
      ) : null}
    </section>
  );
}
