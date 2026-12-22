/** When a read fails or a thing is not there: a cracked coin, one line for what happened, one button. The chain's own words stay a tap away. */
import type { ReactNode } from "react";

/** One line for what went wrong and what to do about it. */
export const plain = (error: string) =>
  /to store this right now/.test(error)
    ? "Testnet storage costs too much right now."
    : /may have gone through/.test(error)
      ? "It may have gone through. Check first."
    : /storage price rose/.test(error)
      ? "The network price just rose. Try again."
      : /insufficient|underfunded|not enough/i.test(error)
    ? "Not enough XLM. Pick a smaller amount."
    : /NotFound|not found/.test(error)
      ? "There is no such job."
      : /not posted through the referee/i.test(error)
        ? "That job was not hired here."
        : /timed? ?out|timeout|fetch|network|abort|429|50\d|HTTP/i.test(error)
          ? "Testnet is busy. Try again."
          : "Stellar refused that. Try again.";

export const Details = ({ error }: { error: string }) => (
  <details className="raw">
    <summary>Details</summary>
    <p>{error}</p>
  </details>
);

export function Broken({ error, retry, say, children }: { error: string; retry?: () => void; say?: string; children?: ReactNode }) {
  return (
    <div className="brk" role="alert">
      <img src="/art/state-error.webp" alt="" width={640} height={640} />
      <p className="brk-say">{say ?? plain(error)}</p>
      <div className="brk-act">
        {retry ? (
          <button type="button" className="btn btn-primary btn-xl" onClick={retry}>
            Try again
          </button>
        ) : null}
        {children}
      </div>
      <Details error={error} />
    </div>
  );
}
