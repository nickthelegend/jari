/**
 * A rail from the same render as the coin. Its ends keep their size and only the straight part
 * stretches, so its length can be a real number: share is that number against the longest rail.
 */
import type { CSSProperties } from "react";

export const Rail = ({ kind, share, i = 0 }: { kind: "white" | "chrome"; share: number; i?: number }) => (
  <span className="rail" data-kind={kind} style={{ "--s": Math.max(0, Math.min(1, share)), "--i": i } as CSSProperties} aria-hidden="true" />
);

/** One amount as a share of another, for a rail's length. */
export const part = (v: bigint, whole: bigint) => (whole > 0n ? Number((v * 10_000n) / whole) / 10_000 : 0);
