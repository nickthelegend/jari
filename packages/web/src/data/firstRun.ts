/** Lines `jari start` printed on its first full run, as they were printed: one question by the word, and the hour it claimed by itself. */
import { runs } from "./recorded";

interface Printed {
  kind: string;
  line: string;
  tx?: string;
}
const run = runs.filter((r) => r.data.kind === "jari-start").at(-1)?.data as unknown as { payer: string; seat: { claimTx: string }; metered: { closed: { hash: string } }; lines: Printed[] } | undefined;
const pick = (l: Printed[]) => {
  const paid = l.findIndex((x) => x.tx === run!.metered.closed.hash);
  const claim = l.find((x) => x.tx === run!.seat.claimTx);
  const before = l.slice(0, paid).filter((x) => x.kind === "asked" || x.kind === "answered").slice(-2);
  return [...before, l[paid], claim].filter((x): x is Printed => Boolean(x));
};
export const terminal: { text: string; tx?: string; cmd?: true }[] = run ? [{ text: "$ pnpm jari start", cmd: true }, ...pick(run.lines).map((l) => ({ text: l.line, tx: l.tx }))] : [];
