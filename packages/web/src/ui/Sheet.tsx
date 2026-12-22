/** A job's paper: what was handed in, drawn small enough to read as a picture, and the word stamped on it. */
import { VerdictCode, type RefAnswer, type RefTask, type Verdict } from "@pumasi/sdk";
import type { Job } from "../data/chain";
import { MARK_WORD, markOf, type Sheet } from "../data/wall";
import { nameOf, tokenName } from "../data/recorded";
import { units } from "../data/format";
import { Bars } from "./Papers";
import { money2, wrongAt } from "./Paper";
import { Avatar, Icon } from "./primitives";

/** The lines the money hung on, for a job agents judged: who looked, how much, and whether it passed. */
export function Parts({ job }: { job: Job }) {
  return (
    <span className="sh-parts">
      {job.milestones.map((m, i) => (
        <span key={i} data-no={m.status === "Failed" || m.status === "Refunded" ? "" : undefined}>
          {m.verifiers.slice(0, 3).map((v) => (
            <Avatar key={v} name={nameOf(v) ?? ""} size={44} />
          ))}
          <b>{units(m.amount, 2)}</b>
          {m.status === "Released" ? <Icon name="check" size={22} weight="bold" /> : m.status === "Failed" || m.status === "Refunded" ? <Icon name="x" size={22} weight="bold" /> : null}
        </span>
      ))}
    </span>
  );
}

/** An answer as a picture: the sum it makes, or its quotes as bars with the one wrong word spelled out. */
export function Drawn({ task, answer, verdict, big = false }: { task: RefTask; answer: RefAnswer; verdict: Verdict | null; big?: boolean }) {
  if (task.kind === "invoices" && answer.kind === "invoices") {
    const parts = answer.lines.map((l) => task.lines[l] ?? 0n);
    const sum = parts.reduce((a, b) => a + b, 0n);
    return (
      <span className="sh-sum">
        {parts.map((p, i) => (
          <span key={i}>{money2(p)}</span>
        ))}
        <b>{money2(sum)}</b>
        {big ? (
          <span className="sh-want">
            <i>{sum === task.payment ? "=" : "≠"}</i> {money2(task.payment)}
          </span>
        ) : null}
      </span>
    );
  }
  if (task.kind !== "quotes" || answer.kind !== "quotes") return null;
  const bad = verdict && !verdict.pass && verdict.code !== VerdictCode.TooFew ? verdict.item : -1;
  const q = answer.quotes[bad];
  const w = big && q && verdict!.code === VerdictCode.NotInText ? wrongAt(task, q, verdict!.at) : null;
  const wrote = w ? `${w.before.split(/\s/).pop()}${`${w.bad}${w.after}`.split(/\s/)[0]}`.replace(/[.,;:]$/, "") : "";
  return (
    <span className="sh-bars">
      {answer.quotes.map((x, i) => (
        <span key={i} data-bad={bad === i ? "" : undefined}>
          <Bars text={x.text} />
        </span>
      ))}
      {w ? (
        <span className="sh-word">
          <s>{wrote || "nothing"}</s> <b>{w.textSays || "nothing"}</b>
        </span>
      ) : null}
    </span>
  );
}

export const paperLabel = (s: Sheet) => `Job ${s.job.id}, ${units(s.job.total, 2)} ${tokenName(s.job.token)}, ${MARK_WORD[markOf(s.job)].toLowerCase()}`;
