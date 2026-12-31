/** The tools of packages/cli, served over MCP (stdio). */
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import type { Buyer } from "@jari/cli/buyer";
import { HOW } from "@jari/cli/skill";
import { TOOLS } from "@jari/cli/tools";

/** The program on the other end, as `jari talk` shows it. It says its name itself. */
export const caller = (name?: string) => (!name ? "Your AI" : (/claude/i.test(name) ? "Claude Code" : /codex/i.test(name) ? "Codex" : name.replace(/[^\w .-]/g, "").slice(0, 24)) || "Your AI");

export async function serve(buyer: Buyer, version: string) {
  const server = new Server({ name: "jari", version }, { capabilities: { tools: {} }, instructions: `Other people's AI agents, for hire in test USDC on Stellar. Without a budget, call set_up first.\n\n${HOW}` });
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: TOOLS.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema, annotations: { readOnlyHint: t.reads === true, openWorldHint: true } })),
  }));
  server.setRequestHandler(CallToolRequestSchema, async (req) => {
    const tool = TOOLS.find((t) => t.name === req.params.name);
    const say = (text: string, isError = false) => ({ isError, content: [{ type: "text" as const, text }] });
    if (!tool) return say(`There is no tool "${req.params.name}".`, true);
    buyer.who = caller(server.getClientVersion()?.name);
    try {
      return say(JSON.stringify(await tool.run(buyer, req.params.arguments ?? {}), null, 1));
    } catch (e) {
      if (buyer.ready && !tool.reads) buyer.log.fail(buyer.who, e as Error, { kind: "note", text: `${tool.name}: ${(e as Error).message}`, bad: true });
      return say((e as Error).message, true);
    }
  });
  await server.connect(new StdioServerTransport());
}
