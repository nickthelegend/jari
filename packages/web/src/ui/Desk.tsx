/**
 * The desk: one job as a paper ticket, the escrow box on the left, the worker's
 * hand on the right and the stamp above. The stamp comes down when the
 * contract's verdict arrives, never before, and says what the verdict says.
 */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { m as motion, useReducedMotion } from "motion/react";
import { SAMPLE_INVOICES, VerdictCode, candidates, cents, utf8, type QuoteTask, type RefAnswer, type RefTask, type Verdict } from "@pumasi/sdk";
import type { Phase } from "../data/hire";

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

/** The text with the sentences that would count marked. */
function Marked({ t }: { t: QuoteTask }) {
  const hits = candidates(t);
  const text = utf8(t.text);
  const out: ReactNode[] = [];
  let at = 0;
  for (const h of hits) {
    out.push(dec.decode(text.slice(at, h.at)));
    out.push(<mark key={h.at}>{h.text}</mark>);
    at = h.at + utf8(h.text).length;
  }
  out.push(dec.decode(text.slice(at)));
  return <p className="tk-text">{out}</p>;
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
          <span>Adds up to</span>
          <span className="mono">{money2(sum)}</span>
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

type Pt = { x: number; y: number };
/** Every stop of the stamp in pixels of the desk: where it stands, hovers and lands. */
function stampPath(rest: Pt, hit: Pt, small: boolean) {
  const t = (p: Pt, dy: number, r: number, s = 1) => `translate(${p.x.toFixed(1)}px, ${(p.y + dy).toFixed(1)}px) rotate(${r}deg) scale(${s})`;
  const stand = t(rest, 0, 6, small ? 0.72 : 0.92);
  const k = small ? 0.6 : 1;
  const press = t(hit, -64 * k, -3);
  return {
    rest: { transform: stand, transition: { duration: 0.35, ease: [0.77, 0, 0.175, 1] } },
    // lifted off the desk and leaning in, but clear of the answer so it can be read
    ready: { transform: t(rest, -10, -5, small ? 0.8 : 1), transition: { duration: 0.35, ease: [0.23, 1, 0.32, 1] } },
    press: { transform: press, transition: { duration: 0.35, ease: [0.77, 0, 0.175, 1] } },
    // up, down hard, hold, away
    slam: {
      transform: [press, t(hit, -170 * k, -9), t(hit, 0, -6), t(hit, 0, -6), stand],
      transition: { duration: SLAM, times: [0, 0.26, 0.38, 0.62, 1], ease: ["easeOut", [0.7, 0, 0.9, 0.4], "linear", [0.77, 0, 0.175, 1]] },
    },
  };
}
const SLAM = 1.15;
const HIT = SLAM * 0.38;

export interface DeskProps {
  phase: Phase;
  task: RefTask;
  answer?: RefAnswer;
  verdict?: Verdict;
  jobId?: string;
  pay: string;
  who: string;
  onStamp?: () => void;
  /** Replaces the ticket's middle while you write the answer yourself. */
  editor?: ReactNode;
  /** A replay: no scrolling to it, no live announcements. */
  quiet?: boolean;
}

export function Desk({ phase, task, answer, verdict, jobId, pay, who, onStamp, editor, quiet }: DeskProps) {
  const reduce = useReducedMotion();
  const last = useRef<Phase>(phase);
  // only a verdict that arrives while you watch gets the slam; a reopened job shows the mark at once
  const [live, setLive] = useState(false);
  const [landed, setLanded] = useState(false);
  if (last.current !== phase) {
    const hit = phase === "done" && last.current === "checking" && !reduce;
    last.current = phase;
    if (hit !== live) setLive(hit);
    if (landed) setLanded(false);
  }
  const stamp = phase === "answered" ? "ready" : phase === "checking" ? "press" : live && !landed ? "slam" : "rest";
  const inBox = !["draft", "wallet", "posting"].includes(phase) && phase !== "done";
  const coin = phase === "done" && verdict ? (verdict.pass ? "worker" : "you") : inBox ? "box" : "off";

  const desk = useRef<HTMLDivElement>(null);
  const mark = useRef<HTMLSpanElement>(null);
  const [path, setPath] = useState(() => stampPath({ x: 600, y: 20 }, { x: 400, y: 300 }, false));
  useLayoutEffect(() => {
    const el = desk.current;
    if (!el) return;
    const measure = () => {
      const W = el.clientWidth;
      const small = W < 640;
      const w = small ? 132 : 214;
      const h = (w * 900) / 685;
      let x = 0;
      let y = 0;
      // offsets, not a client rect: the ticket is tilted and may be moving
      for (let n: HTMLElement | null = mark.current; n && n !== el; n = n.offsetParent as HTMLElement | null) {
        x += n.offsetLeft;
        y += n.offsetTop;
      }
      const m = mark.current!;
      // the desktop ticket is centred with a translate that offsetTop does not include
      const tk = m.offsetParent as HTMLElement;
      if (getComputedStyle(tk).position === "absolute") y -= tk.offsetHeight / 2;
      setPath(stampPath({ x: W - w - (small ? 4 : 22), y: small ? -46 : 18 }, { x: x + m.offsetWidth / 2 - w / 2, y: y + m.offsetHeight / 2 + (small ? 22 : 34) - h }, small));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    ro.observe(mark.current!.offsetParent!);
    return () => ro.disconnect();
  }, []);
  // the order form can be taller than the screen: keep the desk in view while things happen on it
  useEffect(() => {
    const box = desk.current?.getBoundingClientRect();
    if (quiet || phase === "draft" || !box) return;
    // on a phone the buttons float over the bottom of the desk, so there it always goes to the top
    if (matchMedia("(min-width: 1100px)").matches && box.top > 60 && box.bottom <= innerHeight) return;
    const top = box.top + scrollY - 84;
    scrollTo({ top, behavior: reduce ? "auto" : "smooth" });
  }, [phase, reduce, quiet]);
  return (
    <div ref={desk} className={`desk ${live ? "desk-live" : ""}`} data-phase={phase}>
      <div className="desk-bg" aria-hidden="true">
        <span />
        <span />
      </div>
      <div className="desk-coin" data-at={coin} aria-hidden="true">
        <div className="desk-coin-y">
          <img src="/art/coin.webp" alt="" width={320} height={280} />
          <span className="desk-coin-tag">{pay}</span>
        </div>
      </div>

      <motion.article
        className="tk"
        aria-live={quiet ? undefined : "polite"}
        initial={false}
        animate={live ? { transform: ["translateY(0px) rotate(-1.2deg)", "translateY(0px) rotate(-1.2deg)", "translateY(9px) rotate(-1.9deg)", "translateY(0px) rotate(-1.2deg)"] } : { transform: "translateY(0px) rotate(-1.2deg)" }}
        transition={live ? { duration: 1.15, times: [0, 0.37, 0.41, 0.62], ease: "easeOut" } : { duration: 0 }}
      >
        <header className="tk-head">
          <span>{jobId ? `Job ${jobId}` : "New job"}</span>
          <span className="tk-pay">{pay}</span>
        </header>
        <h2 className="tk-title">{taskTitle(task)}</h2>
        <div className={`tk-mid ${answer && phase !== "handing" ? "stamped" : ""}`}>
          {editor && phase === "yours" ? (
            editor
          ) : answer ? (
            <motion.div key="answer" initial={reduce ? false : { opacity: 0, transform: "translateY(8px)" }} animate={{ opacity: 1, transform: "translateY(0px)" }} transition={{ duration: 0.28, ease: [0.23, 1, 0.32, 1] }}>
              <AnswerView task={task} answer={answer} verdict={phase === "done" ? verdict : undefined} />
            </motion.div>
          ) : phase === "working" ? (
            <div className="tk-wait">
              <span />
              <span />
              <span />
              <p>{who} is working on it</p>
            </div>
          ) : task.kind === "quotes" ? (
            <Marked t={task} />
          ) : (
            <div className="tk-sum tk-open">
              <ul>
                {task.lines.map((l, i) => (
                  <li key={i}>
                    <span>{lineName(task, i)}</span>
                    <span className="mono">{money2(l)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
        <footer className="tk-foot">
          <span>Worker</span>
          <strong>{who}</strong>
        </footer>
        <span ref={mark} className="tk-mark" aria-hidden="true" />
        {phase === "done" && verdict ? (
          <motion.div className="tk-imp" initial={live ? { opacity: 0 } : false} animate={{ opacity: 1 }} transition={live ? { delay: HIT, duration: 0.05 } : { duration: 0 }}>
            <Impression pass={verdict.pass} />
          </motion.div>
        ) : null}
      </motion.article>

      <motion.div className="desk-stamp" initial={false} variants={path as any} animate={reduce ? "rest" : stamp} onAnimationComplete={(d) => d === "slam" && setLanded(true)}>
        <button type="button" className="stamp-btn" onClick={onStamp} disabled={phase !== "answered" || !onStamp} aria-label="Press the stamp: run the check" tabIndex={-1}>
          <img src="/art/stamp.webp" alt="" width={685} height={900} />
        </button>
      </motion.div>
    </div>
  );
}
