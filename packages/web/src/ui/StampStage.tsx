/**
 * The front page is the stamp machine. A real job is fed in as a sheet, the stamp comes
 * down, and the word it leaves is as wide as the page: ink on white when the contract paid,
 * white on ink when it refused. Both jobs are read from chain; the page says it is a replay.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { AnimatePresence, m as motion, useInView, useReducedMotion } from "motion/react";
import type { RefAnswer, RefTask } from "@pumasi/sdk";
import { useChain } from "../data/chain";
import { lastVerdicts, type Judged } from "../data/judged";
import { nameOf } from "../data/recorded";
import { units } from "../data/format";
import { money2 } from "./Paper";
import { BtnIco, Icon } from "./primitives";

const FACE = '"Wanted Sans Variable", "Wanted Sans", system-ui, sans-serif';
const TRACK = -0.045;
interface Box {
  w: number;
  cap: number;
  left: number;
}
/** The ink box of a word at 200px, so it can be set edge to edge with no side bearing. */
function useInk(word: string): Box | null {
  const [box, setBox] = useState<Box | null>(null);
  useEffect(() => {
    let live = true;
    const font = `800 200px ${FACE}`;
    void document.fonts.load(font, word).finally(() => {
      const c = document.createElement("canvas").getContext("2d");
      if (!live || !c) return;
      c.font = font;
      const m = c.measureText(word);
      setBox({ w: m.actualBoundingBoxRight + m.actualBoundingBoxLeft + TRACK * 200 * (word.length - 1), cap: m.actualBoundingBoxAscent, left: m.actualBoundingBoxLeft });
    });
    return () => void (live = false);
  }, [word]);
  return box;
}

function GiantWord({ word, onSize }: { word: string; onSize: (h: number) => void }) {
  const box = useInk(word);
  const ref = useRef<SVGSVGElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => onSize(el.getBoundingClientRect().height));
    ro.observe(el);
    return () => ro.disconnect();
  }, [box, onSize]);
  if (!box) return null;
  return (
    <svg ref={ref} className="ss-word" viewBox={`0 0 ${box.w} ${box.cap + 4}`} preserveAspectRatio="xMidYMax meet">
      <text x={box.left} y={box.cap + 1} fontFamily={FACE} fontWeight={800} fontSize={200} letterSpacing={TRACK * 200} fill="currentColor">
        {word}
      </text>
    </svg>
  );
}

/** Both sides of the check. For a payment match: what the worker's invoices add up to, and what was paid. */
function sides(task: RefTask, answer: RefAnswer): { parts: string[]; got: string; want: string } | null {
  if (task.kind !== "invoices" || answer.kind !== "invoices") return null;
  const parts = answer.lines.map((l) => task.lines[l] ?? 0n);
  return { parts: parts.map(money2), got: money2(parts.reduce((a, b) => a + b, 0n)), want: money2(task.payment) };
}

type Step = "feed" | "read" | "hit" | "show";
const HOLD: Record<Exclude<Step, "show">, number> = { feed: 620, read: 620, hit: 520 };
const SHOW = 4600;
const SPRING = { type: "spring", stiffness: 210, damping: 24, mass: 0.9 } as const;

