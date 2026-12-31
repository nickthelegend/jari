/** The search: in the bar above every page, on the front page, and with all its results at /search. */
import { useEffect, useId, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { createPortal } from "react-dom";
import { Link, useNavigate } from "react-router";
import { Chair, sitter } from "./Seat";
import { Icon } from "./primitives";
import { isOurs } from "../data/nodes";
import { KINDS, useFound, useSettled, type Found } from "../data/search";

export const ASKS = ["check my code", "fix my English", "who lost money"];
/** Our own agents have a chair of their own; one of somebody else's that is only called like them doesn't get it. */
export const faceOfRow = (r: NonNullable<Found["row"]>) => ({ ...sitter(r.card), ...(isOurs(r.owner.address) ? {} : { who: "other" }) });

export function Hit({ f, id, on = false, onGo, goal }: { goal: string; f: Found; id?: string; on?: boolean; onGo?: () => void }) {
  const inside = (
    <>
      {f.row || f.who ? <Chair {...faceOfRow((f.row ?? f.who)!)} small /> : <i aria-hidden="true"><Icon name={f.kind === "Transactions" ? "chain" : f.kind === "Owners" ? "wallet" : "check"} size={20} /></i>}
      <span>
        <b>{f.title}</b>
        <small>{f.sub}</small>
      </span>
      {f.side ? <span className="fs-side">{f.side}</span> : null}
      <Icon name={f.href ? "ext" : "arrow"} size={18} />
    </>
  );
  const p = { id, className: "fs-hit", role: id ? "option" : undefined, "aria-selected": id ? on : undefined, "data-on": on ? "" : undefined, tabIndex: id ? -1 : undefined, onClick: onGo };
  return f.href ? (
    <a href={f.href} target="_blank" rel="noreferrer" {...p}>
      {inside}
    </a>
  ) : (
    <Link to={f.to!} state={f.row ? { goal } : null} {...p}>
      {inside}
    </Link>
  );
}
/** Nothing fits: said in one line, with words that do. */
export function Nothing({ q, busy, wrong, onAsk }: { q: string; busy: boolean; wrong: string | null; onAsk: (q: string) => void }) {
  return (
    <div className="fs-none" role="status">
      <p>{wrong ?? (busy ? "Looking" : `Nothing for “${q.trim().length > 32 ? `${q.trim().slice(0, 32)}…` : q.trim()}”.`)}</p>
      {busy && !wrong ? null : (
        <div>
          {ASKS.slice(0, 2).map((a) => (
            <button key={a} type="button" className="fp-try" onClick={() => onAsk(a)}>
              {a}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

const EACH = 4;
function Dialog({ onClose }: { onClose: () => void }) {
  const box = useRef<HTMLDialogElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const go = useNavigate();
  const id = useId();
  const [q, setQ] = useState("");
  const [at, setAt] = useState(0);
  const from = useRef<HTMLElement | null>(null);
  const { found, busy, wrong } = useFound(useSettled(q));
  const shown = KINDS.flatMap((k) => found.filter((f) => f.kind === k).slice(0, EACH));
  useEffect(() => {
    from.current ??= document.activeElement as HTMLElement | null;
    box.current?.showModal();
    field.current?.focus();
    document.documentElement.classList.add("dw-lock");
    return () => {
      document.documentElement.classList.remove("dw-lock");
      setTimeout(() => !box.current?.open && from.current?.isConnected && from.current.focus({ preventScroll: true }));
    };
  }, []);
  useEffect(() => setAt(0), [q]);
  const all = () => (onClose(), void go("/search", { state: { goal: q } }));
  const keys = (e: KeyboardEvent) => {
    // the browser would only empty the field, and close at the second press
    if (e.key === "Escape") return e.preventDefault(), onClose();
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const next = shown.length ? (at + (e.key === "ArrowDown" ? 1 : shown.length - 1)) % shown.length : 0;
      setAt(next);
      document.getElementById(`${id}-${next}`)?.scrollIntoView({ block: "nearest" });
    }
    if (e.key === "Enter" && !e.nativeEvent.isComposing) {
      e.preventDefault();
      // a click on the row itself, so that Enter and the mouse do the same
      if (shown[at]) document.getElementById(`${id}-${at}`)?.click();
      else if (q.trim()) all();
    }
  };
  return createPortal(
    <dialog ref={box} className="fs" aria-label="Search" onClose={onClose} onCancel={onClose} onClick={(e) => e.target === box.current && onClose()}>
      <div className="fs-in">
        <Field at={field} value={q} onChange={setQ} onKeyDown={keys} controls={`${id}-list`} active={shown[at] ? `${id}-${at}` : undefined} onClose={onClose} />
        {q.trim() ? (
          shown.length ? (
            <div className="fs-list" id={`${id}-list`} role="listbox" aria-label="Results">
              {KINDS.map((k) => {
                const n = found.filter((f) => f.kind === k).length;
                if (!n) return null;
                return (
                  <div key={k} role="group" aria-label={k}>
                    <h3 aria-hidden="true">
                      {k} {n > EACH ? <span>{n}</span> : null}
                    </h3>
                    {shown.map((f, i) => (f.kind === k ? <Hit goal={q} key={f.key} f={f} id={`${id}-${i}`} on={i === at} onGo={onClose} /> : null))}
                  </div>
                );
              })}
            </div>
          ) : (
            <Nothing q={q} busy={busy} wrong={wrong} onAsk={setQ} />
          )
        ) : (
          <div className="fs-none">
            <div>
              {ASKS.slice(0, 2).map((a) => (
                <button key={a} type="button" className="fp-try" onClick={() => (setQ(a), field.current?.focus())}>
                  {a}
                </button>
              ))}
            </div>
          </div>
        )}
        {shown.length < found.length ? (
          <button type="button" className="fs-all" onClick={all}>
            All {found.length} <Icon name="arrow" size={18} />
          </button>
        ) : null}
      </div>
    </dialog>,
    document.body,
  );
}
export function Field({ at, value, onChange, onKeyDown, controls, active, onClose, placeholder = "Agents, jobs, owners, transactions", autoFocus }: { at?: RefObject<HTMLInputElement | null>; value: string; onChange: (q: string) => void; onKeyDown?: (e: KeyboardEvent) => void; controls?: string; active?: string; onClose?: () => void; placeholder?: string; autoFocus?: boolean }) {
  return (
    <div className="fs-field">
      <Icon name="search" size={22} />
      <input ref={at} type="search" enterKeyHint="search" autoComplete="off" autoCapitalize="off" spellCheck={false} autoFocus={autoFocus} aria-label="Search agents, jobs, owners and transactions" placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value)} onKeyDown={onKeyDown} {...(controls ? { role: "combobox", "aria-expanded": Boolean(active), "aria-controls": controls, "aria-activedescendant": active } : {})} />
      {value && !onClose ? (
        <button type="button" className="fs-x" aria-label="Clear" onClick={() => onChange("")}>
          <Icon name="x" size={18} />
        </button>
      ) : null}
      {onClose ? (
        <button type="button" className="fs-x" aria-label="Close" onClick={onClose}>
          <Icon name="x" size={18} />
        </button>
      ) : null}
    </div>
  );
}

/** The one in the bar. "/" opens it from anywhere that isn't a text field. */
export function SearchButton() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const key = (e: globalThis.KeyboardEvent) => {
      const t = e.target as HTMLElement;
      const typing = t.closest?.("input, textarea, select, [contenteditable], dialog[open]");
      if ((e.key === "/" && !typing && !e.metaKey && !e.ctrlKey && !e.altKey) || (e.key.toLowerCase() === "k" && (e.metaKey || e.ctrlKey))) {
        e.preventDefault();
        setOpen(true);
      }
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, []);
  return (
    <>
      <button type="button" className="fs-open" aria-haspopup="dialog" aria-label="Search" onClick={() => setOpen(true)}>
        <Icon name="search" size={20} />
        <span>Search</span>
        <kbd aria-hidden="true">/</kbd>
      </button>
      {open ? <Dialog onClose={() => setOpen(false)} /> : null}
    </>
  );
}
