/** The top of a page: one 3D scene bleeding off the right edge, the page's name, one action and up to three big numbers. */
import type { ReactNode } from "react";

export interface Figure {
  value: ReactNode;
  unit?: string;
  label: string;
}
export function Figures({ items }: { items: Figure[] }) {
  return (
    <dl className="figs">
      {items.map((f) => (
        <div key={f.label}>
          <dt>{f.label}</dt>
          <dd>
            {f.value}
            {f.unit ? <span>{f.unit}</span> : null}
          </dd>
        </div>
      ))}
    </dl>
  );
}
export function SceneHead({ art, title, children, actions, figures, kind = "scene" }: { art: string; title: string; children: ReactNode; actions?: ReactNode; figures?: Figure[]; kind?: "scene" | "object" }) {
  return (
    <header className={`scene scene-${kind} scene-${art}`}>
      <div className="scene-art" aria-hidden="true">
        <img src={`/art/${art}.webp`} alt="" decoding="async" />
      </div>
      <div className="wrap scene-in">
        <h1 className="h1">{title}</h1>
        <p className="lede">{children}</p>
        {actions ? <div className="row scene-act">{actions}</div> : null}
        {figures?.length ? <Figures items={figures} /> : null}
      </div>
    </header>
  );
}
