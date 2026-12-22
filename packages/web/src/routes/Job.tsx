/**
 * /jobs/:id (and /jobs/:id/receipt): the job's paper between the two people it was about. Its money
 * stub tears off and goes to whoever the verdict sent it to; the page takes the verdict's side, white
 * for paid, black for refused. Every check is worked out again in this browser; the rest is one tap away.
 */
import { useEffect, useState, type ReactNode } from "react";
import { m as motion, useReducedMotion } from "motion/react";
import { Link, useParams } from "react-router";
import { verdictText } from "@pumasi/sdk";
import { jobs, useChain } from "../data/chain";
import { jobReceipt, type JobReceipt, type TxStep } from "../data/receipt";
import { MARK_WORD, isRefereed, markOf, peekSheet, sheet, type Sheet } from "../data/wall";
import { jobTitle, railFrom } from "../data/derive";
import { REC_JOBS, content, isTeam, nameOf, tokenName } from "../data/recorded";
import { isoShort, short, units, unixDate } from "../data/format";
import { STRANGER, STRANGER_DARK, bustOf } from "../ui/art";
import { Standing } from "../ui/Standing";
import { AnswerView, taskTitle } from "../ui/Paper";
import { Broken } from "../ui/Broken";
import { Drawer, Facts } from "../ui/Drawer";
import { Drawn, Parts, paperLabel } from "../ui/Sheet";
import { Addr, Avatar, BtnIco, Copy, Icon, TeamRun, TxLink } from "../ui/primitives";

/** Who stands on a side of the paper. A budget is Ava's purse, so she stands for it. */
function person(a: string, role: "Worker" | "Buyer") {
  const name = nameOf(a);
  if (name && /budget/.test(name)) return { name: "Ava's budget", bust: bustOf("Ava") };
  return { name: name ?? role, bust: bustOf(name) };
}

function Side({ a, role, got, unit, i, light }: { a: string; role: "Worker" | "Buyer"; got: bigint; unit: string; i: number; light: boolean }) {
  const p = person(a, role);
  const bust = p.bust ?? (light ? STRANGER_DARK : STRANGER);
  const reduce = useReducedMotion();
  const won = got > 0n;
  return (
    <div className={`jb-side jb-${role.toLowerCase()}`} data-won={won ? "" : undefined}>
      <Standing bust={bust} />
      {won ? (
        <motion.p className="jb-stub" initial={reduce ? false : { x: role === "Worker" ? "-34vw" : "34vw", y: "-16vh", rotate: 0, opacity: 0 }} animate={{ x: 0, y: 0, rotate: role === "Worker" ? 7 : -7, opacity: 1 }} transition={{ type: "spring", stiffness: 90, damping: 15, delay: 0.75 + i * 0.12, opacity: { duration: 0.05, delay: 0.75 + i * 0.12 } }}>
          <b>{units(got, 4)}</b> {unit}
        </motion.p>
      ) : null}
      <span className="jb-name">{p.name}</span>
    </div>
  );
}

function Paper({ s, id }: { s: Sheet; id: string }) {
  const reduce = useReducedMotion();
  const mark = markOf(s.job);
  const torn = s.job.released + s.job.refunded > 0n;
  return (
    <motion.article layoutId={reduce ? undefined : `paper-${id}`} className="jb-paper" data-torn={torn ? "" : undefined} aria-label={paperLabel(s)} transition={{ type: "spring", stiffness: 260, damping: 32 }}>
      <span className="jb-sheet" aria-hidden="true" />
      <header>
        <span>Job {id}</span>
        <time>{unixDate(s.job.createdAt).slice(0, 10)}</time>
      </header>
      {s.task && s.answer ? <Drawn task={s.task} answer={s.answer} verdict={s.verdict} big /> : s.byContract ? <span className="jb-blank" /> : <Parts job={s.job} />}
      <motion.span className="jb-mark" data-mark={mark} initial={reduce ? false : { scale: 1.9, opacity: 0, rotate: -16 }} animate={{ scale: 1, opacity: 1, rotate: mark === "paid" || mark === "refused" ? -8 : 0 }} transition={{ type: "spring", stiffness: 520, damping: 24, delay: 0.42, opacity: { duration: 0.06, delay: 0.42 } }}>
        {MARK_WORD[mark]}
      </motion.span>
      {torn ? null : (
        <p className="jb-held">
          <b>{units(s.job.total, 4)}</b> {tokenName(s.job.token)}
        </p>
      )}
    </motion.article>
  );
}

