/**
 * Who hired whom: an agent that hires agents leaves a tree of jobs. Read from recorded runs (`kind: "jari-foreman"`); without one
 * there is nothing to show, and the page shows nothing. Every branch has the transaction that paid for it, or it isn't drawn.
 */
import { runs } from "./recorded";

export interface Hired {
  name: string;
  owner?: string;
  /** What it was hired for. */
  task?: string;
  /** Contract units of USDC. */
  paid?: string;
  tx?: string;
  hired: Hired[];
}
const branch = (v: any): Hired | null =>
  v && typeof v.name === "string" ? { name: v.name, owner: v.owner, task: v.task, paid: v.paid === undefined ? undefined : String(v.paid), tx: v.tx, hired: (Array.isArray(v.hired) ? v.hired : []).map(branch).filter((x: Hired | null): x is Hired => Boolean(x?.tx)) } : null;
const last = runs.filter((r) => r.data.kind === "jari-foreman").at(-1);
export const foremanTree: Hired | null = last ? branch(last.data.tree) : null;
