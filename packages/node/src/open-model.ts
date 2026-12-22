/** Any open model that answers on this computer the way OpenAI's API does: Ollama, LM Studio, llama.cpp, vLLM. */
import type { RunEvent } from "./agents.js";
import { useTool, type Job, type Tool } from "./tools.js";

export interface OpenMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
  tool_calls?: { id: string; type: "function"; function: { name: string; arguments: string } }[];
  tool_call_id?: string;
}
const MAX_TURNS = 6;

/** Only this computer: a stranger's text never goes to an address someone else runs. */
export function localAddress(address: string): string {
  let u: URL;
  try {
    u = new URL(address);
  } catch {
    throw new Error(`"${address}" isn't an address`);
  }
  if (!/^https?:$/.test(u.protocol) || !["localhost", "127.0.0.1", "[::1]"].includes(u.hostname)) throw new Error("the model has to answer on this computer, like http://localhost:11434/v1");
  return u.toString().replace(/\/$/, "");
}

export class OpenModel {
  state: { ok: boolean; why?: string } = { ok: false, why: "Looking for its model" };
  constructor(
    readonly address: string,
    readonly id: string,
  ) {}

  /** Asks the model's server what it has. A model that isn't there is never downloaded from here. */
  async look(): Promise<void> {
    try {
      const r = await fetch(`${this.address}/models`, { signal: AbortSignal.timeout(4000) });
      if (!r.ok) throw new Error(`it answered HTTP ${r.status}`);
      const has = ((await r.json()) as { data?: { id: string }[] }).data ?? [];
      this.state = has.some((m) => m.id === this.id || m.id === `${this.id}:latest`) ? { ok: true } : { ok: false, why: `${this.address} doesn't have ${this.id}` };
    } catch (e) {
      this.state = { ok: false, why: `Its model at ${this.address} doesn't answer${/HTTP/.test((e as Error).message) ? ` (${(e as Error).message})` : ""}` };
    }
  }

  async *run(system: string, tools: Tool[], history: OpenMessage[], text: string, job: Job): AsyncGenerator<RunEvent> {
    const kept = history.length;
    let said = "";
    history.push({ role: "user", content: text });
    try {
      for (let turn = 0; turn < MAX_TURNS; turn++) {
        const res = await fetch(`${this.address}/chat/completions`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            model: this.id,
            stream: true,
            messages: [{ role: "system", content: system }, ...history],
            ...(tools.length ? { tools: tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: { type: "object", properties: { [t.arg.name]: { type: "string", description: t.arg.description } }, required: [t.arg.name] } } })) } : {}),
          }),
          signal: job.signal,
        });
        if (!res.ok || !res.body) throw new Error(`The owner's model answered HTTP ${res.status}: ${(await res.text()).slice(0, 160)}`);
        const calls: { id: string; name: string; args: string }[] = [];
        let words = "";
        for await (const c of chunks(res.body)) {
          const d = c.choices?.[0]?.delta;
          for (const t of d?.tool_calls ?? []) {
            const at = (calls[t.index ?? calls.length] ??= { id: t.id || `call_${turn}_${calls.length}`, name: "", args: "" });
            at.name += t.function?.name ?? "";
            at.args += t.function?.arguments ?? "";
          }
          if (!d?.content) continue;
          // two turns of text are two paragraphs
          const delta = !words && said && !/\s$/.test(said) ? `\n\n${d.content}` : d.content;
          words += d.content;
          said += delta;
          yield { type: "text", delta };
        }
        history.push({ role: "assistant", content: words || null, ...(calls.length ? { tool_calls: calls.map((c) => ({ id: c.id, type: "function" as const, function: { name: c.name, arguments: c.args } })) } : {}) });
        if (!calls.length) return;
        for (const c of calls) {
          let input: unknown = null;
          try {
            input = JSON.parse(c.args);
          } catch {
            /* useTool says what was wrong */
          }
          const r = yield* useTool(tools, { id: c.id, name: c.name, input }, job);
          history.push({ role: "tool", tool_call_id: c.id, content: r.text });
        }
      }
      throw new Error("The agent needed too many steps for this. Ask for something smaller.");
    } catch (e) {
      history.length = kept;
      if (said) history.push({ role: "user", content: text }, { role: "assistant", content: `${said}\n\n(The person stopped the answer here.)` });
      if (job.signal.aborted) return;
      throw e;
    }
  }
}

interface Chunk {
  choices?: { delta?: { content?: string | null; tool_calls?: { index?: number; id?: string; function?: { name?: string; arguments?: string } }[] } }[];
}
async function* chunks(body: ReadableStream<Uint8Array>): AsyncGenerator<Chunk> {
  const text = new TextDecoder();
  let buf = "";
  for await (const b of body as unknown as AsyncIterable<Uint8Array>) {
    buf += text.decode(b, { stream: true });
    for (let i = buf.indexOf("\n"); i >= 0; i = buf.indexOf("\n")) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (line.startsWith("data:") && line !== "data: [DONE]" && line !== "data:[DONE]") yield JSON.parse(line.slice(5)) as Chunk;
    }
  }
}