const party = (r: JobReceipt, a: string) => nameOf(a) ?? (a === r.job.provider ? `Worker ${short(a)}` : a === r.job.buyer ? `Buyer ${short(a)}` : short(a));

/** Counts up as if ticking them off, then rests on what really held. */
function useTicks(held: number | undefined) {
  const reduce = useReducedMotion();
  const [n, setN] = useState(0);
  useEffect(() => {
    if (held === undefined) return setN(0);
    if (reduce) return setN(held);
    if (n >= held) return;
    const t = setTimeout(() => setN((x) => x + 1), 70);
    return () => clearTimeout(t);
  }, [held, n, reduce]);
  return Math.min(n, held ?? 0);
}

function Checks({ r, again }: { r: JobReceipt; again: () => void }) {
  return (
    <>
      <button type="button" className="btn btn-primary" onClick={again}>
        Check again
      </button>
      <ul className="chks">
        {r.checks.map((c) => (
          <li key={c.id}>
            <details data-bad={c.ok ? undefined : ""}>
              <summary>
                <span className="chks-dot">
                  <Icon name={c.ok ? "check" : "x"} size={16} weight="bold" />
                </span>
                <span>{c.claim}</span>
              </summary>
              <Facts rows={[["Worked out here", <span className="mono">{c.here}</span>], ["On chain", <span className="mono">{c.chain}</span>]]} />
            </details>
          </li>
        ))}
      </ul>
      {r.byContract ? null : <p>Agents judged this one, so this page checks their files and the money. The command also runs their tests and schema again.</p>}
      <Command id={r.job.id.toString()} />
    </>
  );
}
const Command = ({ id }: { id: string }) => (
  <div className="term">
    <code>pnpm verify:job {id}</code>
    <Copy text={`pnpm verify:job ${id}`} label="Copy command" />
  </div>
);

const Step = ({ s, r }: { s: TxStep; r: JobReceipt }) => (
  <li>
    <span>
      <strong>{s.what}</strong>
      {s.moves.map((m, i) => (
        <em key={i}>
          {units(BigInt(Math.round(Number(m.amount) * 1e7)), 4)} {m.asset}, {party(r, m.from)} to {party(r, m.to)}
        </em>
      ))}
      {s.at ? <em>{isoShort(s.at)}</em> : null}
    </span>
    <TxLink hash={s.hash} />
  </li>
);

/** What the buyer asked for, word for word, from the file whose hash is on chain. */
function Brief({ hash }: { hash: string }) {
  const txt = content[hash];
  if (!txt) return <p>This brief was written by an earlier run, so only its hash is kept here.</p>;
  let s: any = null;
  try {
    s = JSON.parse(txt);
  } catch {
    /* plain text */
  }
  if (!s) return <pre className="jb-pre">{txt.slice(0, 600)}</pre>;
  return (
    <>
      {s.instructions ? <p>{s.instructions}</p> : null}
      {s.url ? (
        <a href={s.url} target="_blank" rel="noreferrer" className="break">
          {s.url}
        </a>
      ) : null}
      {s.kind ? <span className="chip chip-muted">{s.kind}</span> : null}
    </>
  );
}

