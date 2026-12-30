/** Claude with tools, on the owner's own paid API key. Text and tool calls stream; an abort stops the bill. */
import { randomUUID } from "node:crypto";
import Anthropic from "@anthropic-ai/sdk";
import type { RunEvent } from "./agents.js";
import { Pipe } from "./pipe.js";
import { lock, readJson, writeJson } from "./files.js";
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

/** The most this request can cost. A token is at least one byte, and nothing is read back from a cache it didn't pay for. */
export function mostUsd(model: string, bytes: number, maxTokens: number): number {
  return costUsd(model, { input_tokens: 0, cache_creation_input_tokens: bytes, cache_read_input_tokens: 0, output_tokens: maxTokens });
}

interface SpendBook {
  day: string;
  usd: number;
  /** Calls on their way, each at the most it can cost, and which program made it. */
  open: Record<string, { most: number; by: string }>;
}
const today = () => new Date().toISOString().slice(0, 10);
/**
 * What the key has cost today, for everything that uses this folder: all agents, and any other program beside them. A
 * stranger's questions must not run up the owner's bill, so the most a call can cost is set aside, on disk, before the
 * call is made. Calls that run at the same time can't pass the limit together, and one that was open when its program
 * stopped counts in full.
 */
export class Spend {
  readonly dailyUsd: number;
  constructor(
    private readonly file: string,
    dailyUsd: number | string = process.env.JARI_DAILY_USD || 1,
    /** A name of its own for each program that shares the file. */
    private readonly by = "agents",
  ) {
    this.dailyUsd = Number(dailyUsd);
    if (!Number.isFinite(this.dailyUsd) || this.dailyUsd < 0) throw new Error(`JARI_DAILY_USD is an amount in dollars, like 2. It is "${dailyUsd}"`);
    this.change((b) => {
      for (const [id, h] of Object.entries(b.open))
        if (h.by === by) {
          b.usd += h.most;
          delete b.open[id];
        }
    });
  }
  /** At midnight UTC the day starts at zero; calls still on their way count for the new day. */
  private read(): SpendBook {
    const b = readJson<SpendBook>(this.file) ?? { day: today(), usd: 0, open: {} };
    return b.day === today() ? { ...b, open: b.open ?? {} } : { day: today(), usd: 0, open: b.open ?? {} };
  }
  private change<T>(f: (b: SpendBook) => T): T {
    const unlock = lock(`${this.file}.lock`);
    try {
      const b = this.read();
      const out = f(b);
      writeJson(this.file, b);
      return out;
    } finally {
      unlock();
    }
  }
  private free = (b: SpendBook) => Math.max(0, this.dailyUsd - b.usd - Object.values(b.open).reduce((x, y) => x + y.most, 0));
  get usd() {
    return this.read().usd;
  }
  get left() {
    return this.free(this.read());
  }
  /** Sets `most` dollars aside. Null when that doesn't fit today. Settle it with what the call did cost, or with nothing when nobody can tell. */
  hold(most: number): ((cost?: number) => void) | null {
    const id = randomUUID();
    const fits = this.change((b) => {
      if (!(most <= this.free(b))) return false;
      b.open[id] = { most, by: this.by };
      return true;
    });
    if (!fits) return null;
    return (cost = most) =>
      this.change((b) => {
        if (!b.open[id]) return;
        delete b.open[id];
        b.usd += Math.min(cost, most);
      });
  }
}

/** The day's limit is used up. The page says this, and nobody is asked for money. */
export const SPENT = "It reached its owner's limit for today";
const MAX_TOKENS = 6000;
/** What the API adds around a request, in tokens: its own words about tools, and the shape of the messages. */
const AROUND = 1500;
/** A talk is let go from its oldest question once it is this long, and one answer can't read more than this. */
const TALK_BYTES = 120_000;
const READ_BYTES = 400_000;
const size = (x: unknown) => Buffer.byteLength(JSON.stringify(x));

/** Drops the oldest questions of a talk, each with everything that came of it, so tool calls keep their results. */
export function trimTalk(history: Anthropic.MessageParam[], max = TALK_BYTES) {
  while (history.length && size(history) > max) {
    const next = history.findIndex((m, i) => i > 0 && m.role === "user" && typeof m.content === "string");
    history.splice(0, next < 0 ? history.length : next);
  }
}
/** The API turned it down before any work, or the request never left this computer: that costs nothing. */
const neverSent = (e: unknown) => (e instanceof Anthropic.APIError && (e.status ?? 0) >= 400 && (e.status ?? 0) < 500) || busy(e) || /ECONNREFUSED|ENOTFOUND|EAI_AGAIN/.test(String((e as { cause?: { code?: string } })?.cause?.code));
/** Worth another try in a second: too many requests, or the API is overloaded. */
const busy = (e: unknown) => e instanceof Anthropic.APIError && (e.status === 429 || e.status === 529);
const MAX_TURNS = 8;

