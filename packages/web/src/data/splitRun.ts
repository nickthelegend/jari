/** Two things that really happened to splits, read from the recorded run: one that didn't fill, and a place that was sold. */
import { toUnits } from "@jari/sdk";
import { runs } from "./recorded";

interface Tx {
  hash: string;
  at: string;
  moved: { who: string; usdc: string }[];
}
const txs = (runs.filter((r) => r.data.kind === "jari-split").at(-1)?.data as unknown as { txs: Record<string, Tx> } | undefined)?.txs;
const got = (t: Tx | undefined) => (t ? { hash: t.hash, at: Date.parse(t.at) / 1000, usdc: toUnits(t.moved.find((m) => !m.usdc.startsWith("-"))!.usdc) } : null);
export const cameBack = got(txs?.["late, back"]);
export const sold = got(txs?.bought);
