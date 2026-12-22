/** Claude Haiku with tools, on the owner's own paid API key. Text and tool calls stream; an abort stops the bill. */
import Anthropic from "@anthropic-ai/sdk";
import type { RunEvent } from "./agents.js";
import { Pipe } from "./pipe.js";
import { readJson, writeJson } from "./files.js";

export const HAIKU = "claude-haiku-5-5";
/** Dollars per token for prompts up to 100K tokens (platform.claude.com, Dec 2026). */
const PRICE = { input: 0.1e-6, cacheWrite: 0.125e-6, cacheRead: 0.01e-6, output: 0.5e-6 };

export interface Tool {
  name: string;
  description: string;
  /** One string argument each: simple to check, and all these agents need. */
  arg: { name: string; description: string };
  /** What the person sees while it runs. */
  note: (arg: string) => string;
  run: (arg: string, signal: AbortSignal) => Promise<string>;
}

/** What the key has cost today. A stranger's questions must not run up the owner's bill. */
export class Spend {
  constructor(
    private readonly file: string,
    readonly dailyUsd = Number(process.env.JARI_DAILY_USD ?? 1),
  ) {}
  private today = () => new Date().toISOString().slice(0, 10);
  get usd() {
    const s = readJson<{ day: string; usd: number }>(this.file);
    return s?.day === this.today() ? s.usd : 0;
  }
  add(u: Anthropic.Usage) {
    const usd = u.input_tokens * PRICE.input + (u.cache_creation_input_tokens ?? 0) * PRICE.cacheWrite + (u.cache_read_input_tokens ?? 0) * PRICE.cacheRead + u.output_tokens * PRICE.output;
    writeJson(this.file, { day: this.today(), usd: this.usd + usd });
  }
  get over() {
    return this.usd >= this.dailyUsd;
  }
}

const MAX_TURNS = 6;

export class Haiku {
  private client: Anthropic | null = null;
  constructor(readonly spend: Spend) {}
  get ready() {
    return Boolean(process.env.ANTHROPIC_API_KEY);
  }

  /** `history` grows only at its end, so earlier thinking blocks stay valid. */
  async *run(system: string, tools: Tool[], history: Anthropic.MessageParam[], text: string, signal: AbortSignal): AsyncGenerator<RunEvent> {
    this.client ??= new Anthropic({ maxRetries: 2, timeout: 120_000 });
    const kept = history.length;
    let said = "";
    history.push({ role: "user", content: text });
    try {
      for (let turn = 0; turn < MAX_TURNS; turn++) {
        const pipe = new Pipe<string>();
        const stream = this.client.messages.stream(
          {
            model: HAIKU,
            max_tokens: 6000,
            system,
            output_config: { effort: "low" },
            tools: tools.map((t) => ({
              name: t.name,
              description: t.description,
              eager_input_streaming: true,
              input_schema: { type: "object", properties: { [t.arg.name]: { type: "string", description: t.arg.description } }, required: [t.arg.name] },
            })),
            messages: history,
          },
          { signal },
        );
        stream.on("text", (d) => pipe.push(d));
        const final = stream.finalMessage().then(
          (m) => (pipe.end(), m),
          (e) => {
            // a stopped answer is still billed for what was read and written
            const usage = stream.currentMessage?.usage;
            if (usage) this.spend.add(usage);
            pipe.end(e);
            return null;
          },
        );
        let first = Boolean(said);
        for await (const delta of pipe) {
          // two turns of text are two paragraphs
          const d = first && !/\s$/.test(said) ? `\n\n${delta}` : delta;
          first = false;
          said += d;
          yield { type: "text", delta: d };
        }
        const msg = (await final)!;
        this.spend.add(msg.usage);
        if (msg.stop_reason === "refusal") throw new Error("The model declined this question.");
        history.push({ role: "assistant", content: msg.content });
        const calls = msg.content.filter((b): b is Anthropic.ToolUseBlock => b.type === "tool_use");
        if (msg.stop_reason !== "tool_use") {
          if (calls.length) throw new Error("The model ran out of room in the middle of a step. Ask for something shorter.");
          return;
        }
        const results: Anthropic.ToolResultBlockParam[] = [];
        for (const c of calls) {
          const tool = tools.find((t) => t.name === c.name);
          const arg = (c.input as Record<string, unknown>)?.[tool?.arg.name ?? ""];
          if (!tool || typeof arg !== "string" || !arg || arg.length > 2000) {
            results.push({ type: "tool_result", tool_use_id: c.id, content: "INVALID_JSON: one non-empty string argument is needed", is_error: true });
            continue;
          }
          yield { type: "tool", id: c.id, name: c.name, note: tool.note(arg) };
          const t0 = performance.now();
          let out: string;
          let ok = true;
          try {
            out = await tool.run(arg, signal);
          } catch (e) {
            ok = false;
            out = (e as Error).message;
          }
          yield { type: "tool", id: c.id, name: c.name, note: ok ? tool.note(arg) : `${tool.note(arg)}: ${out.slice(0, 160)}`, ok, ms: Math.round(performance.now() - t0) };
          results.push({ type: "tool_result", tool_use_id: c.id, content: out, ...(ok ? {} : { is_error: true }) });
        }
        history.push({ role: "user", content: results });
      }
      throw new Error("The agent needed too many steps for this. Ask for something smaller.");
    } catch (e) {
      // leave a history the next question can build on: what was asked, and what reached the person
      history.length = kept;
      if (said) history.push({ role: "user", content: text }, { role: "assistant", content: `${said}\n\n(The person stopped the answer here.)` });
      if (signal.aborted) return;
      if (e instanceof Anthropic.AuthenticationError) throw new Error("The owner's API key was refused.");
      if (e instanceof Anthropic.RateLimitError) throw new Error("The model is busy. Try again in a minute.");
      throw e;
    }
  }
}
