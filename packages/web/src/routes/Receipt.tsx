/** /jobs/:id/receipt: every claim a job makes, worked out again in this page from what the chain returns. */
import { m as motion, useReducedMotion } from "motion/react";
import { Link, useParams } from "react-router";
import { verdictText } from "@pumasi/sdk";
import { useChain } from "../data/chain";
import { jobReceipt, type JobReceipt, type TxStep } from "../data/receipt";
import { jobTitle, kindName } from "../data/derive";
import { nameOf } from "../data/recorded";
import { isoShort, short, units, unixDate } from "../data/format";
import { AnswerView, Impression, taskTitle } from "../ui/Paper";
import { BtnIco, Copy, Icon, TxLink } from "../ui/primitives";
import { ErrorState, LoadingRows } from "../ui/States";

const party = (r: JobReceipt, a: string) => nameOf(a) ?? (a === r.job.provider ? `Worker ${short(a)}` : a === r.job.buyer ? `Buyer ${short(a)}` : short(a));

function Paper({ r }: { r: JobReceipt }) {
  const { job: j, unit } = r;
  const decided = j.milestones.some((m) => m.attestations.length);
  const pass = j.refunded === 0n && j.released > 0n;
  return (
    <article className="rcp">
      <header className="tk-head">
        <span>Job {j.id.toString()}</span>
        <span>{unixDate(j.createdAt)}</span>
      </header>
      <p className="rcp-amt">
        {units(j.total, 4)} <span>{unit}</span>
      </p>
      <h2 className="tk-title">{r.task ? taskTitle(r.task) : (jobTitle(j.id.toString()) ?? `${j.milestones.length} milestones`)}</h2>
      {r.task && r.answer ? <AnswerView task={r.task} answer={r.answer} verdict={r.verdict ?? undefined} /> : null}
      {!r.byContract ? (
        <ul className="rcp-ms">
          {j.milestones.map((m, i) => (
            <li key={i}>
              <span>
                {i + 1}. {kindName(m.kind) === "BuyerReview" ? "Reviewed by the buyer" : kindName(m.kind) === "TestHash" ? "Must pass the tests" : kindName(m.kind) === "Schema" ? "Must match the schema and quotes" : "Judged by a panel"}
              </span>
              <strong>{m.status}</strong>
            </li>
          ))}
        </ul>
      ) : null}
      <dl className="rcp-sum">
        <div>
          <dt>Paid to {party(r, j.provider)}</dt>
          <dd>{units(j.released, 4)}</dd>
        </div>
        <div>
          <dt>Back to {party(r, j.buyer)}</dt>
          <dd>{units(j.refunded, 4)}</dd>
        </div>
        {j.feesPaid > 0n ? (
          <div>
            <dt>Verifier fees</dt>
            <dd>{units(j.feesPaid, 4)}</dd>
          </div>
        ) : null}
      </dl>
      {decided ? (
        <div className="rcp-imp">
          <Impression pass={pass} />
        </div>
      ) : (
        <p className="rcp-open">No verdict yet</p>
      )}
    </article>
  );
}

function Step({ s, r }: { s: TxStep; r: JobReceipt }) {
  return (
    <li>
      <div>
        <strong>{s.what}</strong>
        <span className="muted">
          {s.moves.map((m, i) => (
            <span key={i}>
              {units(BigInt(Math.round(Number(m.amount) * 1e7)), 4)} {m.asset}, {nameOf(m.from) ?? party(r, m.from)} to {nameOf(m.to) ?? party(r, m.to)}
            </span>
          ))}
          {s.at ? <span>{isoShort(s.at)}</span> : null}
        </span>
      </div>
      <TxLink hash={s.hash} />
    </li>
  );
}

export function ReceiptPage() {
  const { id = "" } = useParams();
  const reduce = useReducedMotion();
  const q = useChain(`receipt:${id}`, () => jobReceipt(id));
  const r = q.data;
  const held = r?.checks.filter((c) => c.ok).length ?? 0;
  return (
    <div className="page">
      <div className="wrap">
        <nav className="crumbs" aria-label="Breadcrumb">
          <Link to="/jobs">Jobs</Link> <span aria-hidden="true">/</span> <span>Job {id} receipt</span>
        </nav>
        {q.status === "loading" ? <LoadingRows rows={5} height={84} label="Reading the job and checking it again…" /> : null}
        {q.status === "error" ? <ErrorState title={`Job ${id} could not be read`} error={q.error} retry={q.retry} /> : null}
        {r ? (
          <div className="rcp-grid">
            <Paper r={r} />
            <div className="rcp-side">
              <h1 className="rcp-count" role="status">
                <strong>
                  {held} of {r.checks.length}
                </strong>{" "}
                checks hold
              </h1>
              <p className="lede">
                {r.verdict && r.task ? `${verdictText(r.verdict, r.task)} ` : ""}Your browser just worked these out again from public Stellar data. Open one to see both sides.
              </p>
              <div className="row rcp-act">
                <button type="button" className="btn btn-primary" onClick={q.retry}>
                  Check again
                </button>
                <Link to="/app" className="btn btn-outline">
                  Hire a worker <BtnIco />
                </Link>
              </div>
              <ul className="chk">
                {r.checks.map((c, i) => (
                  <motion.li key={c.id} initial={reduce ? false : { opacity: 0, transform: "translateY(8px)" }} animate={{ opacity: 1, transform: "translateY(0px)" }} transition={{ duration: 0.22, ease: [0.23, 1, 0.32, 1], delay: Math.min(i, 9) * 0.05 }}>
                    <details className={c.ok ? "" : "chk-bad"}>
                      <summary>
                        <span className="chk-dot">
                          <Icon name={c.ok ? "check" : "x"} size={15} weight="bold" />
                        </span>
                        <span>{c.claim}</span>
                      </summary>
                      <dl>
                        <dt>Worked out here</dt>
                        <dd className="break">{c.here}</dd>
                        <dt>On chain</dt>
                        <dd className="break">{c.chain}</dd>
                      </dl>
                    </details>
                  </motion.li>
                ))}
              </ul>
              {r.steps.length ? (
                <section>
                  <h2 className="h2">The transactions</h2>
                  <ol className="rcp-tx">
                    {r.steps.map((s) => (
                      <Step key={s.hash} s={s} r={r} />
                    ))}
                  </ol>
                </section>
              ) : null}
              <p className="rcp-cmd">
                <span>Or from a terminal, with no key:</span>
                <code>pnpm verify:job {id}</code>
                <Copy text={`pnpm verify:job ${id}`} label="Copy command" />
              </p>
              {!r.byContract ? (
                <p className="hint">
                  Agents judged this job off chain, so the page checks their files and the money. The command also runs their tests and schema again. <Link to={`/jobs/${id}`}>See the brief and the work</Link>
                </p>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
