/**
 * The Proofreader: an open model on the owner's own computer, no key and no account. It only proofreads. On the
 * published test (proof.ts, `pnpm proof`) it does that well for its size; the page still shows every change it makes.
 */
import { splitParts } from "@jari/sdk";
import type { RunEvent } from "./agents.js";
import type { LocalModel } from "./local-model.js";
import { Pipe } from "./pipe.js";

const SYSTEM =
  "You are a proofreader. Correct every grammar, spelling and punctuation mistake in the person's text. Keep their tone, their words and their sentence order. Reply with the corrected text only.";
const EXAMPLE = [
  "me and him was suppose to meet at 6 but he dont show up, so i just goed home. Its fine tho",
  "me and him were supposed to meet at 6 but he didn't show up, so i just went home. It's fine tho",
] as const;

export class Proofreader {
  constructor(readonly model: LocalModel) {}
  unload = () => this.model.unload();

  /** One part of a text, corrected. A correction is about as long as its text; the ceiling stops a loop. */
  async fix(text: string, onText?: (t: string) => void, signal?: AbortSignal): Promise<string> {
    const maxTokens = Math.min(700, 60 + Math.ceil(text.length / 2));
    return (await this.model.say({ system: SYSTEM, before: [{ from: "person", text: EXAMPLE[0] }, { from: "agent", text: EXAMPLE[1] }], text, maxTokens, onText, signal })).trim();
  }

  async *run(text: string, signal: AbortSignal): AsyncGenerator<RunEvent> {
    const parts = splitParts(text);
    for (const [index, p] of parts.entries()) {
      if (signal.aborted) return;
      yield { type: "part", index, total: parts.length, source: p.text, sep: p.sep };
      if (p.code || !p.text.trim()) continue;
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
