/**
 * Claude Haiku for the providers, the quorum rubric and Ava. The key is read
 * from ANTHROPIC_API_KEY (or ANTHROPIC_ENV_FILE) at start and never logged.
 * Every call is small: short prompts, bounded max_tokens, effort low.
 */
import Anthropic from "@anthropic-ai/sdk";
import { MODEL } from "./catalog.js";
import { SetupRequired, loadEnv } from "./config.js";

let client: Anthropic | null = null;

export function anthropic(): Anthropic {
  loadEnv();
  if (!process.env.ANTHROPIC_API_KEY) throw new SetupRequired("ANTHROPIC_API_KEY", "Claude Haiku (providers, rubric, Ava)");
  client ??= new Anthropic({ maxRetries: 2, timeout: 120_000 });
  return client;
}

export interface Usage {
  inputTokens: number;
  outputTokens: number;
}

export interface JsonCallResult<T> {
  data: T;
  ms: number;
  usage: Usage;
  model: string;
}

/** One structured-output call: the reply is JSON matching `schema`. */
export async function jsonCall<T>(o: { system: string; user: string; schema: Record<string, unknown>; maxTokens?: number }): Promise<JsonCallResult<T>> {
  const t0 = performance.now();
  const msg = await anthropic().messages.create({
    model: MODEL,
    max_tokens: o.maxTokens ?? 4000,
    system: o.system,
    messages: [{ role: "user", content: o.user }],
    output_config: { effort: "low", format: { type: "json_schema", schema: o.schema } },
  } as any);
  if (msg.stop_reason === "refusal") throw new Error("the model declined this request");
  if (msg.stop_reason === "max_tokens") throw new Error("the model ran out of output tokens");
  const text = msg.content
    .filter((b): b is Anthropic.TextBlock => b.type === "text")
    .map((b) => b.text)
    .join("");
  let data: T;
  try {
    data = JSON.parse(text) as T;
  } catch {
    throw new Error(`the model returned text that is not JSON: ${text.slice(0, 120)}`);
  }
  return { data, ms: Math.round(performance.now() - t0), usage: { inputTokens: msg.usage.input_tokens, outputTokens: msg.usage.output_tokens }, model: MODEL };
}
