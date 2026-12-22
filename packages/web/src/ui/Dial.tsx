/**
 * The budget dial: two renders of one object, every tick dark and every tick lit, with the lit one
 * uncovered up to the amount. The bead is a sphere from the same scene, so it looks right wherever
 * it stops. The scale is money: a full turn is the whole day's limit.
 */
import { useEffect, type ReactNode } from "react";
import { m as motion, useMotionValue, useReducedMotion, useSpring } from "motion/react";

const TURN = 270;
export function Dial({ share, marks, label, children }: { share: number; marks: string[]; label: string; children?: ReactNode }) {
  const reduce = useReducedMotion();
  const to = useMotionValue(0);
  const s = useSpring(to, { stiffness: 90, damping: 17 });
  useEffect(() => {
    const v = Math.max(0, Math.min(1, share));
    if (reduce) s.jump(v);
    else to.set(v);
  }, [share, reduce, s, to]);
  return (
    <motion.div className="dial" style={{ "--s": s } as object} role="img" aria-label={label}>
      <img className="dial-floor" src="/art/dial-floor.webp" alt="" width={1500} height={280} />
      <img src="/art/dial-off.webp" alt="" width={1500} height={1500} />
      <img className="dial-lit" src="/art/dial-lit.webp" alt="" width={1500} height={1500} />
      <span className="dial-bead" />
      {marks.map((m, i) => (
        <span key={i} className="dial-n" style={{ "--a": `${225 + (TURN * i) / (marks.length - 1)}deg` } as object} aria-hidden="true">
          <i>{m}</i>
        </span>
      ))}
      {children}
    </motion.div>
  );
}
