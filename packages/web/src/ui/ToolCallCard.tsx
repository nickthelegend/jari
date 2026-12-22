/**
 * One thing Ava did, as one line: what it was, what it cost and how long it took. Open the line for
 * what came back, the transactions it caused and exactly what she sent. A refusal opens by itself.
 */
import { Link } from "react-router";
import { Icon } from "./primitives";
import { TxLines } from "./TxLines";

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

/** What she is doing while a call runs, and what she did once it is back. */
const SAYS: Record<string, [string, string]> = {
  list_providers: ["Looking for workers", "Looked up who is for hire"],
  quote_provider: ["Asking for a price", "Asked for a price"],
  open_job: ["Opening a job", "Opened a job"],
  deliver_and_verify: ["Having the work checked", "Had the work checked"],
  post_swap_intent: ["Posting a swap", "Posted a swap"],
  settle_status: ["Waiting for the swap", "Swap finished"],
  budget_status: ["Reading her budget", "Read her budget"],
  job_status: ["Reading the job", "Read the job"],
  list_bids: ["Looking at the bids", "Looked at the bids"],
  list_plans: ["Looking at the plans", "Looked at the plans"],
  subscribe: ["Subscribing", "Subscribed to a plan"],
  open_channel: ["Opening a payment channel", "Opened a payment channel"],
  call_via_channel: ["Paying through the channel", "Paid through the channel"],
  call_provider: ["Paying for one call", "Paid for one call"],
  revoke_budget: ["Stopping her budget", "Stopped her budget"],
};
const words = (n: string, done: boolean) => SAYS[n]?.[done ? 1 : 0] ?? (n[0].toUpperCase() + n.slice(1)).replace(/_/g, " ");
const BLOCK = /cap|revoked|budget|server_cap|rate_limited/i;

export function summarize(name: string, r: any): { text: string; chip?: string } {
  if (!r) return { text: "" };
  switch (name) {
    case "list_providers": {
      const setup = (r.setupRequired ?? []).length;
      const live = (r.providers ?? []).map((p: any) => `${p.name} at ${p.pricePerCall}`).join(", ");
      return { text: `${live}.${setup ? ` ${setup} more need a key.` : ""}`, chip: `${(r.providers ?? []).length} workers` };
    }
    case "quote_provider":
      return { text: `${r.provider}, ${r.milestones?.length ?? 0} ${r.milestones?.length === 1 ? "part" : "parts"}, checking included. ${r.fits ? "It fits the budget." : "It does not fit the budget."}${r.networkCost ? ` Network ${r.networkCost}.` : ""}`, chip: r.total };
    case "open_job":
      return { text: `Job ${r.job} with ${r.provider}. The money is locked until the work is checked.`, chip: r.total };
    case "deliver_and_verify": {
      const v = (r.verdicts ?? []).map((x: any) => `${x.verifier} says ${x.pass ? "right" : "wrong"}`).join(", ");
      return { text: `${r.provider} delivered part ${r.milestone} of job ${r.job}. ${v}. The job is ${String(r.jobStatus ?? "").toLowerCase()}.`, chip: r.released ? `${r.released} paid` : undefined };
    }
    case "post_swap_intent":
      return { text: `Swap ${r.intent}: at least ${r.signedMin}. The solver keeps ${r.solverShareOfSurplus} of anything above that.`, chip: r.amountIn };
    case "settle_status":
      return r.receipt
        ? { text: `${r.winner} delivered ${r.receipt.delivered} where the market price was ${r.receipt.reference}. ${r.receipt.toBudget} to the budget, ${r.receipt.toSolver} to the solver.`, chip: r.receipt.delivered }
        : { text: `Swap ${r.intent} is ${String(r.status).toLowerCase()}, with ${r.bids} ${r.bids === 1 ? "bid" : "bids"}.` };
    case "budget_status":
      return { text: `${r.spentToday} spent today. ${r.revoked ? "Stopped by the owner." : "Not stopped."}`, chip: r.balance };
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
  return (
    <details className="act" data-state={state} open={state === "blocked" || state === "failed" || undefined}>
      <summary>
        <span className="act-dot" aria-hidden="true">
          {state === "ok" ? <Icon name="check" size={16} weight="bold" /> : state === "running" ? null : <Icon name="x" size={16} weight="bold" />}
        </span>
        <span className="act-say">{state === "blocked" ? "Her budget said no" : state === "failed" ? `${words(call.name, false)} failed` : words(call.name, state === "ok")}</span>
        {sum?.chip ? <b>{sum.chip}</b> : null}
        <span className="act-ms">{res ? `${(res.ms / 1000).toFixed(1)} s` : ""}</span>
      </summary>
      <div className="act-in">
        {sum ? <p>{sum.text}</p> : null}
        {res && !res.ok ? (
          <p>
            {res.error} <code className="kbd">{res.code ?? "error"}</code> {state === "blocked" ? <Link to="/budget">See her limits</Link> : null}
          </p>
        ) : null}
        {call.txs.length ? <TxLines rows={call.txs.map((t) => ({ hash: t.hash, label: t.label, refused: t.expect && t.expect !== "success" ? "Refused" : undefined }))} /> : null}
        <pre className="mono" tabIndex={0}>
          {call.name} {JSON.stringify(call.input ?? {}, null, 2)}
        </pre>
      </div>
    </details>
  );
}