export function StampStage() {
  const q = useChain("judged:last", lastVerdicts);
  const reduce = useReducedMotion();
  const stage = useRef<HTMLElement>(null);
  const seen = useInView(stage, { amount: 0.4 });
  const list = q.data ?? [];
  const [n, setN] = useState(0);
  const [step, setStep] = useState<Step>("feed");
  const [auto, setAuto] = useState(true);
  const [wh, setWh] = useState(0);
  const [room, setRoom] = useState({ h: 880, bar: 116, stamp: 460, top: 78 });
  // with no motion there is nothing to play, so it opens on the last word: paid
  const i = reduce && auto ? list.length - 1 : n % Math.max(1, list.length);
  const cur: Judged | undefined = list[i];
  const at: Step = !cur ? "feed" : reduce ? "show" : step;

  useLayoutEffect(() => {
    const el = stage.current;
    if (!el) return;
    const measure = () => {
      const css = getComputedStyle(el);
      const px = (k: string) => parseFloat(css.getPropertyValue(k));
      setRoom({ h: el.clientHeight - 2 * px("--inset"), bar: px("--bar"), stamp: el.querySelector<HTMLElement>(".ss-stamp")!.offsetHeight, top: px("--top") });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const feed = useCallback((i: number) => {
    setN(i);
    setStep("feed");
  }, []);
  // one job: in, read, hit, show. Refused plays first, then paid, and it rests there; once touched, it waits for you.
  useEffect(() => {
    if (!cur || reduce || !seen) return;
    if (step !== "show") {
      const next: Record<Exclude<Step, "show">, Step> = { feed: "read", read: "hit", hit: "show" };
      const id = setTimeout(() => setStep(next[step]), HOLD[step]);
      return () => clearTimeout(id);
    }
    if (!auto || n >= list.length - 1) return;
    const id = setTimeout(() => feed(n + 1), SHOW);
    return () => clearTimeout(id);
  }, [cur, reduce, seen, step, auto, n, list.length, feed]);

  const stamped = at === "hit" || at === "show";
  const pass = !!cur?.verdict.pass;
  const id = cur?.job.id.toString();
  const s = cur ? sides(cur.task, cur.answer) : null;
  // where the stamp's foot stands, measured up from the bottom of the word: whole in the frame, and always touching the word
  const stand = -Math.min(room.h - room.bar - room.top - room.stamp, wh * 0.86);
  const y = at === "hit" ? Math.min(-wh * 0.3, stand + 130) : at === "show" ? stand : stand - (at === "feed" ? 170 : 60);
  return (
    <section ref={stage} className="ss" data-ink={stamped && !pass ? "dark" : "light"} data-step={at}>
      <motion.div className="ss-in" animate={at === "hit" ? { y: [0, 10, -4, 0] } : { y: 0 }} transition={at === "hit" ? { duration: 0.34, delay: 0.1 } : { duration: 0 }}>
        <div className="ss-sheets" aria-hidden="true">
          <AnimatePresence initial={false}>
            <motion.div key={n} className="ss-sheet" initial={{ y: "-102%" }} animate={{ y: 0 }} exit={{ y: "102%" }} transition={reduce ? { duration: 0 } : { duration: 0.62, ease: [0.65, 0, 0.2, 1] }}>
              {stamped && !pass ? (
                <motion.span className="ss-ink" initial={reduce ? false : { clipPath: "circle(0% at 50% 66%)" }} animate={{ clipPath: "circle(120% at 50% 66%)" }} transition={{ duration: 0.55, delay: 0.09, ease: [0.3, 0, 0.1, 1] }} />
              ) : null}
            </motion.div>
          </AnimatePresence>
        </div>

        <div className="ss-print">
          <AnimatePresence mode="wait" initial={false}>
            {cur ? (
              <motion.div key={id} className="ss-sum" initial={reduce ? false : { opacity: 0, y: -26 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 40 }} transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}>
                <dl className="ss-got">
                  <dt>{s ? "Answer" : "Job"}</dt>
                  {s ? s.parts.map((p, i) => <dd key={i} className="ss-part">{p}</dd>) : null}
                  <dd className="ss-total">{s ? s.got : id}</dd>
                </dl>
                <dl className="ss-want">
                  <dt>Payment</dt>
                  <dd className="ss-total">{s ? s.want : units(cur.job.total, 2)}</dd>
                </dl>
              </motion.div>
            ) : null}
          </AnimatePresence>
          <div className="ss-wordbox">
            {/* measured before it shows, so the stamp knows where to land */}
            {cur ? (
              <motion.div key={`${id}-${stamped}`} className={stamped ? "" : "ss-hid"} initial={reduce || !stamped ? false : { opacity: 0, scale: 1.035 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.12, delay: stamped ? 0.1 : 0 }}>
                <GiantWord word={pass ? "PAID" : "REFUSED"} onSize={setWh} />
              </motion.div>
            ) : null}
          </div>
          <h1 className="ss-line">Hire an agent. Pay only when the answer is right.</h1>
          <div className="ss-tray">
            {cur ? (
              <>
                {list.map((j, k) => (
                  <button key={j.job.id.toString()} type="button" className="ss-slip" aria-pressed={k === i} aria-label={`Stamp job ${j.job.id} again`} onClick={() => (setAuto(false), feed(k))}>
                    <i />
                    <i />
                    <i />
                  </button>
                ))}
                <Link to={`/jobs/${id}/receipt`} className="ss-replay">
                  Replay, job {id} <Icon name="arrow" size={18} />
                </Link>
              </>
            ) : q.status === "error" ? (
              <button type="button" className="ss-replay" onClick={q.retry}>
                Testnet is not answering. Try again
              </button>
            ) : null}
          </div>
        </div>

        <motion.div className="ss-stamp" aria-hidden="true" initial={false} animate={{ y, scaleY: at === "hit" ? [1, 1, 0.965, 1] : 1, rotate: at === "read" ? -2.5 : 0 }} transition={reduce ? { duration: 0 } : at === "hit" ? { y: { duration: 0.11, ease: [0.8, 0, 1, 0.6] }, scaleY: { duration: 0.34, times: [0, 0.3, 0.45, 1] } } : SPRING}>
          <img src="/art/stamp.webp" alt="" width={685} height={900} fetchPriority="high" />
        </motion.div>

        <Link to="/app" className={`btn btn-xl ss-go ${stamped && !pass ? "btn-primary" : "btn-dark"}`}>
          Hire a worker <BtnIco />
        </Link>
      </motion.div>
      {cur && at === "show" ? (
        <p className="sr-only" role="status">
          Replay of job {id}: {nameOf(cur.job.provider) ?? "the worker"} was {pass ? "paid" : "refused"}.
        </p>
      ) : null}
    </section>
  );
}
