/**
 * The hire counter: the three workers behind it, the paper on it, the money in its box and the stamp.
 * Before you hire, the paper lies flat and the workers line up. Once hired, the paper stands up to be
 * read, the worker you chose stays beside it, and the stamp comes down only when the contract's verdict arrives.
 */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { m as motion, useReducedMotion } from "motion/react";
import type { QuoteTask, RefAnswer, RefTask, Verdict } from "@pumasi/sdk";
import { candidates, utf8 } from "@pumasi/sdk";
import type { HireWorker, Phase } from "../data/hire";
import { AnswerView, Impression, money2 } from "./Paper";
import { Bars } from "./Papers";

export const CREW: { id: HireWorker; name: string; note?: string; art: string; w: number; h: number }[] = [
  { id: "quill", name: "Quill", note: "Gets it right", art: "/art/worker-quill.webp", w: 608, h: 819 },
  { id: "smudge", name: "Smudge", note: "Wrong on purpose", art: "/art/worker-smudge.webp", w: 617, h: 776 },
  { id: "you", name: "You", note: "Try to cheat", art: "/art/worker-you.webp", w: 424, h: 661 },
];

const dec = new TextDecoder();
/** The text as it looks from across the counter: every word a bar, the sentences that count in ink, the word itself readable. */
function Seen({ t }: { t: QuoteTask }) {
  const text = utf8(t.text);
  const word = t.word.toLowerCase();
  const parts: { s: string; hit: boolean }[] = [];
  let at = 0;
  for (const h of word ? candidates(t) : []) {
    parts.push({ s: dec.decode(text.slice(at, h.at)), hit: false }, { s: h.text, hit: true });
    at = h.at + utf8(h.text).length;
  }
  parts.push({ s: dec.decode(text.slice(at)), hit: false });
  const lit = (s: string) => {
    const i = s.toLowerCase().indexOf(word);
    return i < 0 ? (
      <Bars text={s} />
    ) : (
      <>
        <Bars text={s.slice(0, i)} />
        <b>{s.slice(i, i + word.length)}</b>
        <Bars text={s.slice(i + word.length)} />
      </>
    );
  };
  return (
    <div className="ct-seen">
      {parts.map((p, i) =>
        p.hit ? (
          <span key={i} className="on">
            {lit(p.s)}
          </span>
        ) : (
          p.s.split("\n").map((l, j) => (l.trim() ? <span key={`${i}-${j}`}><Bars text={l} /></span> : null))
        ),
      )}
    </div>
  );
}

const SLAM = 1.15;
const HIT = SLAM * 0.38;
type Pt = { x: number; y: number };
function stampPath(rest: Pt, hit: Pt, k: number) {
  const t = (p: Pt, dy: number, r: number, s = 1) => `translate(${p.x.toFixed(1)}px, ${(p.y + dy).toFixed(1)}px) rotate(${r}deg) scale(${s})`;
  const stand = t(rest, 0, 0);
  const press = t(hit, -70 * k, -3);
  return {
    rest: { transform: stand, transition: { duration: 0.4, ease: [0.77, 0, 0.175, 1] } },
    press: { transform: press, transition: { duration: 0.4, ease: [0.77, 0, 0.175, 1] } },
    // up, down hard, hold, away
    slam: {
      transform: [press, t(hit, -190 * k, -8), t(hit, 0, -5), t(hit, 0, -5), stand],
      transition: { duration: SLAM, times: [0, 0.26, 0.38, 0.62, 1], ease: ["easeOut", [0.7, 0, 0.9, 0.4], "linear", [0.77, 0, 0.175, 1]] },
    },
  };
}

export interface CounterProps {
  phase: Phase;
  task: RefTask;
  answer?: RefAnswer;
  verdict?: Verdict;
  jobId?: string;
  pay: string;
  worker: HireWorker | "other";
  /** Still reading the job from chain: a blank paper, since nothing on it is known yet. */
  opening?: boolean;
  onWorker: (w: HireWorker) => void;
  onStamp?: () => void;
  /** Written on the paper instead of what it normally shows: your text, or your answer. */
  editor?: ReactNode;
  /** Sits on the paper's top edge while you draft. */
  tools?: ReactNode;
}

