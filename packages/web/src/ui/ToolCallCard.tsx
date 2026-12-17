/**
 * Tool-call card for Ava's chat: header (tool icon, mono tool name, status dot + word, ms),
 * collapsible args, one result sentence with an amount chip, and the chain txs it caused.
 * Blocked-by-budget refusals get a kaki card with a link to /budget.
 */
import { Link } from "react-router";
import { Icon, TxLink } from "./primitives";

export interface ToolTx {
  label: string;
  hash: string;
  ledger: number;
  latencyMs?: number;
  expect?: string;
}
export interface ToolCall {
  id: string;
  name: string;
  input: unknown;
  result?: { ok: boolean; ms: number; result: any; error: string | null; code?: string };
  txs: ToolTx[];
}

const BLOCK = /cap|revoked|budget|server_cap|rate_limited/i;

export function summarize(name: string, r: any): { text: string; chip?: string } {
  if (!r) return { text: "" };
  switch (name) {
    case "list_providers": {
      const live = (r.providers ?? []).length;
      const setup = (r.setupRequired ?? []).length;
      return { text: `${live} providers live on the registry (${(r.providers ?? []).map((p: any) => `${p.name} ${p.pricePerCall}`).join(", ")}); ${setup} listed as Setup required.` };
    }
    case "quote_provider":
      return { text: `${r.provider}: ${r.milestones?.length ?? 0} milestone(s), verifier fees included. ${r.fits ? "Fits the budget." : "Does not fit the budget."}`, chip: r.total };
    case "open_job":
      return { text: `Job #${r.job} opened with ${r.provider}; the milestone amounts are in escrow.`, chip: r.total };
    case "deliver_and_verify": {
      const v = (r.verdicts ?? []).map((x: any) => `${x.verifier}: ${x.pass ? "PASS" : "FAIL"}`).join(", ");
      return { text: `${r.provider} delivered M${r.milestone} of job #${r.job}; ${v}. Milestone ${String(r.milestoneStatus ?? "").toLowerCase()}, job ${String(r.jobStatus ?? "").toLowerCase()}.`, chip: r.released ? `${r.released} released` : undefined };
    }
    case "post_swap_intent":
      return { text: `Intent #${r.intent}: ${r.amountIn} → XLM against a signed Horizon floor of ${r.signedMin}; solvers get ${r.solverShareOfSurplus} of any surplus.`, chip: r.amountIn };
    case "settle_status":
      return r.receipt
        ? { text: `${r.status} by ${r.winner}: delivered ${r.receipt.delivered} vs reference ${r.receipt.reference}; ${r.receipt.toBudget} to the budget, ${r.receipt.toSolver} to the solver.`, chip: r.receipt.delivered }
        : { text: `Intent #${r.intent}: ${r.status}, ${r.bids} bid(s).` };
    case "budget_status":
      return { text: `Balance ${r.balance}; spent today ${r.spentToday}; ${r.revoked ? "revoked" : "not revoked"}.`, chip: r.balance };
    default: {
      const keys = r && typeof r === "object" ? Object.keys(r).slice(0, 4).join(", ") : String(r);
      return { text: `Returned ${keys}.` };
    }
  }
}

export function ToolCallCard({ call }: { call: ToolCall }) {
  const res = call.result;
  const state = !res ? "running" : res.ok ? "ok" : BLOCK.test(`${res.code} ${res.error}`) ? "blocked" : "failed";
  const sum = res?.ok ? summarize(call.name, res.result) : null;
  const args = JSON.stringify(call.input ?? {}, null, 2);
  return (
    <div className={`tool-card tool-${state}`}>
      <div className="tool-head">
        <span className="tool-icon" aria-hidden="true">
          <Icon name="tool" size={16} />
        </span>
        <code className="tool-name">{call.name}</code>
        <span className={`tool-status ${state}`}>
          <span className="dot" aria-hidden="true" />
          {state === "running" ? "running" : state === "ok" ? "ok" : state === "blocked" ? "blocked" : "failed"}
        </span>
        <span className="tool-ms mono">{res ? `${res.ms.toLocaleString("en-US")} ms` : ""}</span>
      </div>
      {args !== "{}" ? (
        <details className="tool-args">
          <summary>Arguments</summary>
          <pre className="mono">{args}</pre>
        </details>
      ) : null}
      {sum ? (
        <p className="tool-result small">
          {sum.text} {sum.chip ? <span className="chip chip-kaki">{sum.chip}</span> : null}
        </p>
      ) : null}
      {res && !res.ok ? (
        <p className="tool-error small">
          <span className="mono">{res.code ?? "error"}</span>: {res.error}
          {state === "blocked" ? (
            <>
              {" "}
              <Link to="/budget">See the budget caps</Link>
            </>
          ) : null}
        </p>
      ) : null}
      {call.txs.length ? (
        <ul className="tool-txs">
          {call.txs.map((t) => (
            <li key={t.hash}>
              <Icon name="chain" size={14} />
              <span className="small">{t.label}</span>
              <span className="mono muted small">L{t.ledger.toLocaleString("en-US")}{t.latencyMs ? ` · ${(t.latencyMs / 1000).toFixed(1)} s` : ""}</span>
              <TxLink hash={t.hash} />
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
