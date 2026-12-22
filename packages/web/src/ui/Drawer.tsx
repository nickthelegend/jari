/**
 * One tap away: a small button that opens a panel for what a screen does not say out loud
 * (hashes, ids, commands, long lists). A side panel on a desktop, a sheet from the bottom on a
 * phone. Native <dialog>, so focus, Escape and the backdrop come from the browser.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Icon } from "./primitives";

export function Panel({ title, open, onClose, children, wide = false }: { title: string; open: boolean; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    const from = document.activeElement as HTMLElement | null;
    if (!d.open) d.showModal();
    document.documentElement.classList.add("dw-lock");
    return () => {
      document.documentElement.classList.remove("dw-lock");
      // the dialog goes away with its content, so the focus is handed back here
      setTimeout(() => from?.isConnected && from.focus({ preventScroll: true }));
    };
  }, [open]);
  if (!open) return null;
  return createPortal(
    <dialog ref={ref} className={`dw ${wide ? "dw-wide" : ""}`} aria-label={title} onClose={onClose} onCancel={onClose} onClick={(e) => e.target === ref.current && onClose()}>
      <div className="dw-in">
        <header className="dw-head">
          <h2>{title}</h2>
          <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>
            <Icon name="x" />
          </button>
        </header>
        <div className="dw-body">{children}</div>
      </div>
    </dialog>,
    document.body,
  );
}

export function Drawer({ label, title, children, className = "pill", wide, start = false }: { label: ReactNode; title: string; children: ReactNode; className?: string; wide?: boolean; start?: boolean }) {
  const [open, setOpen] = useState(start);
  return (
    <>
      <button type="button" className={className} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}>
        {label}
      </button>
      <Panel title={title} open={open} onClose={() => setOpen(false)} wide={wide}>
        {children}
      </Panel>
    </>
  );
}

/** A name and its value, the plain way records read inside a panel. */
export const Facts = ({ rows }: { rows: [string, ReactNode][] }) => (
  <dl className="facts-dl">
    {rows.map(([k, v]) => (
      <div key={k}>
        <dt>{k}</dt>
        <dd>{v}</dd>
      </div>
    ))}
  </dl>
);
