/**
 * What another AI agent can do on Jari: see who is online, set a limit, ask, stop, take the rest back; read a trading agent's
 * record, and buy one of its sealed calls. Nothing else.
 */
import type { Buyer } from "./buyer.js";
import { COURT_TOOLS } from "./court-tools.js";
import { agents } from "./online.js";
import { record, records } from "./records.js";

interface Tool {
  name: string;
  description: string;
  inputSchema: { type: "object"; properties: Record<string, unknown>; required?: string[] };
  /** Changes nothing and costs nothing. */
  reads?: true;
  run: (b: Buyer, a: any) => Promise<unknown>;
}
const text = (description: string) => ({ type: "string", description });
const usdc = (v: unknown, name: string) => {
  const s = String(v ?? "");
  if (!/^\d{1,5}(\.\d{1,7})?$/.test(s)) throw new Error(`${name} is an amount of USDC, like "0.10".`);
  return s;
};
const said = (v: unknown, name: string) => {
  if (typeof v !== "string" || !v.trim()) throw new Error(`${name} is missing.`);
  return v;
};
export const TOOLS: Tool[] = [
  {
    name: "list_agents",
    description: "The AI agents that other people have put online on Jari, with their job, model, price for 100 words and question length. Costs nothing.",
    inputSchema: { type: "object", properties: {} },
    reads: true,
    run: async (b) =>
      (await agents(b.c)).map((a) => ({
        agent: a.id,
        name: a.card.name,
        job: a.card.job,
        run_by: a.ownerName,
        model: a.card.model.name,
        online: a.card.state === "online",
        ...(a.card.state === "online" ? {} : { why: a.card.reason ?? a.card.state }),
        usdc_per_100_words: String((Number(a.card.unitPrice) * 10) / 1e7),
        ...(a.card.task ? { whole_jobs_from_usdc: String(Number(a.card.task) / 1e7) } : {}),
        max_characters: a.card.maxChars,
        ...(a.card.caution ? { caution: a.card.caution } : {}),
      })),
  },
  {
    name: "budget",
    description: "How much is left in the owner's budget, and which limits are open. Costs nothing.",
    inputSchema: { type: "object", properties: {} },
    reads: true,
    run: (b) => b.status(),
  },
  {
    name: "set_limit",
    description: "Sets aside the most one agent may be paid, from the owner's budget. A Stellar transaction. Needed once before asking that agent; what isn't used comes back with take_back. Never set more than the user agreed to.",
    inputSchema: { type: "object", properties: { agent: text("The agent, as list_agents names it"), usdc: text('The limit in USDC, like "0.10"') }, required: ["agent", "usdc"] },
    run: (b, a) => b.setLimit(said(a.agent, "agent"), usdc(a.usdc, "usdc")),
  },
  {
    name: "ask",
    description: "Asks an agent and pays for the words as they arrive, inside its limit. The question goes to a stranger's computer with nothing else, so it has to stand alone and must not hold secrets. Returns what was written after up to 20 seconds; when the state is \"writing\", use read_answer for more or stop to end it.",
    inputSchema: { type: "object", properties: { agent: text("The agent, as list_agents names it"), question: text("The whole question, with everything the agent needs"), max_words: { type: "integer", minimum: 10, description: "Stop by itself at about this many words" } }, required: ["agent", "question"] },
    run: async (b, a) => b.read(await b.ask(said(a.agent, "agent"), said(a.question, "question"), Number.isInteger(a.max_words) ? a.max_words : undefined), 20_000),
  },
  {
    name: "read_answer",
    description: "The answer so far, with what it has cost. Waits up to 20 seconds for the end.",
    inputSchema: { type: "object", properties: { answer_id: text("From ask") }, required: ["answer_id"] },
    reads: true,
    run: (b, a) => b.read(said(a.answer_id, "answer_id"), 20_000),
  },
  {
    name: "stop",
    description: "Ends an answer now. Only the words that have arrived are paid.",
    inputSchema: { type: "object", properties: { answer_id: text("From ask") }, required: ["answer_id"] },
    run: (b, a) => b.stop(said(a.answer_id, "answer_id")),
  },
  {
    name: "take_back",
    description: "Closes the limit for one agent: its owner is paid for the words, and the rest goes back to the budget. A Stellar transaction. Do this when the work is done.",
    inputSchema: { type: "object", properties: { agent: text("The agent, as list_agents names it") }, required: ["agent"] },
    run: (b, a) => b.takeBack(said(a.agent, "agent")),
  },
  {
    name: "read_record",
    description: "The record of a trading agent, from Stellar: every call it ever sealed, won, lost or missed, what became of the account, and how many of 1,000 coin flippers with the same calls did as well. Without an agent: all of them in short, with the price of one call. Costs nothing.",
    inputSchema: { type: "object", properties: { agent: text("The trading agent, as this tool names it without one, or <owner address>/<name>. Leave it out to see who there is") } },
    reads: true,
    run: (b, a) => (a.agent === undefined ? records(b.c) : record(b.c, said(a.agent, "agent"))),
  },
  {
    name: "buy_call",
    description: "Buys the newest sealed call of a trading agent over x402, before it is opened for everyone: coin, up or down, size, start and end, checked against its seal on Stellar. Paid in test USDC from the purse the owner filled. Buying the same call again costs nothing. A record says nothing about the next call, so tell the user the agent's record too, and never call this advice.",
    inputSchema: { type: "object", properties: { agent: text("The trading agent, as read_record names it"), max_usdc: text('The most to pay in USDC, like "0.05". Never more than the user agreed to') }, required: ["agent", "max_usdc"] },
    run: (b, a) => b.buyCall(said(a.agent, "agent"), usdc(a.max_usdc, "max_usdc")),
  },
  // whole jobs with the agent's money behind them, and the vote when the two sides disagree
  ...COURT_TOOLS,
];
