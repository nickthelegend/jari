/** Claude with tools, on the owner's own paid API key. Text and tool calls stream; an abort stops the bill. */
import Anthropic from "@anthropic-ai/sdk";
import type { RunEvent } from "./agents.js";
import { Pipe } from "./pipe.js";
import { readJson, writeJson } from "./files.js";
import { useTool, type Job, type Tool } from "./tools.js";

interface Price {
  input: number;
  cacheWrite: number;
  cacheRead: number;
  output: number;
}
/** Dollars per million tokens (platform.claude.com, 22 Dec 2026). A model without a price here can't be used: its cost couldn't be capped. */
export const CLAUDE: Record<string, { name: string; price: Price; over100k?: Price }> = {
  "claude-haiku-5-5": { name: "Claude Haiku 5.5", price: { input: 0.1, cacheWrite: 0.125, cacheRead: 0.01, output: 0.5 }, over100k: { input: 0.5, cacheWrite: 0.625, cacheRead: 0.05, output: 2.5 } },
  "claude-sonnet-5-6": { name: "Claude Sonnet 5.6", price: { input: 2, cacheWrite: 2.5, cacheRead: 0.1, output: 10 } },
  "claude-opus-5-6": { name: "Claude Opus 5.6", price: { input: 4, cacheWrite: 5, cacheRead: 0.2, output: 20 } },
};
export function costUsd(model: string, u: Pick<Anthropic.Usage, "input_tokens" | "output_tokens" | "cache_creation_input_tokens" | "cache_read_input_tokens">): number {
  const wrote = u.cache_creation_input_tokens ?? 0;
  const read = u.cache_read_input_tokens ?? 0;
  const m = CLAUDE[model];
  const p = u.input_tokens + wrote + read > 100_000 && m.over100k ? m.over100k : m.price;
  return (u.input_tokens * p.input + wrote * p.cacheWrite + read * p.cacheRead + u.output_tokens * p.output) / 1e6;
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
  add(model: string, u: Anthropic.Usage) {
    writeJson(this.file, { day: this.today(), usd: this.usd + costUsd(model, u) });
  }
  get over() {
    return this.usd >= this.dailyUsd;
  }
}

const MAX_TURNS = 8;

export class Claude {
  private client: Anthropic | null = null;
  constructor(readonly spend: Spend) {}
  get ready() {
    return Boolean(process.env.ANTHROPIC_API_KEY);
  }

  /** `history` grows only at its end, so earlier thinking blocks stay valid. */
  async *run(model: string, system: string, tools: Tool[], history: Anthropic.MessageParam[], text: string, job: Job): AsyncGenerator<RunEvent> {
    const { signal } = job;
    this.client ??= new Anthropic({ maxRetries: 2, timeout: 120_000 });
    const kept = history.length;
    let said = "";
    history.push({ role: "user", content: text });
    try {
      for (let turn = 0; turn < MAX_TURNS; turn++) {
        const pipe = new Pipe<string>();
        const stream = this.client.messages.stream(
          {
            model,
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
            if (usage) this.spend.add(model, usage);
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
        this.spend.add(model, msg.usage);
        if (msg.stop_reason === "refusal") throw new Error("The model declined this question.");
        history.push({ role: "assistant", content: msg.content });
        const calls = msg.content.filter((b): b is Anthropic.ToolUseBlock => b.type === "tool_use");
        if (msg.stop_reason !== "tool_use") {
          if (calls.length) throw new Error("The model ran out of room in the middle of a step. Ask for something shorter.");
          return;
        }
        const results: Anthropic.ToolResultBlockParam[] = [];
        for (const c of calls) {
          const r = yield* useTool(tools, { id: c.id, name: c.name, input: c.input }, job);
          results.push({ type: "tool_result", tool_use_id: c.id, content: r.text, ...(r.ok ? {} : { is_error: true }) });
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
