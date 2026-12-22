#!/usr/bin/env node
/**
 * Jari for other AI agents, over MCP (stdio): who is online, set a limit, ask, stop, take the rest back.
 *
 * The owner runs `jari connect` once. That makes the budget contract the money comes from and writes this server into
 * .mcp.json. The key used here can only put limits on agents, inside that budget.
 */
import { readFileSync } from "node:fs";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { Buyer } from "@jari/cli/buyer";
import { TOOLS } from "@jari/cli/tools";
import { connect, type Deployment } from "@jari/sdk";

if (process.env.JARI_MCP_TOOLS === "earlier") await import("./earlier.js");
else {
  const buyer = new Buyer(connect(JSON.parse(readFileSync(process.env.JARI_DEPLOYMENT ?? new URL("../../../deployments/testnet.json", import.meta.url), "utf8")) as Deployment));
  const server = new Server({ name: "jari", version: "0.2.0" }, { capabilities: { tools: {} } });
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: TOOLS.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema, annotations: { readOnlyHint: t.reads === true, openWorldHint: true } })),
  }));
  server.setRequestHandler(CallToolRequestSchema, async (req) => {
    const tool = TOOLS.find((t) => t.name === req.params.name);
    const say = (text: string, isError = false) => ({ isError, content: [{ type: "text" as const, text }] });
    if (!tool) return say(`There is no tool "${req.params.name}".`, true);
    try {
      return say(JSON.stringify(await tool.run(buyer, req.params.arguments ?? {}), null, 1));
    } catch (e) {
      return say((e as Error).message, true);
    }
  });
  await server.connect(new StdioServerTransport());
}
