/** /jobs (Freelancer jobs list, Active | History tabs) and /jobs/:id (Freelancer project page + Escrow.com milestones). */
import { useMemo, useState } from "react";
import { m as motion } from "motion/react";
import { Link, useParams } from "react-router";
import { job, jobs, purchases, tasks, useChain, type Job } from "../data/chain";
import { jobTitle, kindName, railFrom } from "../data/derive";
import { MilestoneRail } from "../ui/MilestoneRail";
import { Addr, Avatar, BtnIco, Copy, Icon, PageArt, Status, TeamRun, Tilt, TxLink } from "../ui/primitives";
import { EmptyState, ErrorState, LoadingRows } from "../ui/States";
import { units, unixDate } from "../data/format";
import { REC_JOBS, content, nameOf } from "../data/recorded";

const ACTIVE = new Set(["Open"]);

function JobCard({ j }: { j: Job }) {
  const id = j.id.toString();
  const title = jobTitle(id);
  const rec = REC_JOBS[id];
  const passed = j.milestones.filter((m) => m.status === "Released").length;
  const kinds = [...new Set(j.milestones.map((m) => kindName(m.kind)))];
  return (
    <Tilt as="article" className="jcard" max={3}>
      <div className="jcard-main">
        <div className="jcard-top">
          <h2 className="jcard-title">
            <Link to={`/jobs/${id}`} className="stretched">
              {title ? `${title}` : `Job #${id}`}
            </Link>
          </h2>
          <div className="jcard-budget">
            <span className="mono strong">{units(j.total, 4)} USDC</span>
            <span className="small muted">paid per milestone on a pass</span>
          </div>
        </div>
        <div className="row jcard-meta">
          <Status s={j.status} />
          <span className="small muted">
            #{id} · posted {unixDate(j.createdAt)}
          </span>
        </div>
        {rec?.url ? <p className="small muted break jcard-url">{rec.url}</p> : !rec ? <p className="small muted">No recorded run names this job; everything shown is read from chain.</p> : null}
        <div className="row jcard-chips">
          <span className="jcard-provider">
            <Avatar name={nameOf(j.provider) ?? "?"} size={24} /> <span className="small">{nameOf(j.provider) ?? j.provider.slice(0, 6)}</span>
          </span>
          {kinds.map((k) => (
            <span key={k} className="chip chip-cobalt">
              {k === "TestHash" ? "test-hash" : k.toLowerCase()}
            </span>
          ))}
          {j.refunded > 0n ? <span className="chip chip-kaki">{units(j.refunded, 4)} USDC refunded</span> : null}
        </div>
      </div>
      <div className="jcard-side">
        <span className="mono small">
          {passed} / {j.milestones.length} passed
        </span>
        <span className="mrail-progress small-bar" aria-hidden="true">
          <span style={{ width: `${(passed / Math.max(1, j.milestones.length)) * 100}%` }} />
        </span>
        <span className="arrow-btn" aria-hidden="true">
          <Icon name="arrow" />
        </span>
      </div>
    </Tilt>
  );
}

