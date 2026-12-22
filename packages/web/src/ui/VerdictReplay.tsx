/**
 * The front page's desk: the last job the referee contract paid and the last one
 * it refused, read from chain and played back in turn. It is a replay and says so.
 */
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { useInView, useReducedMotion } from "motion/react";
import { SAMPLE_QUOTES, type Job, type RefAnswer, type RefTask, type Verdict } from "@pumasi/sdk";
import { P, jobs, load, useChain } from "../data/chain";
import type { Phase } from "../data/hire";
import { short, units } from "../data/format";
import { nameOf, tokenName } from "../data/recorded";
import { Desk } from "./Desk";
import { Icon } from "./primitives";

interface Judged {
  job: Job;
  task: RefTask;
  answer: RefAnswer;
  verdict: Verdict;
}
const lastVerdicts = () =>
  load("landing:verdicts", async () => {
    const mine = (await jobs()).filter((j) => j.milestones[0]?.verifiers[0] === P.referee.id);
    const pick = [mine.find((j) => j.status === "Frozen"), mine.find((j) => j.status === "Completed")].filter((j): j is Job => !!j);
    return Promise.all(
      pick.map(async (job): Promise<Judged> => {
        const [task, answer, verdict] = await Promise.all([P.referee.task(job.id), P.referee.answer(job.id), P.referee.verdict(job.id)]);
        if (!task || !answer || !verdict) throw new Error(`job ${job.id} has no verdict on the referee contract`);
        return { job, task, answer, verdict };
      }),
    );
  });

const PLAY: [Phase, number][] = [
  ["posting", 500],
  ["working", 1300],
  ["answered", 1900],
  ["checking", 950],
  ["done", 5600],
];

export function VerdictReplay() {
  const q = useChain("landing:verdicts", lastVerdicts);
  const reduce = useReducedMotion();
  const box = useRef<HTMLDivElement>(null);
  const seen = useInView(box, { amount: 0.3 });
  const [on, setOn] = useState(true);
  const [at, setAt] = useState({ n: 0, step: 2 });
  const list = q.data ?? [];
  const play = on && seen && !reduce && list.length > 0;
  useEffect(() => {
    if (!play) return;
    const id = setTimeout(() => setAt((a) => (a.step + 1 < PLAY.length ? { ...a, step: a.step + 1 } : { n: a.n + 1, step: 0 })), PLAY[at.step][1]);
    return () => clearTimeout(id);
  }, [play, at]);

  const j = list.length ? list[at.n % list.length] : undefined;
  const phase: Phase = !j ? "draft" : reduce ? "done" : PLAY[at.step][0];
  const show = phase === "answered" || phase === "checking" || phase === "done";
  const id = j?.job.id.toString();
  return (
    <div className="hero-desk" ref={box}>
      <div role="img" aria-label={j ? `Replay of job ${id}: the contract ${j.verdict.pass ? "paid the worker" : "refused the answer and refunded the buyer"}` : "A job on the hire desk"}>
        <Desk
          phase={phase}
          quiet
          task={j?.task ?? SAMPLE_QUOTES}
          answer={show ? j?.answer : undefined}
          verdict={phase === "done" ? j?.verdict : undefined}
          jobId={id}
          pay={j ? `${units(j.job.total, 2)} ${tokenName(j.job.token)}` : "25 XLM"}
          who={j ? (nameOf(j.job.provider) ?? short(j.job.provider, 4, 4)) : ""}
        />
      </div>
      <p className="hero-cap">
        {j ? (
          <>
            {reduce ? null : (
              <button type="button" className="hero-pause" onClick={() => setOn((v) => !v)} aria-label={on ? "Pause the replay" : "Play the replay"}>
                <Icon name={on ? "pause" : "play"} size={18} weight="bold" />
              </button>
            )}
            <span>
              Replay of a real job. <Link to={`/jobs/${id}/receipt`}>Check job {id} yourself</Link>
            </span>
          </>
        ) : q.status === "error" ? (
          <span>Stellar's public RPC did not answer, so there is no replay to show.</span>
        ) : (
          <span>Reading the last verdicts from Stellar…</span>
        )}
      </p>
    </div>
  );
}
