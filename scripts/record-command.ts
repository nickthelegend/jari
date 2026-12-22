/**
 * pnpm record:command: /jari in Claude Code, for real. `jari connect` makes a budget on testnet in a new folder, then
 * Claude Code runs there on Haiku with the ANTHROPIC_API_KEY of this shell (never a personal login: it gets an empty
 * settings folder), and asks the agent that is running here (`pnpm agents`). Every tool call, answer and transaction is
 * saved in runs/.
 */
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connect } from "../packages/sdk/src/index.ts";
import { ROOT } from "./lib.ts";

const MODEL = "claude-haiku-5-5";
const ASK = process.argv[2] ?? "/jari have the code reviewer check this, a limit of 0.10 USDC is fine: function days(a, b) { return Math.round((new Date(b) - new Date(a)) / 86400000) } It counts the nights of a hotel booking, also across a daylight saving change.";
if (!process.env.ANTHROPIC_API_KEY) throw new Error("Setup required: ANTHROPIC_API_KEY");
const all = mkdtempSync(join(process.env.JARI_TRY_DIR ?? tmpdir(), "jari-command-"));
const env: NodeJS.ProcessEnv = { ...process.env, JARI_LOCAL_DIR: process.env.JARI_LOCAL_DIR ?? join(all, "local"), CLAUDE_CONFIG_DIR: join(all, "claude") };
for (const k of ["CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT"]) delete env[k];
const project = mkdtempSync(join(all, "project-"));
const made = spawnSync(process.execPath, [`${ROOT}packages/cli/dist/main.js`, "connect", "--budget", "0.50"], { cwd: project, env, encoding: "utf8" });
if (made.status !== 0) throw new Error(`jari connect: ${made.stderr}`);
console.log(made.stdout);

const tools = ["list_agents", "budget", "set_limit", "ask", "read_answer", "stop", "take_back"].map((t) => `mcp__jari__${t}`);
const claude = spawn("claude", ["-p", ASK, "--model", MODEL, "--mcp-config", ".mcp.json", "--strict-mcp-config", "--allowedTools", tools.join(","), "--max-turns", "16", "--output-format", "stream-json", "--verbose"], { cwd: project, env, stdio: ["ignore", "pipe", "inherit"] });
let out = "";
claude.stdout.on("data", (d) => (out += d));
const code = await new Promise((r) => claude.once("exit", r));
const calls: { id: string; tool: string; input: unknown; result?: unknown; failed?: true }[] = [];
let said = "";
let usd = 0;
for (const l of out.split("\n").filter((x) => x.startsWith("{"))) {
  const d = JSON.parse(l);
  const parts = Array.isArray(d.message?.content) ? d.message.content : [];
  for (const p of parts) {
    if (d.type === "assistant" && p.type === "text") said = p.text;
    if (p.type === "tool_use" && p.name.startsWith("mcp__jari__")) calls.push({ id: p.id, tool: p.name.slice(11), input: p.input });
    const c = p.type === "tool_result" && calls.find((x) => x.id === p.tool_use_id);
    if (c) {
      const text = Array.isArray(p.content) ? p.content.map((x: any) => x.text ?? "").join("") : String(p.content);
      if (p.is_error) c.failed = true;
      try {
        c.result = JSON.parse(text);
      } catch {
        c.result = text;
      }
    }
  }
  if (d.type === "result") usd = d.total_cost_usd;
}
const of = (tool: string) => [...calls].reverse().find((c) => c.tool === tool && !c.failed)?.result as Record<string, string> | undefined;
const [limit, answer, back] = [of("set_limit"), of("read_answer") ?? of("ask"), of("take_back")];
if (code !== 0 || !limit?.transaction || !back?.transaction || !answer) throw new Error(`Claude Code didn't finish the job (exit ${code}):\n${said}`);

const { budget, owner, agent } = JSON.parse(readFileSync(join(env.JARI_LOCAL_DIR!, "buyer/buyer.json"), "utf8"));
const c = connect(JSON.parse(readFileSync(`${ROOT}deployments/testnet.json`, "utf8")));
const limits = JSON.parse(readFileSync(join(env.JARI_LOCAL_DIR!, "buyer/buyer.json"), "utf8")).limits;
const ch = await c.market.channel(BigInt(limits.at(-1).channel));
if (ch.payer !== budget || ch.status !== "Closed") throw new Error("the chain doesn't show a closed limit that the budget paid for");

const at = new Date().toISOString();
const file = `runs/command-${at.replace(/[:.]/g, "-")}.json`;
writeFileSync(
  `${ROOT}${file}`,
  `${JSON.stringify(
    {
      kind: "jari-command",
      network: "testnet",
      at,
      note: "Recorded by scripts/record-command.ts: Claude Code on the API key, the /jari command that `jari connect` writes, and a real agent on Jari.",
      market: c.market.id,
      client: { program: "Claude Code", model: MODEL, costUsd: usd },
      budget,
      owner,
      agent,
      asked: ASK,
      calls: calls.map(({ id: _, ...x }) => x),
      said,
      channel: String(ch.id),
      deposit: String(ch.deposit),
      settled: String(ch.settled),
      refunded: String(ch.refunded),
      openTx: limit.transaction,
      closeTx: back.transaction,
    },
    null,
    1,
  )}\n`,
);
console.log(`${said}\n\nsaved ${file}`);
process.exit(0);
