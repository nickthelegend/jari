/**
 * Live: start the built MCP server over stdio, list its tools, and call two
 * read-only ones against Stellar testnet. No key is given, so a money tool
 * must answer "Setup required: PUMASI_BUYER_SECRET".
 */
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const main = resolve(fileURLToPath(new URL("..", import.meta.url)), "dist/main.js");
const env: Record<string, string> = { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "" };
let client: Client;

beforeAll(async () => {
  client = new Client({ name: "pumasi-mcp-test", version: "0.0.0" });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [main], env }));
}, 30_000);
afterAll(async () => {
  await client?.close();
});

describe("pumasi MCP server", () => {
  it("lists the buyer tools (no revoke without the owner role)", async () => {
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name).sort();
    expect(names).toEqual(
      ["budget_status", "call_provider", "call_via_channel", "deliver_and_verify", "job_status", "list_bids", "list_plans", "list_providers", "open_channel", "open_job", "post_swap_intent", "quote_provider", "settle_status", "subscribe"].sort(),
    );
    expect(names).not.toContain("revoke_budget");
  });

  it("list_providers reads the registry on testnet", async () => {
    const r: any = await client.callTool({ name: "list_providers", arguments: {} });
    expect(r.isError).toBeFalsy();
    const out = JSON.parse(r.content[0].text);
    const names = out.providers.map((p: any) => p.name);
    expect(names).toEqual(expect.arrayContaining(["Scout", "Coda", "Hazy"]));
    for (const p of out.providers.filter((x: any) => x.runByTeam)) expect(p.address).toMatch(/^G[A-Z2-7]{55}$/);
    expect(out.setupRequired.map((x: any) => x.env)).toEqual(["OPENAI_API_KEY", "OPENROUTER_API_KEY"]);
  }, 60_000);

  it("list_plans reads the market on testnet", async () => {
    const r: any = await client.callTool({ name: "list_plans", arguments: {} });
    expect(r.isError).toBeFalsy();
    const out = JSON.parse(r.content[0].text);
    expect(Array.isArray(out.plans)).toBe(true);
    expect(out.plans.some((p: any) => p.provider === "Scout" && p.resale === true)).toBe(true);
  }, 60_000);

  it("a money tool without a key says Setup required", async () => {
    const r: any = await client.callTool({ name: "post_swap_intent", arguments: { amount_usdc: 0.1 } });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toBe("Setup required: PUMASI_BUYER_SECRET");
  }, 60_000);
});
