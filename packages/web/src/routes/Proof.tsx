/** /proof: every recorded tx (CoW explorer tx table) with ledger, action, contract, amount, status, label and a stellar.expert link. */
import { useMemo, useState } from "react";
import { m as motion } from "motion/react";
import { ProofRow } from "../ui/Rows";
import { Icon, PageArt } from "../ui/primitives";
import { EmptyState } from "../ui/States";
import { StatStrip } from "../ui/StatStrip";
import { PROOF, PROOF_REFUSALS, runs, type Area } from "../data/recorded";

const AREAS: (Area | "All")[] = ["All", "Escrow", "Swap", "Plans", "Budget", "Paid calls", "Setup"];
const PAGE = 40;

export function Proof() {
  const [area, setArea] = useState<Area | "All">("All");
  const [status, setStatus] = useState<"all" | "success" | "refused">("all");
  const [q, setQ] = useState("");
  const [source, setSource] = useState("all");
  const [shown, setShown] = useState(PAGE);
  const sources = useMemo(() => [...new Set(PROOF.map((p) => p.source))], []);
  const rows = useMemo(() => {
    const s = q.trim().toLowerCase();
    return PROOF.filter((p) => (area === "All" || p.area === area) && (status === "all" || (status === "success") === (p.expect === "success")) && (source === "all" || p.source === source) && (!s || `${p.label} ${p.hash} ${p.by ?? ""} ${p.reason ?? ""}`.toLowerCase().includes(s)));
  }, [area, status, q, source]);
  const count = (a: Area | "All") => (a === "All" ? PROOF.length : PROOF.filter((p) => p.area === a).length);
  return (
    <div className="page">
      <div className="wrap">
        <div className="page-head">
          <div>
            <h1 className="h1">Proof</h1>
            <p className="lede">Every tx the recorded runs sent, newest first. Refusals were sent on purpose to show a guard holds and are labelled. Re-check all of them against Horizon without keys: <code className="kbd">pnpm verify</code>.</p>
          </div>
          <PageArt name="proof-stamp" />
        </div>
        <StatStrip
          compact
          stats={[
            { label: "Recorded txs", value: PROOF.length, source: "deployments + runs/*.json" },
            { label: "Succeeded", value: PROOF.length - PROOF_REFUSALS.length, source: "expect = success", tone: "pass" },
            { label: "Refused on purpose", value: PROOF_REFUSALS.length, source: "expect = failure, labelled", tone: "fail" },
            { label: "Run files", value: runs.length, source: "bundled at build time, sha256 kept" },
          ]}
        />
        <div className="tabs" role="tablist" aria-label="Area">
          {AREAS.map((a) => (
            <button key={a} type="button" role="tab" aria-selected={area === a} className="tab" onClick={() => (setArea(a), setShown(PAGE))}>
              {area === a ? <motion.span layoutId="proof-tab" className="tab-ind" /> : null}
              {a} <span className="count">{count(a)}</span>
            </button>
          ))}
        </div>
        <div className="toolbar">
          <label className="search">
            <Icon name="search" />
            <span className="sr-only">Search transactions</span>
            <input className="input" placeholder="Search label, hash, agent or reason" value={q} onChange={(e) => (setQ(e.target.value), setShown(PAGE))} />
          </label>
          <div className="seg" role="group" aria-label="Status">
            {(["all", "success", "refused"] as const).map((s) => (
              <button key={s} type="button" aria-pressed={status === s} onClick={() => (setStatus(s), setShown(PAGE))}>
                {status === s ? <motion.span layoutId="proof-status" className="seg-ind" /> : null}
                {s === "all" ? "All" : s === "success" ? "Success" : "Refused"}
              </button>
            ))}
          </div>
          <label className="sr-only" htmlFor="src">
            Source file
          </label>
          <select id="src" className="select toolbar-sort" value={source} onChange={(e) => (setSource(e.target.value), setShown(PAGE))}>
            <option value="all">All sources</option>
            {sources.map((s) => (
              <option key={s} value={s}>
                {s.replace("runs/", "")}
              </option>
            ))}
          </select>
        </div>
        <div className="proof-head" aria-hidden="true">
          <span>Ledger</span>
          <span>Action</span>
          <span>Contract</span>
          <span className="r">Amount</span>
          <span>Status</span>
          <span />
        </div>
        {rows.length === 0 ? (
          <EmptyState art="empty-proof" title="No tx matches these filters">Clear the search or pick another area.</EmptyState>
        ) : (
          <ul className="proof-list">
            {rows.slice(0, shown).map((r) => (
              <ProofRow key={r.hash} r={r} />
            ))}
          </ul>
        )}
        {rows.length > shown ? (
          <div className="more">
            <button type="button" className="btn btn-outline btn-sm" onClick={() => setShown((n) => n + PAGE)}>
              Show {Math.min(PAGE, rows.length - shown)} more of {rows.length - shown}
            </button>
          </div>
        ) : null}
        <p className="small muted">Showing {Math.min(shown, rows.length)} of {rows.length}. Amounts are as labelled in the run; links open stellar.expert (testnet).</p>
      </div>
    </div>
  );
}