export class Claude {
  private client: Anthropic | null = null;
  constructor(readonly spend: Spend) {}
  get ready() {
    return Boolean(process.env.ANTHROPIC_API_KEY);
  }
  /** Whether a question of `chars` characters still fits today. */
  room(model: string, chars: number) {
    return this.spend.left >= mostUsd(model, chars + AROUND, MAX_TOKENS);
  }

  /** One question and one answer in a fixed form, with no tools and nothing remembered. Returns its text. */
  async ask(model: string, system: string, content: string, format: Anthropic.OutputConfig["format"], maxTokens = 3000): Promise<string> {
    const request = { model, max_tokens: maxTokens, system, output_config: { effort: "low" as const, format }, messages: [{ role: "user" as const, content }] };
    const settle = this.spend.hold(mostUsd(model, size(request) + AROUND, maxTokens));
    if (!settle) throw new Error(SPENT);
    this.client ??= new Anthropic({ maxRetries: 0, timeout: 120_000 });
    let cost: number | undefined; // undefined counts as the most it can cost
    try {
      const m = await this.client.messages.create(request);
      cost = costUsd(model, m.usage);
      if (m.stop_reason !== "end_turn") throw new Error(`the model gave no answer (${m.stop_reason})`);
      return m.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
    } catch (e) {
      if (neverSent(e)) cost = 0;
      if (e instanceof Anthropic.AuthenticationError) throw new Error("the owner's API key was refused");
      throw e;
    } finally {
      settle(cost);
    }
  }

  /** One call, streamed. What it can cost at most is set aside before it is made. */
  private async *call(request: Anthropic.MessageStreamParams, bytes: number, signal: AbortSignal, out: { said: string }): AsyncGenerator<RunEvent, Anthropic.Message> {
    const model = request.model as string;
    for (let tries = 0; ; tries++) {
      const settle = this.spend.hold(mostUsd(model, bytes, MAX_TOKENS));
      if (!settle) throw new Error(`${SPENT}.`);
      const pipe = new Pipe<string>();
      const stream = this.client!.messages.stream(request, { signal });
      stream.on("text", (d) => pipe.push(d));
      const final = stream.finalMessage().then(
        (m) => (settle(costUsd(model, m.usage)), pipe.end(), m),
        (e) => {
          // cut short: what it read is known, what it wrote is only told at the end, so that counts in full
          const read = stream.currentMessage?.usage;
          if (read) settle(costUsd(model, { ...read, output_tokens: MAX_TOKENS }));
          else settle(neverSent(e) ? 0 : undefined);
          pipe.end(e);
          return null;
        },
      );
      let any = false;
      try {
        for await (const d of pipe) {
          // two turns of text are two paragraphs
          const delta = !any && out.said && !/\s$/.test(out.said) ? `\n\n${d}` : d;
          any = true;
          out.said += delta;
          yield { type: "text", delta };
        }
        return (await final)!;
      } catch (e) {
        await final;
        if (any || tries >= 2 || signal.aborted || !busy(e)) throw e;
        await new Promise((r) => setTimeout(r, 1000 * 2 ** tries));
      }
    }
  }

  /** `history` grows only at its end, so earlier thinking blocks stay valid. */
  async *run(model: string, system: string, tools: Tool[], history: Anthropic.MessageParam[], text: string, job: Job): AsyncGenerator<RunEvent> {
    const { signal } = job;
    // every try is a call of its own, set aside and settled like any other
    this.client ??= new Anthropic({ maxRetries: 0, timeout: 120_000 });
    trimTalk(history);
    const kept = history.length;
    const out = { said: "" };
    history.push({ role: "user", content: text });
    try {
      for (let turn = 0; turn < MAX_TURNS; turn++) {
        const request = {
          model,
          max_tokens: MAX_TOKENS,
          system,
          output_config: { effort: "low" as const },
          tools: tools.map((t) => ({
            name: t.name,
            description: t.description,
            eager_input_streaming: true,
            input_schema: { type: "object" as const, properties: t.schema?.properties ?? { [t.arg.name]: { type: "string", description: t.arg.description } }, required: [t.arg.name] },
          })),
          messages: history,
        };
        const bytes = size(request) + AROUND;
        if (bytes > READ_BYTES) throw new Error("That is too much to read for one answer. Ask for something smaller.");
        const msg = yield* this.call(request, bytes, signal, out);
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
      if (out.said) history.push({ role: "user", content: text }, { role: "assistant", content: `${out.said}\n\n(The person stopped the answer here.)` });
      if (signal.aborted) return;
      if (e instanceof Anthropic.AuthenticationError) throw new Error("The owner's API key was refused.");
      if (e instanceof Anthropic.RateLimitError) throw new Error("The model is busy. Try again in a minute.");
      throw e;
    }
  }
}
