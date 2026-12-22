/** A word in the order you can change: tap it, pick another. A list under the word on a desktop, a sheet from the bottom on a phone. */
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { AnimatePresence, m as motion, useReducedMotion } from "motion/react";
import { Icon } from "./primitives";

export interface Choice<T> {
  value: T;
  label: string;
  note?: string;
  art?: string;
}
export function Pick<T extends string | number>({ label, value, choices, onPick, children }: { label: string; value: T; choices: Choice<T>[]; onPick: (v: T) => void; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const reduce = useReducedMotion();
  const box = useRef<HTMLSpanElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const id = useId();
  useEffect(() => {
    if (!open) return;
    box.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus();
    const away = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);
  const close = () => {
    setOpen(false);
    btn.current?.focus();
  };
  const keys = (e: KeyboardEvent) => {
    if (e.key === "Escape") return e.preventDefault(), close();
    if (e.key === "Tab") return setOpen(false);
    const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const all = [...box.current!.querySelectorAll<HTMLElement>('[role="option"]')];
    all[(all.indexOf(document.activeElement as HTMLElement) + step + all.length) % all.length]?.focus();
  };
  return (
    <span className="pk" ref={box}>
      <button ref={btn} type="button" className="pk-word" aria-haspopup="listbox" aria-expanded={open} aria-controls={open ? id : undefined} aria-label={`${label}: ${choices.find((c) => c.value === value)?.label ?? value}`} onClick={() => setOpen((o) => !o)}>
        {children}
        <Icon name="chevron" size={20} />
      </button>
      <AnimatePresence>
        {open ? (
          <motion.span key="shade" className="pk-shade" aria-hidden="true" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: reduce ? 0 : 0.18 }} onClick={() => setOpen(false)} />
        ) : null}
        {open ? (
          <motion.span key="list" id={id} role="listbox" aria-label={label} className="pk-list" onKeyDown={keys} initial={reduce ? false : { opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} exit={reduce ? { opacity: 0, transition: { duration: 0 } } : { opacity: 0, y: 10, transition: { duration: 0.12 } }} transition={{ type: "spring", stiffness: 520, damping: 38 }}>
            {choices.map((c) => (
              <button key={c.value} type="button" role="option" aria-selected={c.value === value} className="pk-opt" onClick={() => (onPick(c.value), close())}>
                {c.art ? <img src={c.art} alt="" width={96} height={96} /> : null}
                <span>{c.label}</span>
                {" "}
                {c.note ? <em>{c.note}</em> : null}
              </button>
            ))}
          </motion.span>
        ) : null}
      </AnimatePresence>
    </span>
  );
}