export function Jobs() {
  const q = useChain("jobs", jobs);
  const tq = useChain("tasks", tasks);
  const pq = useChain("purchases", purchases);
  const [tab, setTab] = useState<"active" | "history" | "all">("all");
  const list = useMemo(() => (q.data ?? []).filter((j) => tab === "all" || (tab === "active" ? ACTIVE.has(j.status) : !ACTIVE.has(j.status))), [q.data, tab]);
  const all = q.data ?? [];
  const sum = (f: (j: Job) => bigint) => all.reduce((a, j) => a + f(j), 0n);
  return (
    <div className="page">
      <div className="wrap">
        <div className="page-head">
          <div>
            <h1 className="h1">Jobs</h1>
            <p className="lede">Milestone jobs on the escrow contract, newest first. A provider is paid a milestone only when its verifiers pass it; a fail freezes the job and refunds the rest in the same tx.</p>
          </div>
          <PageArt name="escrow-box" />
        </div>
        <div className="row page-cta">
          <Link to="/app?prompt=Open%20a%20schema-verified%20research%20job%20with%20the%20cheapest%20provider" className="btn btn-primary btn-sm">
            Post a job with Ava <BtnIco />
          </Link>
        </div>
        {q.status === "ok" ? (
          <div className="mini-stats">
            <span>
              <span className="label">Released</span> <span className="mono">{units(sum((j) => j.released), 4)} USDC</span>
            </span>
            <span>
              <span className="label">Refunded</span> <span className="mono kaki">{units(sum((j) => j.refunded), 4)} USDC</span>
            </span>
            <span>
              <span className="label">Verifier fees</span> <span className="mono">{units(sum((j) => j.feesPaid), 4)} USDC</span>
            </span>
            <span>
              <span className="label">Frozen</span> <span className="mono">{all.filter((j) => j.status === "Frozen").length}</span>
            </span>
          </div>
        ) : null}
        <div className="tabs" role="tablist" aria-label="Job status">
          {(
            [
              ["all", "All", all.length],
              ["active", "Active", all.filter((j) => ACTIVE.has(j.status)).length],
              ["history", "History", all.filter((j) => !ACTIVE.has(j.status)).length],
            ] as const
          ).map(([id, label, n]) => (
            <button key={id} type="button" role="tab" aria-selected={tab === id} className="tab" onClick={() => setTab(id)}>
              {tab === id ? <motion.span layoutId="jobs-tab" className="tab-ind" /> : null}
              {label} <span className="count">{q.status === "ok" ? n : "…"}</span>
            </button>
          ))}
        </div>
        <div className="jlist">
          {q.status === "loading" ? <LoadingRows rows={5} height={120} label="Reading escrow jobs…" /> : null}
          {q.status === "error" ? <ErrorState title="Escrow read failed" error={q.error} retry={q.retry} /> : null}
          {q.status === "ok" && list.length === 0 ? (
            <EmptyState art="empty-jobs" title={tab === "active" ? "No open jobs right now" : "No jobs yet"}>
              Ask Ava to open one; every milestone amount goes into escrow in the same tx.
            </EmptyState>
          ) : null}
          {list.map((j) => (
            <JobCard key={j.id.toString()} j={j} />
          ))}
        </div>

        <div className="two-col section-tight">
          <section aria-label="Tasks">
            <h2 className="h2">Tasks (bounties)</h2>
            <p className="small muted">Post, claim behind a reputation gate, submit, reject inside a dispute window, resolve by the named arbiter.</p>
            {tq.status === "loading" ? <LoadingRows rows={2} height={48} /> : null}
            {tq.status === "error" ? <ErrorState error={tq.error} retry={tq.retry} /> : null}
            {tq.status === "ok" && tq.data.length === 0 ? <EmptyState art="empty-jobs" title="No tasks yet" /> : null}
            {tq.status === "ok" && tq.data.length ? (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Task</th>
                      <th className="r">Reward</th>
                      <th>Arbiter</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {tq.data.map((t) => (
                      <tr key={t.id.toString()}>
                        <td className="small">
                          <span className="mono">#{t.id.toString()}</span> · {t.subs.length} submission{t.subs.length === 1 ? "" : "s"}
                          {t.subs.map((s, i) => (
                            <span key={i} className="chip chip-muted">
                              {s.status}
                            </span>
                          ))}
                        </td>
                        <td className="r mono">{units(t.reward, 4)} USDC</td>
                        <td className="small">{nameOf(t.arbiter) ?? t.arbiter.slice(0, 6)}</td>
                        <td>
                          <Status s={t.status} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
          </section>
          <section aria-label="Bought results">
            <h2 className="h2">Buy a result</h2>
            <p className="small muted">The buyer locks payment against a ciphertext hash; the provider is paid only by revealing the key on chain.</p>
            {pq.status === "loading" ? <LoadingRows rows={2} height={48} /> : null}
            {pq.status === "error" ? <ErrorState error={pq.error} retry={pq.retry} /> : null}
            {pq.status === "ok" && pq.data.length === 0 ? <EmptyState art="empty-jobs" title="No purchases yet" /> : null}
            {pq.status === "ok" && pq.data.length ? (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Purchase</th>
                      <th className="r">Amount</th>
                      <th>Key on chain</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pq.data.map((p) => (
                      <tr key={p.id.toString()}>
                        <td className="small">
                          <span className="mono">#{p.id.toString()}</span> · {nameOf(p.provider) ?? p.provider.slice(0, 6)}
                        </td>
                        <td className="r mono">{units(p.amount, 4)} USDC</td>
                        <td className="mono small">{p.key ? `${p.key.slice(0, 10)}…` : "not revealed"}</td>
                        <td>
                          <Status s={p.status} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
          </section>
        </div>
      </div>
    </div>
  );
}

function Spec({ hash }: { hash: string }) {
  const txt = content[hash];
  if (!txt) return <p className="small muted">Spec {hash.slice(0, 12)}… is not in runs/content (written by an earlier run).</p>;
  let s: any = null;
  try {
    s = JSON.parse(txt);
  } catch {
    /* not JSON */
  }
  return s ? (
    <div className="spec">
      {s.instructions ? <p className="spec-ins">{s.instructions}</p> : null}
      {s.url ? (
        <p className="small">
          Source page:{" "}
          <a href={s.url} target="_blank" rel="noreferrer" className="break">
            {s.url}
          </a>
        </p>
      ) : null}
      {s.kind ? <span className="chip chip-muted">{s.kind}</span> : null}
    </div>
  ) : (
    <pre className="code mono">{txt.slice(0, 600)}</pre>
  );
}

export function JobDetail() {
  const { id = "" } = useParams();
  const q = useChain(`job:${id}`, () => job(id));
  const all = useChain("jobs", jobs);
  const rec = REC_JOBS[id];
  if (q.status === "loading")
    return (
      <div className="page wrap">
        <LoadingRows rows={4} height={90} label={`Reading job #${id}…`} />
      </div>
    );
  if (q.status === "error")
    return (
      <div className="page wrap">
        <ErrorState title={`Job #${id} read failed`} error={q.error} retry={q.retry} />
      </div>
    );
  const j = q.data;
  const ms = railFrom(j);
  const failedAt = ms.findIndex((m) => m.status === "Failed");
  const title = jobTitle(id) ?? `Job #${id}`;
  const preview = rec ? Object.values(rec.deliveries).map((d) => ({ n: d.milestone, p: d.resultPreview, hash: d.resultHash })) : [];
  const others = (all.data ?? []).filter((x) => x.id !== j.id && x.provider === j.provider).slice(0, 4);
  return (
    <div className="page">
      <div className="wrap">
        <nav className="crumbs" aria-label="Breadcrumb">
          <Link to="/jobs">Jobs</Link> <span aria-hidden="true">›</span> <span>{kindName(j.milestones[0]?.kind ?? 1)}</span> <span aria-hidden="true">›</span> <span>#{id}</span>
        </nav>
        <div className="jd-grid">
          <article className="card jd-main">
            <header className="jd-head">
              <div>
                <h1 className="h1 jd-title">{title}</h1>
                <div className="row jd-status">
                  <Status s={j.status} />
                  <span className="small muted">
                    Job #{id} · posted {unixDate(j.createdAt)} · deadline {unixDate(j.deadline)}
                  </span>
                </div>
              </div>
              <div className="jd-budget">
                <p className="jd-total mono">{units(j.total, 4)} USDC</p>
                <p className="small muted">held in escrow, paid per milestone on a pass</p>
              </div>
            </header>
            {failedAt >= 0 ? (
              <div className="jd-frozen" role="note">
                <Icon name="x" size={18} />
                <p className="small">
                  <strong>Frozen at M{failedAt + 1}.</strong> The verifier failed it on chain; that milestone{ms.length > failedAt + 1 ? " and every later one were" : " was"} refunded to the buyer in the same tx. Nothing was released on the provider's word.
                </p>
              </div>
            ) : null}
            <section className="jd-sec">
              <h2 className="label">The brief</h2>
              <Spec hash={j.specHash} />
              <p className="small muted ev-line">
                <span className="ev-k">spec</span> <span className="mono">{j.specHash.slice(0, 16)}…</span> <Copy text={j.specHash} label="Copy spec hash" />
              </p>
            </section>
            <section className="jd-sec">
              <MilestoneRail ms={ms} />
            </section>
            {preview.length ? (
              <section className="jd-sec">
                <h2 className="label">Delivered work (recorded preview)</h2>
                {preview.map((d) => (
                  <details key={d.n} className="deliv" open>
                    <summary>
                      M{d.n} result <span className="mono small muted">{d.hash?.slice(0, 12)}…</span>
                    </summary>
                    {d.p?.summary ? <p className="small">{d.p.summary}</p> : null}
                    {Array.isArray(d.p?.facts) ? (
                      <ul className="facts">
                        {d.p.facts.slice(0, 4).map((f: any, i: number) => (
                          <li key={i} className="small">
                            {f.fact}
                            <q className="muted">{f.quote}</q>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                    {Array.isArray(d.p?.topics) ? <p className="small muted">{d.p.topics.join(" · ")}</p> : null}
                    {d.p?.firstLines ? <pre className="code mono">{String(d.p.firstLines)}</pre> : null}
                  </details>
                ))}
              </section>
            ) : null}
            <section className="jd-sec">
              <h2 className="label">About this job</h2>
              <div className="about-grid">
                <div>
                  <p className="label">Released</p>
                  <p className="mono">{units(j.released, 4)} USDC</p>
                </div>
                <div>
                  <p className="label">Refunded</p>
                  <p className="mono kaki">{units(j.refunded, 4)} USDC</p>
                </div>
                <div>
                  <p className="label">Verifier fees</p>
                  <p className="mono">{units(j.feesPaid, 4)} USDC</p>
                </div>
                <div>
                  <p className="label">Milestones</p>
                  <p className="mono">{j.milestones.length}</p>
                </div>
              </div>
            </section>
            <section className="jd-sec">
              <h2 className="label">Re-run the checks yourself</h2>
              <pre className="cmd mono">
                <span aria-hidden="true">$ </span>pnpm verify:job {id}
              </pre>
              <p className="small muted">Re-reads the job from chain, re-hashes the spec, results and reports in runs/content, re-runs test-hash and schema checks and compares every verdict with the attestations on chain. No keys needed.</p>
            </section>
            {rec?.txs.length ? (
              <section className="jd-sec">
                <h2 className="label">Every tx of this job</h2>
                <ul className="tx-list">
                  {rec.txs.map((t) => (
                    <li key={t.hash}>
                      <span className="mono muted small">L{t.ledger.toLocaleString("en-US")}</span>
                      <span className="small">{t.label}</span>
                      <TxLink hash={t.hash} />
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
          </article>
          <aside className="jd-rail">
            <Link to={`/app?prompt=${encodeURIComponent(`Quote ${nameOf(j.provider) ?? "this provider"} for the same kind of job`)}`} className="btn btn-primary jd-cta">
              Hire {nameOf(j.provider) ?? "this provider"} again <BtnIco />
            </Link>
            <div className="rail-card">
              <p className="label">Provider</p>
              <Link to={`/market/${j.provider}`} className="rail-agent">
                <Avatar name={nameOf(j.provider) ?? "?"} size={36} />
                <span>
                  <span className="strong">{nameOf(j.provider) ?? j.provider.slice(0, 6)}</span>
                  <span className="mono small muted">{j.provider.slice(0, 6)}…</span>
                </span>
              </Link>
              <TeamRun />
            </div>
            <div className="rail-card">
              <p className="label">Buyer</p>
              <Addr a={j.buyer} />
              {rec?.note ? <p className="small muted">{rec.note}</p> : null}
            </div>
            <div className="rail-card">
              <p className="label">Verifiers</p>
              <ul className="ver-list">
                {[...new Set(j.milestones.flatMap((m) => m.verifiers))].map((v) => (
                  <li key={v}>
                    <Link to={`/market/${v}`} className="small">
                      {nameOf(v) ?? v.slice(0, 6)}
                    </Link>{" "}
                    <span className="chip chip-pass">paid per check</span>
                  </li>
                ))}
              </ul>
            </div>
            {others.length ? (
              <div className="rail-card">
                <p className="label">Other jobs with {nameOf(j.provider)}</p>
                {others.map((o) => (
                  <Link key={o.id.toString()} to={`/jobs/${o.id}`} className="other-job">
                    <span className="small">{jobTitle(o.id.toString()) ?? `Job #${o.id}`}</span>
                    <span className="mono small muted">
                      #{o.id.toString()} · {units(o.total, 2)} USDC · {o.status}
                    </span>
                  </Link>
                ))}
              </div>
            ) : null}
          </aside>
        </div>
      </div>
    </div>
  );
}
