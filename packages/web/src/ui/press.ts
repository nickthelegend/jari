import type { MouseEvent } from "react";

type Press = Pick<MouseEvent, "detail" | "clientX" | "clientY" | "timeStamp"> & { button: object; label: string };

/** A replacement button can reset the browser's click count, especially on touch.
 * Keep rapid repeats on the same control (e.g. plus and minus) and keyboard clicks. */
export function pressGuard() {
  let last: Press | undefined;
  return (press: Press) => {
    const before = last;
    last = press;
    if (!before || !press.detail || !before.detail) return false;
    const changed = before.button !== press.button || before.label !== press.label;
    const near = Math.hypot(before.clientX - press.clientX, before.clientY - press.clientY) <= 12;
    return changed && (press.detail > 1 || (near && press.timeStamp - before.timeStamp < 700));
  };
}

const repeated = pressGuard();
export function guardClick(e: MouseEvent) {
  const button = (e.target as Element).closest("button,a");
  if (!button) return;
  const { detail, clientX, clientY, timeStamp } = e;
  if (repeated({ detail, clientX, clientY, timeStamp, button, label: button.getAttribute("aria-label") ?? button.textContent ?? "" })) {
    e.preventDefault();
    e.stopPropagation();
  }
}
