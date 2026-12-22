/** What is written on a job's paper: the answer, where it went wrong, and the mark the stamp leaves. */
import { SAMPLE_INVOICES, VerdictCode, cents, utf8, type QuoteTask, type RefAnswer, type RefTask, type Verdict } from "@pumasi/sdk";

export const money2 = (v: bigint) => {
  const [w, f] = cents(v).split(".");
  return `${BigInt(w).toLocaleString("en-US")}.${f}`;
};
/** Names for the sample invoices; any other list is numbered. */
export const lineName = (t: RefTask, i: number) => (t.kind === "invoices" && SAMPLE_INVOICES[i]?.cents === t.lines[i] ? SAMPLE_INVOICES[i].label : `Invoice ${i + 1}`);

const dec = new TextDecoder();
/** Where a wrong quote parts from the text: what came before, the wrong character, the rest, and what the text says there. */
export function wrongAt(t: QuoteTask, q: { at: number; text: string }, at: bigint) {
  const same = Math.max(0, Number(at) - q.at);
  const said = dec.decode(utf8(q.text).slice(0, same));
  const rest = [...q.text.slice(said.length)];
  const text = utf8(t.text);
  let from = Number(at);
  let to = Number(at);
  const edge = (b: number | undefined) => b === undefined || b === 32 || b === 10;
  while (from > 0 && !edge(text[from - 1])) from--;
  while (!edge(text[to])) to++;
  return { before: said, bad: rest[0] ?? "", after: rest.slice(1).join(""), textSays: dec.decode(text.slice(from, to)).replace(/[.,;:]$/, "") };
}

export function AnswerView({ task, answer, verdict }: { task: RefTask; answer: RefAnswer; verdict?: Verdict }) {
  if (task.kind === "quotes" && answer.kind === "quotes")
    return (
      <ol className="tk-quotes">
        {answer.quotes.map((q, i) => {
          const bad = verdict && !verdict.pass && verdict.item === i && verdict.code !== VerdictCode.TooFew;
          if (bad && verdict.code === VerdictCode.NotInText) {
            const w = wrongAt(task, q, verdict.at);
            return (
              <li key={i} className="bad">
                <span>
                  {w.before}
                  <b className="tk-bad">{w.bad || "∎"}</b>
                  {w.after}
                </span>
                <em>The text says “{w.textSays || "nothing here"}”.</em>
              </li>
            );
          }
          return (
            <li key={i} className={bad ? "bad" : ""}>
              <span>{q.text}</span>
            </li>
          );
        })}
      </ol>
    );
  if (task.kind === "invoices" && answer.kind === "invoices") {
    const sum = answer.lines.reduce((a, l) => a + (task.lines[l] ?? 0n), 0n);
    return (
      <div className="tk-sum">
        <ul>
          {answer.lines.map((l, i) => (
            <li key={i}>
              <span>{lineName(task, l)}</span>
              <span className="mono">{task.lines[l] === undefined ? "not on the list" : money2(task.lines[l])}</span>
            </li>
          ))}
        </ul>
        <p className={`tk-total ${verdict && !verdict.pass ? "bad" : ""}`}>
          <span>Total</span>
          <span className="mono">{money2(sum)}</span>
        </p>
        <p className="tk-total tk-want">
          <span>Payment</span>
          <span className="mono">{money2(task.payment)}</span>
        </p>
      </div>
    );
  }
  return null;
}

export function taskTitle(t: RefTask): string {
  if (t.kind === "invoices") return `Which invoices make ${money2(t.payment)}?`;
  return `${t.need} exact ${t.need === 1 ? "quote" : "quotes"}${t.word ? ` about “${t.word}”` : ""}`;
}

/** What the stamp leaves behind. */
export const Impression = ({ pass, small }: { pass: boolean; small?: boolean }) => (
  <span className={`imp ${pass ? "imp-pass" : "imp-fail"} ${small ? "imp-sm" : ""}`}>{pass ? "Paid" : "Refused"}</span>
);
