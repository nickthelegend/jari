/** A whole work as it was recorded over MCP: one line, three agents, six transactions (`pnpm record:work`, runs/work-*.json). */
import { runs } from "./recorded";

interface Part {
  name: string;
  agent_name: string;
  text?: string;
  words?: number;
  model?: string;
  output?: string;
  ended?: string;
  paid_usdc: string;
  back_usdc: string;
  limit_tx: string;
  settle_tx: string;
}
interface Recording {
  at: string;
  prompt: string;
  seconds: number;
  steps: { at: number; did: string; got?: any }[];
  parts: { name: string; run?: string }[];
  work: { limit_usdc: string; paid_usdc: string; back_usdc: string; parts: Part[] };
}
const file = runs.filter((r) => r.data.kind === "jari-work").at(-1);
export const recordedWork = file ? { ...(file.data as Recording), source: `https://github.com/nickthelegend/jari/blob/main/${file.file}` } : null;

/** One line of it. `usdc`: what that part cost, by the ledger. */
export interface Line {
  kind: "said" | "call" | "got" | "end";
  text: string;
  usdc?: string;
  tx?: string;
}
/** Programs print a tick for a test that went well; the counts are what matters here. */
const outcome = (p: Part) => {
  if (p.output === undefined) return `${p.words} words`;
  const n = (what: string) => new RegExp(`^\\S+ ${what} (\\d+)$`, "m").exec(p.output!)?.[1];
  return n("tests") ? `${n("tests")} tests, ${n("fail")} fail` : (p.ended ?? "");
};
export const lines: Line[] = recordedWork
  ? [
      { kind: "said", text: recordedWork.prompt },
      { kind: "call", text: "find_agents" },
      ...(recordedWork.steps.find((s) => Array.isArray(s.got))?.got ?? []).map((a: any): Line => ({ kind: "got", text: `${a.name}, ${a.model}` })),
      { kind: "call", text: `give_work, limit ${recordedWork.work.limit_usdc}` },
      ...recordedWork.work.parts.map((p): Line => ({ kind: "got", text: `${p.agent_name}: ${outcome(p)}`, usdc: p.paid_usdc, tx: p.settle_tx })),
      { kind: "end", text: `${recordedWork.work.paid_usdc} USDC paid, ${recordedWork.work.back_usdc} back` },
    ]
  : [];
