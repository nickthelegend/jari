/** Three things that really happened to splits, read from the recorded run: one that didn't fill, a place that was sold, and one that ended early. */
import { toUnits } from "@jari/sdk";
import { runs } from "./recorded";

interface Tx {
  name: string;
  hash: string;
  at: string;
  moved: { who: string; usdc: string }[];
}
const txs = (runs.filter((r) => r.data.kind === "jari-split").at(-1)?.data as unknown as { txs: Tx[] } | undefined)?.txs;
const got = (name: string) => {
  const t = txs?.find((x) => x.name === name);
  return t ? { hash: t.hash, at: Date.parse(t.at) / 1000, usdc: toUnits(t.moved.find((m) => !m.usdc.startsWith("-"))!.usdc) } : null;
};
export const cameBack = got("late, back");
export const sold = got("bought");
export const cancelled = got("one share");
