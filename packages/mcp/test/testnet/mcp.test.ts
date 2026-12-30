/**
 * Live: start the built MCP server over stdio as a client does, and read Stellar testnet through it. Nothing here has a
 * budget, so nothing can pay; `pnpm record:command` is the run that does, from Claude Code.
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const main = resolve(fileURLToPath(new URL("../..", import.meta.url)), "dist/main.js");
// port 1: agents that run on this computer, with the same names, aren't in the way
const env: Record<string, string> = { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", JARI_NODE_PORT: "1", JARI_LOCAL_DIR: mkdtempSync(join(tmpdir(), "jari-mcp-")) };
const start = async (more: Record<string, string> = {}) => {
  const c = new Client({ name: "jari-mcp-test", version: "0.0.0" });
  await c.connect(new StdioClientTransport({ command: process.execPath, args: [main], env: { ...env, ...more } }));
  return c;
};

describe("jari for other AI agents", () => {
  let client: Client;
  beforeAll(async () => void (client = await start()), 30_000);
  afterAll(async () => client?.close());
  const call = async (name: string, args: Record<string, unknown> = {}) => (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: { text: string }[] };

  it("can list, limit, ask, stop and take back, and has no tool that subscribes, withdraws or pays anyone else", async () => {
    expect((await client.listTools()).tools.map((t) => t.name)).toEqual(["check_agent", "my_rules", "waiting_requests", "set_rules", "approve_request", "reject_request", "pause", "close", "hire", "ask_owner", "set_up", "find_agents", "budget", "set_limit", "ask", "run_program", "read_answer", "stop", "take_back", "give_work", "read_work", "stop_work", "read_record", "buy_call", "hire_with_stake", "job_status", "accept_work", "claw_back"]);
  });
  it("checks a display name and refuses an owner decision in the agent session", async () => {
    const r = await call("check_agent", { agent: "cOdE reviewer" });
    expect(JSON.parse(r.content[0].text)).toMatchObject({ agent: "reviewer", owner: expect.stringMatching(/^G/), name: "Code reviewer",
      customers: expect.any(Number), biggest_share_pct: expect.any(Number), complete: expect.any(Boolean),
      details: expect.arrayContaining([expect.objectContaining({ evidence: expect.any(Array) })]),
      customer_note: expect.stringContaining("No link found doesn't prove two people."),
    });
    expect(await call("approve_request", { request: "1", owner: true })).toMatchObject({ isError: true });
  },60000);
  it("finds who fits, among everybody in the registry whose server answers", async () => {
    const all = JSON.parse((await call("find_agents")).content[0].text) as { agent: string; owner: string; hire_with: string; record?: { calls: number } }[];
    const fits = JSON.parse((await call("find_agents", { for: "somebody to check my code" })).content[0].text) as { agent: string; fits: string[] }[];
    expect(fits[0]).toMatchObject({ agent: "reviewer", fits: ["code"], usdc_per_100_words: expect.stringMatching(/^0\.\d+$/) });
    expect(fits.length).toBeLessThan(all.length);
    for (const a of all) expect(a.owner).toMatch(/^G[A-Z2-7]{55}$/);
    for (const a of all.filter((x) => x.hire_with === "buy_call")) expect(a.record!.calls).toBeGreaterThanOrEqual(0);
    expect(JSON.parse((await call("find_agents", { for: "a flight to Lisbon" })).content[0].text)).toEqual([]);
  }, 60_000);
  it("reads a trading agent's record from the chain, bad ones too, with how many coin flippers did as well", async () => {
    const all = JSON.parse((await call("read_record")).content[0].text) as { agent: string; calls: number; result_percent: number }[];
    expect(all.map((a) => a.agent)).toEqual(expect.arrayContaining(["trend", "snapback", "hunch", "laggard"]));
    const r = JSON.parse((await call("read_record", { agent: "trend" })).content[0].text);
    expect(r).toMatchObject({ agent: "trend", every_call_accounted_for: true, good_or_lucky: { coin_flippers: 1000, did_as_well_or_better: expect.any(Number) } });
    expect(r.won + r.lost + r.missed).toBe(r.calls);
    // the same agent by its place on chain, without its owner's server
    const same = JSON.parse((await call("read_record", { agent: `${r.record.owner}/trend` })).content[0].text);
    expect(same.record).toEqual(r.record);
    // what is sealed now is a number, a time and a hash
    for (const s of r.sealed_now) expect(Object.keys(s)).toEqual(["call", "starts", "ends", "seal"]);
  }, 120_000);
  it("can't buy a call with an empty purse, and says who fills it", async () => {
    const r = await call("buy_call", { agent: "nobody", max_usdc: "0.05" });
    expect(r).toMatchObject({ isError: true });
    expect(r.content[0].text).toMatch(/Nobody has a "nobody" online/);
    expect((await call("buy_call", { agent: "trend", max_usdc: "lots" })).content[0].text).toBe('max_usdc is an amount of USDC, like "0.10".');
  }, 60_000);
  it("can't spend without a budget, and says who makes one", async () => {
    const r = await call("budget");
    expect(r).toMatchObject({ isError: true, content: [{ text: "There is no budget yet. Make one with set_up, or in a terminal: jari connect" }] });
    expect((await call("ask", { agent: "nobody", question: "hi" })).content[0].text).toMatch(/Nobody has a "nobody" online/);
    expect((await call("set_limit", { agent: "reviewer", usdc: "-1" })).content[0].text).toBe('usdc is an amount of USDC, like "0.10".');
  }, 60_000);
});

describe("the earlier tools, JARI_MCP_TOOLS=earlier", () => {
  let client: Client;
  beforeAll(async () => void (client = await start({ JARI_MCP_TOOLS: "earlier" })), 30_000);
  afterAll(async () => client?.close());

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
    expect(r.content[0].text).toBe("Setup required: JARI_BUYER_SECRET");
  }, 60_000);
});
