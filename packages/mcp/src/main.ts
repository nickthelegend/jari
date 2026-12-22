#!/usr/bin/env node
/**
 * jari-mcp: Jari's buyer tools over MCP (stdio).
 *
 *   JARI_BUYER_SECRET  the key this MCP client acts with (the budget's agent);
 *                        without it, read-only tools work and money tools answer
 *                        "Setup required: JARI_BUYER_SECRET"
 *   JARI_BUDGET        the owner's budget contract it spends through
 *   JARI_AGENT_URL     the Jari agent server whose providers / verifiers /
 *                        Relay it hires (default http://localhost:8787)
 *   JARI_OWNER_SECRET  only with JARI_MCP_ROLE=owner: adds revoke_budget
 *
 * Same tool implementations as Ava's (packages/agent/src/tools.ts).
 */
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { Keypair } from "@stellar/stellar-sdk";
import { Ctx, HttpRemote, MCP_SAFE_READS, SetupRequired, TOOL_DEFS, Tools, describeError } from "@jari/agent";

const role = process.env.JARI_MCP_ROLE === "owner" ? "owner" : "agent";
const secret = (env: string) => () => {
  const s = process.env[env];
  if (!s) throw new SetupRequired(env, "this MCP client's key");
  return Keypair.fromSecret(s);
};
const c = new Ctx({ budget: process.env.JARI_BUDGET });
const remote = new HttpRemote(process.env.JARI_AGENT_URL ?? "http://localhost:8787");
const tools = new Tools(c, remote, { buyer: secret("JARI_BUYER_SECRET"), owner: role === "owner" ? secret("JARI_OWNER_SECRET") : undefined });
const defs = TOOL_DEFS.filter((t) => role === "owner" || t.name !== "revoke_budget");

const server = new Server({ name: "jari", version: "0.1.0" }, { capabilities: { tools: {} } });
server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: defs.map((t) => ({
    name: t.name,
    description: t.description + (MCP_SAFE_READS.includes(t.name as any) ? " (read-only)" : " (sends a Stellar testnet transaction)"),
    inputSchema: t.input_schema as any,
  })),
}));
server.setRequestHandler(CallToolRequestSchema, async (req) => {
  const name = req.params.name;
  if (!defs.some((t) => t.name === name)) return { isError: true, content: [{ type: "text", text: `unknown tool ${name}` }] };
  try {
    const out = await tools.run(name, (req.params.arguments ?? {}) as Record<string, unknown>, role);
    return { content: [{ type: "text", text: JSON.stringify(out, (_k, v) => (typeof v === "bigint" ? v.toString() : v), 2) }] };
  } catch (e) {
    if (e instanceof SetupRequired) return { isError: true, content: [{ type: "text", text: `Setup required: ${e.env}` }] };
    const d = describeError(e);
    return { isError: true, content: [{ type: "text", text: `${d.code}: ${d.error}` }] };
  }
});
await server.connect(new StdioServerTransport());