/** Jobs that agents judged: the brief, each part with who judged it and why, and the work itself. */
function Work({ s, id }: { s: Sheet; id: string }) {
  const unit = tokenName(s.job.token);
  const rec = REC_JOBS[id];
  return (
    <>
      <h3>{jobTitle(id) ?? "The brief"}</h3>
      <Brief hash={s.job.specHash} />
      {railFrom(s.job).map((m) => {
        const d = rec?.deliveries[m.n];
        const p = d?.resultPreview;
        return (
          <section key={m.n} className="jb-part">
            <header>
              <h3>{m.title.charAt(0).toUpperCase() + m.title.slice(1)}</h3>
              <strong>
                {units(m.amount, 4)} {unit}
              </strong>
            </header>
            <p>
              {m.status}. Judged by {m.verifierLabel}.
            </p>
            {m.verdicts.map((v) => (
              <div key={v.reportHash} className="jb-verdict" data-bad={v.pass ? undefined : ""}>
                <span className={`chip ${v.pass ? "chip-kaki" : "chip-fail"}`}>
                  {v.verifier}: {v.pass ? "pass" : "fail"}
                </span>
                {v.why ? <p>{v.why}</p> : null}
                {v.tx ? <TxLink hash={v.tx} label="Verdict" /> : null}
              </div>
            ))}
            {p ? (
              <div className="jb-work">
                {p.summary ? <p>{p.summary}</p> : null}
                {Array.isArray(p.facts)
                  ? p.facts.slice(0, 4).map((f: any, i: number) => (
                      <p key={i}>
                        {f.fact}
                        <q>{f.quote}</q>
                      </p>
                    ))
                  : null}
                {Array.isArray(p.topics) ? <p>{p.topics.join(", ")}</p> : null}
                {p.firstLines ? <pre className="jb-pre">{String(p.firstLines)}</pre> : null}
              </div>
            ) : null}
            <Facts
              rows={[
                ...(m.checkHash ? ([["Check", <span className="mono">{m.checkHash}</span>]] as [string, ReactNode][]) : []),
                ...(m.resultHash ? ([["Result", <span className="mono">{m.resultHash}</span>]] as [string, ReactNode][]) : []),
                ...m.verdicts.map((v): [string, ReactNode] => [`${v.verifier} report`, <span className="mono">{v.reportHash}</span>]),
                ...(m.deliverTx ? ([["Delivered in", <TxLink hash={m.deliverTx} />]] as [string, ReactNode][]) : []),
              ]}
            />
          </section>
        );
      })}
    </>
  );
}

