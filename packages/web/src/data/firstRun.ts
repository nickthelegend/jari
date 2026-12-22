/** The recorded visit in runs/ask-*.json, turned back into what the page showed at any moment of it. */
import { countWords, type AnswerEvent, type AnswerReceipt } from "@jari/sdk";
import { runs } from "./recorded";
import type { Part, Turn } from "./seat";

type Timed = [number, AnswerEvent | { type: "signed"; calls: number } | { type: "stop" }];
interface AskRun {
  at: string;
  agent: { id: string; name: string; model: { name: string }; unitPrice: string; edits: boolean };
  metered: { limit: string; asked: string; events: Timed[]; receipt: AnswerReceipt; closed: { hash: string; paid: string; back: string } };
}
const all = runs.filter((r) => r.data.kind === "jari-ask").map((r) => r.data as unknown as AskRun);
/** The Proofreader's run shows best: its changes appear in the person's own text. */
const run = all.filter((r) => r.agent.edits).at(-1) ?? all.at(-1);

export interface FirstRun {
  day: string;
  edits: boolean;
  deposit: string;
  back: string;
  closeTx: string;
  events: Timed[];
  asked: string;
  unitPrice: bigint;
  receipt: AnswerReceipt;
  /** When it is over, in milliseconds from its first word, with a moment to read the last line. */
  end: number;
}
const first = run?.metered.events.find(([, e]) => e.type === "part" || e.type === "text")?.[0] ?? 0;
export const firstRun: FirstRun | null = run
  ? {
      day: new Date(run.at).toLocaleDateString("en-GB", { day: "numeric", month: "long" }),
      edits: run.agent.edits,
      deposit: run.metered.limit,
      back: run.metered.closed.back,
      closeTx: run.metered.closed.hash,
      events: run.metered.events.map(([t, e]) => [Math.max(0, t - first), e]),
      asked: run.metered.asked,
      unitPrice: BigInt(run.agent.unitPrice),
      receipt: run.metered.receipt,
      end: run.metered.events.at(-1)![0] - first + 1400,
    }
  : null;

export function turnAt(r: FirstRun, ms: number): { turn: Turn; spent: bigint; stopped: boolean; closed: boolean } {
  let text = "";
  let calls = 0;
  let total = 0;
  let stopped = false;
  let done = false;
  const parts: Part[] = [];
  for (const [t, e] of r.events) {
    if (t > ms) break;
    if (e.type === "part") (total = e.total), parts.push({ source: e.source, sep: e.sep, fixed: "" });
    if (e.type === "text") {
      text += e.delta;
      if (parts.length) parts[parts.length - 1].fixed += e.delta;
    }
    if (e.type === "signed") calls = e.calls;
    if (e.type === "stop") stopped = true;
    if (e.type === "done") done = true;
  }
  const turn: Turn = { id: "recorded", asked: r.asked, at: 0, state: done ? "done" : "writing", steps: [], text, cost: "0", total, ...(r.edits ? { parts } : {}), ...(done ? { receipt: r.receipt } : {}) };
  return { turn, spent: BigInt(calls) * r.unitPrice, stopped, closed: done && ms >= r.end - 900 };
}
export const wordsIn = (r: FirstRun) => countWords(r.events.map(([, e]) => (e.type === "text" ? e.delta : "")).join(""));

/** What `pnpm agents` printed the first time it ran, as it was printed. */
const online = runs.find((r) => r.data.kind === "jari-online")?.data as { command: string; lines: string[] } | undefined;
export const terminal: string[] = online ? [`$ ${online.command}`, ...online.lines] : [];
