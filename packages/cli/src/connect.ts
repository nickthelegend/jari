/** Puts Jari into Claude Code: the MCP server in .mcp.json and the /jari command, both in the folder you are in. */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { REPO } from "@jari/node/files";
import { COMMAND } from "./skill.js";

/** Returns the files it wrote or changed. */
export function install(cwd = process.cwd()): string[] {
  const mcp = resolve(cwd, ".mcp.json");
  let config: { mcpServers?: Record<string, unknown> } = {};
  if (existsSync(mcp)) {
    try {
      config = JSON.parse(readFileSync(mcp, "utf8"));
    } catch {
      throw new Error(`${mcp} isn't valid JSON, so it was left alone. Fix it and run jari connect again.`);
    }
  }
  config.mcpServers = { ...config.mcpServers, jari: { command: "node", args: [resolve(REPO, "packages/mcp/dist/main.js")], ...(process.env.JARI_LOCAL_DIR ? { env: { JARI_LOCAL_DIR: resolve(process.env.JARI_LOCAL_DIR) } } : {}) } };
  writeFileSync(mcp, `${JSON.stringify(config, null, 2)}\n`);
  const skill = resolve(cwd, ".claude/skills/jari/SKILL.md");
  mkdirSync(dirname(skill), { recursive: true });
  writeFileSync(skill, COMMAND);
  return [mcp, skill];
}