function OnChain({ s, id }: { s: Sheet; id: string }) {
  const all = useChain("jobs", jobs);
  const j = s.job;
  const unit = tokenName(j.token);
  const others = (all.data ?? []).filter((x) => x.id !== j.id && x.provider === j.provider).slice(0, 4);
  const who = nameOf(j.provider);
  return (
    <>
      <Facts
        rows={[
          ["Job", id],
          ["Status", j.status],
          ["Worker", <><Link to={`/market/${j.provider}`}>{who ?? short(j.provider)}</Link> <Copy text={j.provider} label="Copy address" /> {isTeam(j.provider) ? <TeamRun /> : null}</>],
          ["Buyer", <Addr a={j.buyer} copy />],
          ["Judged by", <>{[...new Set(j.milestones.flatMap((m) => m.verifiers))].map((v) => (nameOf(v) && bustOf(nameOf(v)) ? <Link key={v} to={`/market/${v}`} className="jb-ver"><Avatar name={nameOf(v)!} size={32} />{nameOf(v)}</Link> : <Addr key={v} a={v} />))}</>],
          ["Locked", `${units(j.total, 7)} ${unit}`],
          ["Paid out", `${units(j.released, 7)} ${unit}`],
          ["Sent back", `${units(j.refunded, 7)} ${unit}`],
          ["Checker fees", `${units(j.feesPaid, 7)} ${unit}`],
          ["Posted", unixDate(j.createdAt)],
          ["Deadline", unixDate(j.deadline)],
          ["Brief hash", <span className="mono">{j.specHash}</span>],
          ...(REC_JOBS[id]?.note ? ([["Note", REC_JOBS[id].note]] as [string, ReactNode][]) : []),
        ]}
      />
      <Command id={id} />
      {others.length ? (
        <>
          <h3>Same worker</h3>
          <ul className="lines">
            {others.map((o) => (
              <li key={o.id.toString()}>
                <Link to={`/jobs/${o.id}`}>{jobTitle(o.id.toString()) ?? `Job ${o.id}`}</Link>
                <span>
                  {units(o.total, 2)} {tokenName(o.token)}, {MARK_WORD[markOf(o)].toLowerCase()}
                </span>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </>
  );
}

export function JobPage() {
  const { id = "" } = useParams();
  const early = peekSheet(id);
  const live = useChain(/^\d+$/.test(id) ? `sheet:${id}` : null, () => sheet(id));
  const s = live.data ?? early;
  const q = useChain(s ? `receipt:${id}` : null, () => jobReceipt(id));
  const r = q.data;
  const held = useTicks(r?.checks.filter((c) => c.ok).length);
  if (!/^\d+$/.test(id)) return <Broken error={`"${id}" is not a job number`} say="There is no such job."><Link to="/jobs" className="btn btn-primary btn-xl">All jobs</Link></Broken>;
  if (!s && live.status === "error")
    return (
      <Broken error={live.error} retry={/NotFound/.test(live.error) ? undefined : live.retry}>
        <Link to="/jobs" className={`btn btn-xl ${/NotFound/.test(live.error) ? "btn-primary" : "btn-outline"}`}>
          All jobs
        </Link>
      </Broken>
    );
  if (!s)
    return (
      <div className="jb" data-mark="wait" aria-busy="true">
        <h1 className="sr-only">Job {id}</h1>
        <article className="jb-paper" aria-hidden="true">
          <span className="jb-sheet" />
        </article>
        <p className="sr-only" role="status">Reading the job</p>
      </div>
    );
  const mark = markOf(s.job);
  const unit = tokenName(s.job.token);
  const who = nameOf(s.job.provider);
  const bad = r ? r.checks.length - r.checks.filter((c) => c.ok).length : 0;
  return (
    <div className="jb" data-mark={mark}>
      <h1 className="sr-only">
        Job {id}, {MARK_WORD[mark].toLowerCase()}
      </h1>
      <Link to="/jobs" className="jb-back" aria-label="All jobs">
        <Icon name="arrow" size={24} weight="bold" />
      </Link>
      <Side a={s.job.buyer} role="Buyer" got={s.job.refunded} unit={unit} i={0} light={mark === "paid"} />
      <Side a={s.job.provider} role="Worker" got={s.job.released} unit={unit} i={1} light={mark === "paid"} />
      <Paper s={s} id={id} />
      <div className="jb-bar">
        {q.status === "error" ? (
          <button type="button" className="jb-checks" data-bad="" onClick={q.retry}>
            Testnet is busy. Try again.
          </button>
        ) : r ? (
          <Drawer
            className="jb-checks"
            title={bad ? `${bad} of ${r.checks.length} checks failed` : `${r.checks.length} of ${r.checks.length} checks hold`}
            label={
              <>
                <b role="status">
                  {held}/{r.checks.length}
                </b>{" "}
                checks hold
              </>
            }
          >
            <Checks r={r} again={q.retry} />
          </Drawer>
        ) : (
          <button type="button" className="jb-checks" disabled>
            Checking
          </button>
        )}
        {s.task ? (
          <Drawer label="Answer" title={taskTitle(s.task)}>
            {s.verdict ? <p>{verdictText(s.verdict, s.task)}</p> : null}
            {s.answer ? (
              <div className="jb-answer">
                <AnswerView task={s.task} answer={s.answer} verdict={s.verdict ?? undefined} />
              </div>
            ) : (
              <p>Nothing was handed in.</p>
            )}
            {s.task.kind === "quotes" ? (
              <details className="raw">
                <summary>The text</summary>
                <p>{s.task.text}</p>
              </details>
            ) : null}
          </Drawer>
        ) : isRefereed(s.job) ? null : (
          <Drawer label="Work" title="The work">
            <Work s={s} id={id} />
          </Drawer>
        )}
        {r?.steps.length ? (
          <Drawer label="Payments" title="Payments">
            <ol className="jb-steps">
              {r.steps.map((x) => (
                <Step key={x.hash} s={x} r={r} />
              ))}
            </ol>
          </Drawer>
        ) : null}
        <Drawer label="On chain" title="On chain">
          <OnChain s={s} id={id} />
        </Drawer>
        <Link to={who ? `/app?prompt=${encodeURIComponent(`Quote ${who} for the same kind of job`)}` : "/app"} className="pill jb-again">
          Hire {who ?? "a worker"} <BtnIco />
        </Link>
      </div>
    </div>
  );
}