export function Counter({ phase, task, answer, verdict, jobId, pay, worker, opening, onWorker, onStamp, editor, tools }: CounterProps) {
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
  const drafting = phase === "draft";
  const flat = drafting && !editor;
  const locked = !opening && !["draft", "wallet", "posting"].includes(phase);
  const coin = phase === "done" && verdict ? (verdict.pass ? "worker" : "you") : locked ? "box" : "off";
  const stamp = phase === "checking" ? "press" : live && !landed ? "slam" : "rest";

  const room = useRef<HTMLDivElement>(null);
  const mark = useRef<HTMLSpanElement>(null);
  const [path, setPath] = useState(() => stampPath({ x: 1000, y: 100 }, { x: 600, y: 200 }, 1));
  useLayoutEffect(() => {
    const el = room.current;
    if (!el) return;
    const measure = () => {
      const st = el.querySelector<HTMLElement>(".ct-stamp")!;
      const w = st.offsetWidth;
      const h = st.offsetHeight;
      const css = getComputedStyle(el);
      let x = 0;
      let y = 0;
      for (let n: HTMLElement | null = mark.current; n && n !== el; n = n.offsetParent as HTMLElement | null) {
        x += n.offsetLeft;
        y += n.offsetTop;
      }
      const m = mark.current!;
      const rest = { x: el.clientWidth * parseFloat(css.getPropertyValue("--stamp-x")) - w / 2, y: parseFloat(css.getPropertyValue("--floor")) - h };
      setPath(stampPath(rest, { x: x + m.offsetWidth / 2 - w / 2, y: y + m.offsetHeight / 2 + 30 - h }, w / 260));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    ro.observe(mark.current!.offsetParent!);
    return () => ro.disconnect();
  }, []);
  // whatever you scrolled to while ordering, the counter is what matters once the job is on
  useEffect(() => {
    if (!drafting && scrollY > 40) scrollTo({ top: 0, behavior: reduce ? "auto" : "smooth" });
  }, [drafting, phase, reduce]);

  const order: Record<string, HireWorker[]> = { quill: ["smudge", "quill", "you"], smudge: ["you", "smudge", "quill"], you: ["quill", "you", "smudge"], other: ["smudge", "quill", "you"] };
  const plate = drafting || worker !== "you" ? CREW.find((w) => w.id === worker)?.note : undefined;
  const at = (id: HireWorker) => ["left", "mid", "right"][order[worker].indexOf(id)];
  return (
    <div ref={room} className={`ct ${live ? "ct-live" : ""}`} data-phase={phase} data-flat={flat || undefined} data-draft={drafting || undefined} data-opening={opening || undefined} data-other={worker === "other" || undefined} data-verdict={phase === "done" ? (verdict?.pass ? "paid" : "refused") : undefined}>
      <div className="ct-top" aria-hidden="true" />
      <div className="ct-crew" role="radiogroup" aria-label="Worker">
        {CREW.map((w) => (
          <button key={w.id} type="button" role="radio" aria-checked={worker === w.id} data-at={worker === "other" && w.id !== "quill" ? "gone" : at(w.id)} disabled={!drafting} className={`ct-who ct-${w.id}`} onClick={() => onWorker(w.id)} style={{ aspectRatio: `${w.w} / ${w.h}`, ["--h" as string]: w.h / 819 }}>
            <img src={w.art} alt="" width={w.w} height={w.h} />
            <span>{w.name}</span>
          </button>
        ))}
      </div>

      {plate ? (
        <p className="ct-plate">
          {worker === "you" ? null : <em>Bot</em>}
          <b>{plate}</b>
        </p>
      ) : null}

      <motion.article
        className="ct-paper"
        aria-live="polite"
        initial={false}
        animate={live ? { y: [0, 0, 12, 0] } : { y: 0 }}
        transition={live ? { duration: SLAM, times: [0, 0.37, 0.41, 0.6], ease: "easeOut" } : { duration: 0 }}
      >
        <div className="ct-sheet">
          <header>
            {jobId ? <span>Job {jobId}</span> : drafting ? tools : <span />}
            {drafting || opening ? null : <strong>{pay}</strong>}
          </header>
          <div className="ct-body">
            {opening ? null : editor ? (
              editor
            ) : answer ? (
              <motion.div key="answer" initial={reduce ? false : { opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3, ease: [0.23, 1, 0.32, 1] }}>
                <AnswerView task={task} answer={answer} verdict={phase === "done" ? verdict : undefined} />
              </motion.div>
            ) : task.kind === "quotes" ? (
              <Seen t={task} />
            ) : (
              <ul className="ct-bills">
                {task.lines.map((l, i) => (
                  <li key={i}>{money2(l)}</li>
                ))}
              </ul>
            )}
            {phase === "working" ? <span className="ct-scan" aria-hidden="true" /> : null}
          </div>
          <span ref={mark} className="ct-mark" aria-hidden="true" />
          {phase === "done" && verdict ? (
            <motion.div className="ct-imp" initial={live ? { opacity: 0 } : false} animate={{ opacity: 1 }} transition={live ? { delay: HIT, duration: 0.05 } : { duration: 0 }}>
              <Impression pass={verdict.pass} />
            </motion.div>
          ) : null}
        </div>
      </motion.article>

      <img className="ct-box" src="/art/escrow-box.webp" alt="" width={640} height={640} />
      <div className="ct-coin" data-at={coin} aria-hidden="true">
        <div>
          <img src="/art/coin.webp" alt="" width={320} height={280} />
        </div>
      </div>
      <motion.div className="ct-stamp" initial={false} variants={path as any} animate={reduce ? "rest" : stamp} onAnimationComplete={(d) => d === "slam" && setLanded(true)}>
        <button type="button" onClick={onStamp} disabled={phase !== "answered" || !onStamp} aria-label="Press the stamp: run the check" tabIndex={-1}>
          <img src="/art/stamp.webp" alt="" width={685} height={900} />
        </button>
      </motion.div>
    </div>
  );
}
