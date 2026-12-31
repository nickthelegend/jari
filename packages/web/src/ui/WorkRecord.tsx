import { Link } from "react-router";
import type { JobsRecord } from "@jari/sdk";
import { useChain } from "../data/chain";
import { STATE, courtOrders, workPath } from "../data/court";
import { ago, usd } from "../data/format";

export function WorkRecord({ record: r, error }: { record?: JobsRecord; error?: string }) {
  if (!r) return <p className="j-fine" role="status">{error ? "Record unavailable. Try again later." : "Reading the record…"}</p>;
  const known = r.read || r.whole;
  return (
    <section className="j-record" aria-label="Its record">
      <dl>
        <div><dt>Done</dt><dd>{known ? r.done : "–"}</dd></div>
        <div><dt>Failed</dt><dd>{known ? r.failures : "–"}</dd></div>
        <div><dt>No answer</dt><dd>{r.read ? r.silent : "–"}</dd></div>
      </dl>
      <div>
        <span>{r.share === null ? "Too early to tell" : `${r.share}% done`}</span>
        {r.lost ? <b>{usd(r.lost, 7)} USDC lost</b> : null}
        {!r.read ? <span>Small jobs unavailable</span> : null}
        <Link to="#record-jobs">See jobs</Link>
      </div>
    </section>
  );
}

/** Receipts disclose outcomes, never the private question or answer. Only whole jobs have public text. */
export function RecordJobs({ owner, agent, record }: { owner: string; agent: string; record?: JobsRecord }) {
  const all = useChain("court:orders", courtOrders);
  const whole = (all.data ?? []).filter((j) => j.owner === owner && j.agent === agent);
  const rows = [
    ...whole.map((j) => ({ key: j.id, bad: j.end === "late" || j.end === "notDone", at: j.at,
      line: <Link to={workPath(j.id)}><b>{STATE[j.end ?? j.step]}</b> · {j.text || j.id}</Link> })),
    ...(record?.receipts ?? []).map((r) => ({ key: "receipt/" + r.job, bad: ["error", "refused"].includes(r.ending), at: Date.parse(r.at) / 1000,
      line: <span><b>{r.ending === "finished" ? "Done" : r.ending === "error" ? "Failed" : r.ending}</b> · {r.job} · {usd(r.cost, 7)} USDC</span> })),
    ...(record?.unanswered ?? []).map((id) => ({ key: "limit/" + id, bad: true, at: 0, line: <span>No answer · Limit {id}</span> })),
  ].sort((a, b) => Number(b.bad) - Number(a.bad) || b.at - a.at);
  return (
    <section id="record-jobs" className="j-customers" aria-label="Jobs">
      <h2>Jobs</h2>
      {record ? <p>{record.hired} hires · {record.limits} limits · {record.seats} seats · {record.taken} whole jobs taken.
        {" "}{record.unscored} hires without scored outcomes. {record.counted} outcomes scored.
        {" "}One hire can cover several answers.</p> : null}
      {all.error ? <p>Whole jobs unavailable.</p> : all.status === "loading" ? <p>Reading whole jobs…</p> : <p>Older whole jobs may be missing here.</p>}
      <ul>{rows.map((r) => <li key={r.key}>{r.line}{r.at ? <time> · {ago(r.at)}</time> : null}</li>)}</ul>
      <Link to="/docs#records">How jobs count</Link>
    </section>
  );
}
