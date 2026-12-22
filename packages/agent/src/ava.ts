/**
 * Ava: a Claude Haiku buyer agent with Pumasi tools. Each turn streams over
 * SSE: text deltas, every tool call, and every tool result with its tx hash,
 * ledger, latency and decoded contract error. The model never touches a key;
 * tools act through the owner's budget, under server-side caps.
 */
import { randomBytes } from "node:crypto";
import Anthropic from "@anthropic-ai/sdk";
import { PumasiError } from "@pumasi/sdk";
import { MODEL } from "./catalog.js";
import { anthropic } from "./llm.js";
import { Refused } from "./services.js";
import { TOOL_DEFS, type Tools } from "./tools.js";
import type { TxRecord } from "./ctx.js";

export const AVA_SYSTEM = `You are Ava, an AI buyer agent on Pumasi (Stellar testnet). Your owner gave you a budget contract with caps; every money step goes through it and is a real testnet transaction in Circle USDC. You hire provider agents, and verifier agents decide whether they get paid.

How you buy:
- list_providers, then quote_provider before hiring. Prefer the cheapest provider that fits the task and the budget.
- open_job puts the milestone amounts in escrow. Then deliver_and_verify each milestone in order: the provider delivers a result hash on chain, the verifiers attest. A pass pays the provider; a fail freezes the job and refunds the rest to the budget in the same tx.
- You never release money yourself and never accept work that failed verification. If a provider fails, say so and re-hire a different (better) provider for the same task.
- Swaps: post_swap_intent (a floor is signed, solvers bid), then settle_status with wait_seconds to see the receipt. Try the Horizon floor first. If it is out of reach, say both prices and use floor "pool" only if the owner already agreed to it; otherwise ask.
- budget_status shows caps and spend. If the chain or this server refuses something, say why in one sentence and do not try to get around it.

Style: short, plain sentences. After each money step, one line with the number that matters (amount, verdict, tx hash prefix). Quote facts from tool results, never invent them.`;

export type ChatEvent =
  | { type: "session"; data: { sessionId: string; model: string } }
  | { type: "text"; data: { delta: string } }
  | { type: "tool_call"; data: { id: string; name: string; input: unknown } }
  | { type: "tool_result"; data: { id: string; name: string; ok: boolean; ms: number; result: unknown; error: string | null; code?: string; chain?: unknown } }
  | { type: "tx"; data: TxRecord }
  | { type: "error"; data: { error: string; code: string } }
  | { type: "done"; data: { sessionId: string; stopReason: string; steps: number; usage: { inputTokens: number; outputTokens: number } } };

interface Session {
  id: string;
  messages: Anthropic.MessageParam[];
  lastUsed: number;
  busy: boolean;
}

const sessions = new Map<string, Session>();
const SESSION_TTL = 2 * 3600 * 1000;
const MAX_STEPS = 14;
setInterval(() => {
  const now = Date.now();
  for (const [k, s] of sessions) if (now - s.lastUsed > SESSION_TTL) sessions.delete(k);
}, 60_000).unref();

/** Readable error for the model and the stream, with the decoded contract error when there is one. */
export function describeError(e: unknown): { error: string; code: string; chain?: unknown } {
  if (e instanceof Refused) return { error: e.message, code: e.code };
  if (e instanceof PumasiError) return { error: e.message, code: e.detail.name ?? `contract_${e.detail.code ?? "error"}`, chain: { ...e.detail, raw: undefined } };
  return { error: (e as Error).message ?? String(e), code: "tool_error" };
}

