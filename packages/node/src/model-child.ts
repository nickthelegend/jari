/**
 * The open model, in a process of its own inside the sandbox: it reads strangers' text with a lot of native code, so it
 * gets the model file and nothing else. Requests come in on stdin, words go out on stdout, one JSON object a line.
 */
import { createInterface } from "node:readline";
import { LlamaChatSession, getLlama, resolveChatWrapper, type ChatHistoryItem } from "node-llama-cpp";

export type ToChild = { id: number; system: string; before: { from: "person" | "agent"; text: string }[]; text: string; maxTokens: number } | { stop: number };
export type FromChild = { ready: true } | { id: number; t: string } | { id: number; done: string } | { id: number; error: string };

const [file, contextSize, threads] = process.argv.slice(2);
const say = (m: FromChild) => process.stdout.write(`${JSON.stringify(m)}\n`);

const llama = await getLlama({ build: "never", progressLogs: false, ...(Number(threads) ? { maxThreads: Number(threads) } : {}) });
const model = await llama.loadModel({ modelPath: file });
const context = await model.createContext({ contextSize: Number(contextSize) });
const chatWrapper = resolveChatWrapper(model, { customWrapperSettings: { qwen: { thoughts: "discourage" } } });
const contextSequence = context.getSequence();
const running = new Map<number, AbortController>();
let last: Promise<unknown> = Promise.resolve();

async function answer(q: Extract<ToChild, { id: number }>) {
  const { signal } = running.get(q.id)!;
  let session: LlamaChatSession | null = null;
  try {
    if (signal.aborted) return say({ id: q.id, done: "" });
    await contextSequence.clearHistory();
    session = new LlamaChatSession({ contextSequence, chatWrapper });
    session.setChatHistory([{ type: "system", text: q.system }, ...q.before.map((m): ChatHistoryItem => (m.from === "person" ? { type: "user", text: m.text } : { type: "model", response: [m.text] }))]);
    const text = await session.prompt(q.text, { temperature: 0, maxTokens: q.maxTokens, onTextChunk: (t) => say({ id: q.id, t }), signal, stopOnAbortSignal: true });
    say({ id: q.id, done: text });
  } catch (e) {
    say({ id: q.id, error: (e as Error).message });
  } finally {
    session?.dispose({ disposeSequence: false });
    running.delete(q.id);
  }
}
const lines = createInterface({ input: process.stdin });
lines.on("line", (l) => {
  const m = JSON.parse(l) as ToChild;
  if ("stop" in m) return running.get(m.stop)?.abort();
  running.set(m.id, new AbortController());
  last = last.then(() => answer(m));
});
lines.on("close", () => process.exit(0));
say({ ready: true });
