/**
 * Milestone rail (Escrow.com milestones + dashed connector with filled/hollow dots + "x / y" bar).
 * Node tokens: white porcelain check = passed, ringed black with a pulse = delivered/verifying,
 * recessed black = funded, hatched black with an x = failed, hatched = refunded; always with the word. After a failed node every later node is refunded.
 */
import type { ReactNode } from "react";
import { units } from "../data/format";
import { Copy, Icon, TxLink } from "./primitives";

export interface RailVerdict {
  verifier: string;
  pass: boolean;
  reportHash: string;
  why?: string;
  tx?: string;
}
export interface RailMilestone {
  n: number;
  title: string;
  amount: bigint;
  kind: string;
  verifierLabel: string;
  status: string;
  checkHash?: string;
  resultHash?: string | null;
  deliverTx?: string;
  verdicts: RailVerdict[];
  refundTx?: string;
}

const nodeOf = (s: string) => (s === "Released" ? "pass" : s === "Failed" ? "fail" : s === "Refunded" ? "refund" : s === "Delivered" ? "active" : "funded");
const NODE_ICON: Record<string, ReactNode> = {
  pass: <Icon name="check" size={16} />,
  fail: <Icon name="x" size={16} />,
  refund: null,
  active: null,
  funded: null,
};
const WORD: Record<string, string> = { pass: "Passed, released", fail: "Failed, refunded", refund: "Refunded to buyer", active: "Delivered, verifying", funded: "Funded in escrow" };

export function MilestoneRail({ ms, unit = "USDC", compact = false }: { ms: RailMilestone[]; unit?: string; compact?: boolean }) {
  const passed = ms.filter((m) => m.status === "Released").length;
  return (
    <div className={`mrail ${compact ? "compact" : ""}`}>
      <div className="mrail-head">
        <h2 className="h3">The verdicts</h2>
        <span className="mrail-count">
          {passed} of {ms.length} passed
        </span>
      </div>
      <div className="mrail-progress" aria-hidden="true">
        <span style={{ width: `${(passed / Math.max(1, ms.length)) * 100}%` }} />
      </div>
      <ol className="mrail-list">
        {ms.map((m, i) => {
          const node = nodeOf(m.status);
          const next = ms[i + 1];
          return (
            <li key={m.n} className={`mnode mnode-${node}`}>
              <div className="mnode-gutter" aria-hidden="true">
                <span className="mnode-dot">{NODE_ICON[node]}</span>
                {next ? <span className={`mnode-line ${node === "pass" ? "solid" : ""}`} /> : null}
              </div>
              <div className="mnode-body">
                <div className="mnode-top">
                  <h4 className="mnode-title">
                    {m.title}
                  </h4>
                  <span className={`mono mnode-amt ${node === "refund" || node === "fail" ? "strike-kaki" : ""}`}>
                    {units(m.amount, 4)} {unit}
                  </span>
                </div>
                <div className="mnode-chips">
                  <span className={`mnode-word ${node}`}>{WORD[node]}</span>
                  <span className="small muted">Judged by {m.verifierLabel}</span>
                </div>
                {!compact ? (
                  <div className="mnode-evidence">
                    {m.verdicts.map((v) => (
                      <div key={v.reportHash} className={`verdict ${v.pass ? "pass" : "fail"}`}>
                        <span className={`chip ${v.pass ? "chip-pass" : "chip-fail"}`}>
                          <Icon name={v.pass ? "check" : "x"} size={14} />
                          {v.verifier}: {v.pass ? "PASS" : "FAIL"}
                        </span>
                        {v.why ? <span className="small verdict-why">{v.why}</span> : null}
                        <span className="ev-line">
                          <span className="ev-k">report</span>
                          <span className="mono">{v.reportHash.slice(0, 12)}…</span>
                          {v.tx ? <TxLink hash={v.tx} label="attest tx" /> : null}
                        </span>
                      </div>
                    ))}
                    <details className="behind mnode-hashes">
                      <summary>
                        <Icon name="arrow" size={14} /> Hashes
                      </summary>
                    {m.checkHash ? (
                      <p className="ev-line">
                        <span className="ev-k">check</span>
                        <span className="mono">{m.checkHash.slice(0, 16)}…</span>
                        <Copy text={m.checkHash} label="Copy check hash" />
                      </p>
                    ) : null}
                    {m.resultHash ? (
                      <p className="ev-line">
                        <span className="ev-k">result</span>
                        <span className="mono">{m.resultHash.slice(0, 16)}…</span>
                        <Copy text={m.resultHash} label="Copy result hash" />
                        {m.deliverTx ? <TxLink hash={m.deliverTx} label="deliver tx" /> : null}
                      </p>
                    ) : null}
                    </details>
                    {node === "refund" ? <p className="small kaki">Not delivered: refunded to the buyer when an earlier milestone failed (same tx as that verdict).</p> : null}
                  </div>
                ) : null}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