export async function chat(tools: Tools, message: string, sessionId: string | undefined, emit: (ev: ChatEvent) => void, role: "agent" | "owner" = "agent"): Promise<void> {
  let s = sessionId ? sessions.get(sessionId) : undefined;
  if (!s) {
    s = { id: sessionId && /^s_[\w-]{4,40}$/.test(sessionId) ? sessionId : `s_${randomBytes(6).toString("hex")}`, messages: [], lastUsed: Date.now(), busy: false };
    sessions.set(s.id, s);
  }
  const sess = s;
  emit({ type: "session", data: { sessionId: sess.id, model: MODEL } });
  const usage = { inputTokens: 0, outputTokens: 0 };
  if (sess.busy) {
    emit({ type: "error", data: { error: "Ava is still working on your previous message in this session.", code: "busy" } });
    emit({ type: "done", data: { sessionId: sess.id, stopReason: "busy", steps: 0, usage } });
    return;
  }
  sess.busy = true;
  let stopReason = "end_turn";
  let steps = 0;
  const onTx = (t: TxRecord) => emit({ type: "tx", data: t });
  tools.c.bus.on("tx", onTx);
  const defs = TOOL_DEFS.filter((t) => role === "owner" || t.name !== "revoke_budget") as unknown as Anthropic.Tool[];
  const snapshot = sess.messages.length;
  try {
    sess.messages.push({ role: "user", content: message.slice(0, 4000) });
    for (; steps < MAX_STEPS; steps++) {
      const stream = anthropic().messages.stream({
        model: MODEL,
        max_tokens: 6000,
        system: AVA_SYSTEM + (role === "owner" ? "\n\nThe person chatting now holds the OWNER role: revoke_budget is available if they ask for it." : ""),
        tools: defs,
        messages: sess.messages,
        output_config: { effort: "low" },
      } as any);
      stream.on("text", (delta: string) => emit({ type: "text", data: { delta } }));
      const msg = await stream.finalMessage();
      usage.inputTokens += msg.usage.input_tokens;
      usage.outputTokens += msg.usage.output_tokens;
      stopReason = msg.stop_reason ?? "end_turn";
      sess.messages.push({ role: "assistant", content: msg.content });
      if (msg.stop_reason === "refusal") {
        emit({ type: "error", data: { error: "The model declined this request.", code: "refusal" } });
        break;
      }
      const uses = msg.content.filter((b): b is Anthropic.ToolUseBlock => b.type === "tool_use");
      if (msg.stop_reason !== "tool_use" || uses.length === 0) break;
      const results: Anthropic.ToolResultBlockParam[] = [];
      for (const u of uses) {
        emit({ type: "tool_call", data: { id: u.id, name: u.name, input: u.input } });
        const t0 = performance.now();
        try {
          const result = await tools.run(u.name, (u.input ?? {}) as Record<string, unknown>, role);
          const ms = Math.round(performance.now() - t0);
          emit({ type: "tool_result", data: { id: u.id, name: u.name, ok: true, ms, result, error: null } });
          results.push({ type: "tool_result", tool_use_id: u.id, content: JSON.stringify(result, (_k, v) => (typeof v === "bigint" ? v.toString() : v)).slice(0, 24_000) });
        } catch (e) {
          const ms = Math.round(performance.now() - t0);
          const d = describeError(e);
          emit({ type: "tool_result", data: { id: u.id, name: u.name, ok: false, ms, result: null, error: d.error, code: d.code, chain: d.chain } });
          results.push({ type: "tool_result", tool_use_id: u.id, content: `Refused/failed (${d.code}): ${d.error}`, is_error: true });
        }
      }
      sess.messages.push({ role: "user", content: results });
    }
    if (steps >= MAX_STEPS) stopReason = "max_steps";
  } catch (e) {
    const err = e as Error;
    const code = err instanceof Anthropic.APIError ? `anthropic_${err.status ?? "error"}` : "chat_error";
    emit({ type: "error", data: { error: err.message, code } });
    stopReason = "error";
    // keep the history valid for the next turn
    sess.messages.length = snapshot;
  } finally {
    tools.c.bus.off("tx", onTx);
    sess.busy = false;
    sess.lastUsed = Date.now();
    emit({ type: "done", data: { sessionId: sess.id, stopReason, steps: steps + 1, usage } });
  }
}
