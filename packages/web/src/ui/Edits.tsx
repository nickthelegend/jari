/** A proofread text: every change is visible in the person's own words, and each one is theirs to keep or drop. */
import { useState } from "react";
import { applyMarks, type Mark } from "@jari/sdk";
import { Icon } from "./primitives";
import { decide, marksOf, type Turn } from "../data/seat";

const WHY = { number: "a number", money: "an amount", name: "a name", long: "a whole phrase" } as const;
const own = (t: Turn, part: number): Record<number, boolean> =>
  Object.fromEntries(Object.entries(t.decided ?? {}).filter(([k]) => k.startsWith(`${part}:`)).map(([k, v]) => [Number(k.split(":")[1]), v]));
export const finalText = (t: Turn) => marksOf(t).map((p, i) => applyMarks(p.marks, own(t, i)) + p.sep).join("");

/** "my" to "My", "station" to "station,": the word itself stays, so striking it out would only be noise. */
const bare = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
const small = (m: { from: string; to: string }) => bare(m.from) === bare(m.to);

function One({ m, used, asked, onSet }: { m: Exclude<Mark, { kind: "same" }>; used: boolean; asked: boolean; onSet: (use: boolean) => void }) {
  // a question the person hasn't answered: nothing is changed yet
  if (m.kind === "ask" && !asked)
    return (
      <span className="j-ask">
        <span className="j-ask-t">
          {m.from.trim() || "—"} <Icon name="arrow" size={14} weight="bold" /> {m.to.trim() || "nothing"}
        </span>
        <button type="button" onClick={() => onSet(false)}>
          Keep mine
        </button>
        <button type="button" onClick={() => onSet(true)} aria-label={`Change ${m.from.trim()} to ${m.to.trim()}, it changes ${WHY[m.why ?? "long"]}`}>
          Change
        </button>{" "}
      </span>
    );
  return (
    <button type="button" className="j-mark" data-used={used ? "" : undefined} aria-pressed={used} onClick={() => onSet(!used)} title={used ? `Yours: ${m.from.trim() || "nothing here"}. Click to keep it` : `Click to change it to: ${m.to.trim() || "nothing"}`}>
      {used ? (
        <>
          {m.from.trim() && !small(m) ? <del>{m.from}</del> : null}
          {m.to ? <ins data-small={small(m) ? "" : undefined}>{m.to}</ins> : null}
        </>
      ) : (
        <span>{m.from || "‸"}</span>
      )}
    </button>
  );
}

/** `still` is for a recording: the changes are shown, nothing can be decided. */
export function Edits({ chat, turn, still = false }: { chat: string; turn: Turn; still?: boolean }) {
  const parts = marksOf(turn);
  const [copied, setCopied] = useState(false);
  const done = turn.state === "done" || turn.state === "failed";
  const all = parts.flatMap((p, i) => p.marks.map((m, j) => ({ m, k: `${i}:${j}` }))).filter((x) => x.m.kind !== "same");
  const questions = all.filter((x) => x.m.kind === "ask" && turn.decided?.[x.k] === undefined).length;
  return (
    <div className="j-edits">
      <div className="j-edits-t" inert={still}>
        {parts.map((p, i) => (
          <span key={i} data-ahead={p.open ? "" : undefined}>
            {p.marks.map((m, j) => {
              if (m.kind === "same") return <span key={j}>{m.text}</span>;
              const said = turn.decided?.[`${i}:${j}`];
              return <One key={j} m={m} asked={said !== undefined} used={said ?? m.kind === "edit"} onSet={(use) => decide(chat, turn.id, `${i}:${j}`, use)} />;
            })}
            {p.sep}
          </span>
        ))}
      </div>
      {still ? null : done && all.length ? (
        <div className="j-edits-row">
          <span>
            {all.length} {all.length === 1 ? "change" : "changes"}
            {questions ? `, ${questions} to decide` : ""}
          </span>
          <button
            type="button"
            className="j-quiet"
            onClick={async () => {
              await navigator.clipboard.writeText(finalText(turn));
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            }}
          >
            <Icon name={copied ? "check" : "copy"} size={18} /> {copied ? "Copied" : "Copy"}
          </button>
        </div>
      ) : done && turn.receipt?.ending === "finished" ? (
        <div className="j-edits-row">
          <span>No mistakes found</span>
        </div>
      ) : null}
    </div>
  );
}
