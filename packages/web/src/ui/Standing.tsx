/** Somebody standing on the black floor: the figure, the dark line where it touches, and its own reflection fading out. */
import type { ReactNode } from "react";
import type { Bust } from "./art";

export const Standing = ({ bust, className = "", children }: { bust: Bust; className?: string; children?: ReactNode }) => (
  <span className={`stand ${className}`}>
    {children ?? <img src={bust.src} alt="" width={bust.w} height={bust.h} />}
    <img className="stand-floor" src={bust.src} alt="" width={bust.w} height={bust.h} aria-hidden="true" />
  </span>
);
