import { Dropped } from "./purchase";
import type { Step } from "./seat";

type Progress = (step: Step) => void;
const pages = new WeakMap<Progress, PaymentPage>();
export const pageOf = (step: Progress) => pages.get(step);

/** One explicit press. Once closed, this attempt stays closed through reconnects and back navigation. Another tab in front doesn't close it: the visitor pressed, and this page still shows how it goes. */
export class PaymentPage {
  private controller = new AbortController();
  readonly signal = this.controller.signal;
  readonly hashes = new Set<string>();
  committed = false;
  /** A successful send still needs to reach the page that bought it. */
  release?: (known?: boolean) => void;
  shown() {
    this.release?.(true);
    this.release = undefined;
    this.hashes.clear();
  }
  private readonly path = location.pathname;
  private offline = () => this.stop(true);
  private leave = () => this.stop();
  constructor(step: Progress, private interrupted: (why: string) => void) {
    pages.set(step, this);
    window.addEventListener("offline", this.offline);
    window.addEventListener("pagehide", this.leave);
  }
  check = (hashes: string[] = []) => {
    if (!navigator.onLine || location.pathname !== this.path) this.stop(!navigator.onLine);
    this.signal.throwIfAborted();
    if (hashes.length) this.hashes.clear();
    for (const hash of hashes) this.hashes.add(hash);
  };
  stop(offline = false) {
    if (this.signal.aborted) return;
    const why = (offline ? "You're offline. " : "Payment stopped. ") +
      (this.hashes.size ? "Payment status unknown. Checking Stellar." : this.committed ? "Check your wallet for charges." : "Nothing was paid.");
    this.controller.abort(new Dropped(why));
    this.dispose();
    this.interrupted(why);
  }
  dispose() {
    this.release?.();
    window.removeEventListener("offline", this.offline);
    window.removeEventListener("pagehide", this.leave);
  }
}
