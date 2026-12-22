/**
 * The Proofreader: an open model on the owner's own computer, no key and no account. It only proofreads. On the
 * published test (proof.ts, `pnpm proof`) it does that well for its size; the page still shows every change it makes.
 */
import type { LlamaChatSession, LlamaContext, LlamaContextSequence, ChatWrapper, Llama } from "node-llama-cpp";
import { splitParts } from "@jari/sdk";
import type { RunEvent } from "./agents.js";
import { Pipe } from "./pipe.js";
import type { Weights } from "./weights.js";

const SYSTEM =
  "You are a proofreader. Correct every grammar, spelling and punctuation mistake in the person's text. Keep their tone, their words and their sentence order. Reply with the corrected text only.";
const EXAMPLE = [
  "me and him was suppose to meet at 6 but he dont show up, so i just goed home. Its fine tho",
  "me and him were supposed to meet at 6 but he didn't show up, so i just went home. It's fine tho",
] as const;
/** The model holds about 1.8 GB of memory; it is let go after this long without work. */
const REST_MS = 5 * 60_000;

export class Proofreader {
  private loaded: { llama: Llama; context: LlamaContext; seq: LlamaContextSequence; wrap: ChatWrapper; Session: typeof LlamaChatSession } | null = null;
  private loading: Promise<void> | null = null;
  private rest: NodeJS.Timeout | null = null;
  constructor(readonly weights: Weights) {}

  private async load() {
    if (this.loaded) return;
    this.loading ??= (async () => {
      const { getLlama, LlamaChatSession, resolveChatWrapper } = await import("node-llama-cpp");
      const llama = await getLlama({ build: "never", progressLogs: false });
      const model = await llama.loadModel({ modelPath: this.weights.file });
      const context = await model.createContext({ contextSize: 2048 });
      const wrap = resolveChatWrapper(model, { customWrapperSettings: { qwen: { thoughts: "discourage" } } });
      this.loaded = { llama, context, seq: context.getSequence(), wrap, Session: LlamaChatSession };
    })().finally(() => (this.loading = null));
    await this.loading;
  }
  async unload() {
    if (this.rest) clearTimeout(this.rest);
    this.rest = null;
    const l = this.loaded;
    this.loaded = null;
    await l?.llama.dispose();
  }

  /** One part of a text, corrected. */
  async fix(text: string, onText: (t: string) => void = () => {}, signal?: AbortSignal): Promise<string> {
    if (this.rest) clearTimeout(this.rest);
    await this.load();
    const l = this.loaded!;
    await l.seq.clearHistory();
    const session = new l.Session({ contextSequence: l.seq, chatWrapper: l.wrap });
    session.setChatHistory([
      { type: "system", text: SYSTEM },
      { type: "user", text: EXAMPLE[0] },
      { type: "model", response: [EXAMPLE[1]] },
    ]);
    try {
      // a correction is about as long as its text; the ceiling stops a loop
      const maxTokens = Math.min(700, 60 + Math.ceil(text.length / 2));
      return (await session.prompt(text, { temperature: 0, maxTokens, onTextChunk: onText, signal, stopOnAbortSignal: true })).trim();
    } finally {
      session.dispose({ disposeSequence: false });
      this.rest = setTimeout(() => void this.unload(), REST_MS);
      this.rest.unref();
    }
  }

  async *run(text: string, signal: AbortSignal): AsyncGenerator<RunEvent> {
    const parts = splitParts(text);
    for (const [index, p] of parts.entries()) {
      if (signal.aborted) return;
      yield { type: "part", index, total: parts.length, source: p.text, sep: p.sep };
      if (!p.text.trim()) continue;
      const pipe = new Pipe<string>();
      const done = this.fix(p.text, (t) => pipe.push(t), signal).then(
        () => pipe.end(),
        (e) => pipe.end(e),
      );
      for await (const delta of pipe) yield { type: "text", delta };
      await done;
    }
  }
}
