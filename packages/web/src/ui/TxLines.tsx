/** Transactions as plain lines: what happened, whether the contract refused it, and the way out to the explorer. */
import { TxLink } from "./primitives";

export interface TxLine {
  hash: string;
  label: string;
  /** The contract's own error name, when it said no. */
  refused?: string;
}
export const TxLines = ({ rows }: { rows: TxLine[] }) => (
  <ul className="lines tx-lines">
    {rows.map((r) => (
      <li key={r.hash + r.label}>
        <span>
          {r.label}
          {r.refused ? <b className="chip chip-solid">{r.refused}</b> : null}
        </span>
        <TxLink hash={r.hash} label="Open" />
      </li>
    ))}
  </ul>
);
