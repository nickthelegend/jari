/** Landing: the stamp machine, the papers it stamped, the two workers, Ava, and (in the footer) the rest of the product. */
import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router";
import { m as motion, useReducedMotion } from "motion/react";
import { StampStage } from "../ui/StampStage";
import { StampedPaper } from "../ui/Papers";
import { Icon } from "../ui/primitives";
import { useChain } from "../data/chain";
import { recentVerdicts, verdictCount } from "../data/judged";

function Stamped() {
  const n = useChain("judged:count", verdictCount);
  const q = useChain("judged:recent", recentVerdicts);
  if (!n.data || !q.data?.length) return null;
  return (
    <section className="lp-papers" aria-label="Decided by the contract">
      <dl className="lp-count wrap">
        <div>
          <dt>Paid</dt>
          <dd>{n.data.paid}</dd>
        </div>
        <div className="is-no">
          <dt>Refused</dt>
          <dd>{n.data.refused}</dd>
        </div>
      </dl>
      <ul className="lp-strip" tabIndex={0} aria-label="Latest stamped jobs">
        {q.data.map((j, i) => (
          <li key={j.job.id.toString()}>
            <StampedPaper j={j} i={i} />
          </li>
        ))}
      </ul>
    </section>
  );
}

const PAIR = [
  { id: "quill", name: "Quill", note: "Gets it right" },
  { id: "smudge", name: "Smudge", note: "Wrong on purpose" },
] as const;
function Pair() {
  const reduce = useReducedMotion();
  return (
    <section className="lp-pair" aria-label="Pick a worker">
      {PAIR.map((w, i) => (
        <Link key={w.id} to={`/app?worker=${w.id}`} className={`lp-who lp-${w.id}`}>
          <motion.img src={`/art/worker-${w.id}.webp`} alt="" width={608} height={819} loading="lazy" initial={reduce ? false : { y: 90 }} whileInView={{ y: 0 }} viewport={{ once: true, amount: 0.3 }} transition={{ type: "spring", stiffness: 120, damping: 20, delay: i * 0.08 }} />
          <span className="lp-name">{w.name}</span>
          <span className="lp-note">
            <span className="lp-tag">Bot</span> {w.note}
          </span>
          <span className="lp-arrow" aria-hidden="true">
            <Icon name="arrow" size={26} />
          </span>
        </Link>
      ))}
    </section>
  );
}

function AskAva() {
  const go = useNavigate();
  const [text, setText] = useState("Swap 0.5 USDC to XLM");
  const send = (e: FormEvent) => {
    e.preventDefault();
    void go(`/app?tab=ava${text.trim() ? `&prompt=${encodeURIComponent(text.trim())}` : ""}`);
  };
  return (
    <section className="lp-ava wrap">
      <label htmlFor="ask">
        <span>Ask</span>
        <img src="/art/av-ava-lg.webp" alt="" width={421} height={742} loading="lazy" />
        <span>Ava</span>
      </label>
      <form onSubmit={send}>
        <input id="ask" value={text} onChange={(e) => setText(e.target.value)} autoComplete="off" />
        <button type="submit" aria-label="Send">
          <Icon name="arrow" size={28} weight="bold" />
        </button>
      </form>
    </section>
  );
}

export function Landing() {
  return (
    <div className="lp">
      <StampStage />
      <Stamped />
      <Pair />
      <AskAva />
    </div>
  );
}
