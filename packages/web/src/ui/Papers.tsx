/** A decided job as a sheet of paper: what was handed in, drawn, and the mark it got. */
import { Link } from "react-router";
import { VerdictCode, type RefAnswer, type RefTask, type Verdict } from "@pumasi/sdk";
import type { Judged } from "../data/judged";
import { units } from "../data/format";
import { tokenName } from "../data/recorded";
import { Impression, money2 } from "./Paper";

/** Words as bars, the length of the word they stand for. */
export const Bars = ({ text }: { text: string }) => (
  <>
    {text
      .split(/\s+/)
      .filter(Boolean)
      .map((w, i) => (
        <i key={i} style={{ width: `${Math.max(0.55, w.length * 0.5).toFixed(2)}em` }} />
      ))}
  </>
);

function Drawn({ task, answer, verdict }: { task: RefTask; answer: RefAnswer; verdict: Verdict }) {
  if (task.kind === "invoices" && answer.kind === "invoices") {
    const parts = answer.lines.map((l) => task.lines[l] ?? 0n);
    return (
      <span className="pp-sum">
        {parts.map((p, i) => (
          <span key={i}>{money2(p)}</span>
        ))}
        <b>{money2(parts.reduce((a, b) => a + b, 0n))}</b>
      </span>
    );
  }
  if (answer.kind !== "quotes") return null;
  return (
    <span className="pp-bars">
      {answer.quotes.map((q, i) => (
        <span key={i} data-bad={!verdict.pass && verdict.item === i && verdict.code !== VerdictCode.TooFew ? "" : undefined}>
          <Bars text={q.text} />
        </span>
      ))}
    </span>
  );
}

export function StampedPaper({ j, i = 0 }: { j: Judged; i?: number }) {
  const id = j.job.id.toString();
  return (
    <Link to={`/jobs/${id}/receipt`} className="pp" style={{ rotate: `${[-2.2, 1.4, -0.8, 2.4][i % 4]}deg` }} aria-label={`Job ${id}, ${units(j.job.total, 2)} ${tokenName(j.job.token)}, ${j.verdict.pass ? "paid" : "refused"}. See the receipt`}>
      <span className="pp-amt" aria-hidden="true">
        {units(j.job.total, 2)} <i>{tokenName(j.job.token)}</i>
      </span>
      <span aria-hidden="true">
        <Drawn task={j.task} answer={j.answer} verdict={j.verdict} />
      </span>
      <Impression pass={j.verdict.pass} />
    </Link>
  );
}
