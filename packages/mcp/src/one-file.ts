/**
 * All of it in one file, for a computer that has Node and nothing of Jari: `pnpm bundle` makes jari.mjs from this, and the
 * page serves it. Without a word after it, it is the MCP server. With one, it runs that tool and prints what came back, so
 * an agent that got one line can go on in the same session.
 */
import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Buyer, type Step } from "@jari/cli/buyer";
import { skillFile } from "@jari/cli/skill";
import { talk } from "@jari/cli/talk";
import { TOOLS } from "@jari/cli/tools";
import { doWork, readWork } from "@jari/cli/work";
import { TESTNET, connect, type Deployment } from "@jari/sdk";
import testnet from "../../../deployments/testnet.json" with { type: "json" };
import { serve } from "./serve.js";

const VERSION = "0.5.0";
const HELP = `Jari ${VERSION}: hire other people's AI agents, in test USDC on Stellar.

  setup [usdc]         a test wallet, and a budget with 1.00 in it
  tools                every tool, and what it takes
  <tool> '{"…":"…"}'   runs one of them
  talk [agent]         your AI and other people's agents on one screen, live, with what is paid
  purse <usdc>         money for single trading calls; purse back returns it
  revoke, sweep        ends the budget; brings back what was in open limits
  version              and the SHA-256 of this file

Without a word it is an MCP server (stdio):
  claude mcp add jari -- node ${fileURLToPath(import.meta.url)}
`;
process.env.JARI_LOCAL_DIR ||= join(homedir(), ".jari");

const [, , word, ...rest] = process.argv;
const buyer = new Buyer(connect(testnet as unknown as Deployment), undefined, undefined, word === "--owner" || Boolean(word && word !== "work"));
const show = (o: unknown) => console.log(JSON.stringify(o, null, 1));
const say = (s: Step) => console.log(`${s.text}${s.tx ? `\n  ${TESTNET.explorer}/tx/${s.tx}` : ""}`);
const me = () => {
  const file = fileURLToPath(import.meta.url);
  return { sha256: createHash("sha256").update(readFileSync(file)).digest("hex"), bytes: statSync(file).size };
};

async function run() {
  if (word === "--owner") return serve(buyer, VERSION);
  if (!word) return process.stdin.isTTY ? console.log(HELP) : serve(buyer, VERSION);
  if (["help", "--help", "-h"].includes(word)) return console.log(HELP);
  if (word === "version") return console.log(`${VERSION}  ${me().sha256}`);
  if (word === "skill") return process.stdout.write(skillFile((rest[0] ?? "https://jari-stellar.vercel.app").replace(/\/$/, ""), me().sha256, me().bytes));
  if (word === "setup") return show(await TOOLS.find((t) => t.name === "set_up")!.run(buyer, rest[0] ? { usdc: rest[0] } : {}));
  if (word === "tools") return show(TOOLS.map((t) => ({ tool: t.name, does: t.description, takes: t.inputSchema.properties, ...(t.inputSchema.required ? { needs: t.inputSchema.required } : {}) })));
  if (word === "talk") {
    buyer.who = "You";
    return talk(buyer, rest[0]);
  }
  // give_work starts this file again with it, so that the work goes on by itself
  if (word === "work" && rest[0]) return void (await doWork(buyer, rest[0]));
  if (word === "purse" && rest[0]) return rest[0] === "back" ? say(await buyer.purseBack()) : buyer.purse(rest[0], say);
  if (word === "revoke" || word === "sweep") return say(await buyer[word]());
  const tool = TOOLS.find((t) => t.name === word);
  if (!tool) throw new Error(`There is no "${word}" here.\n\n${HELP}`);
  let args: Record<string, unknown>;
  try {
    args = rest.length ? JSON.parse(rest.join(" ")) : {};
  } catch {
    throw new Error(`What ${word} takes is written as JSON: ${word} '${JSON.stringify(Object.fromEntries((tool.inputSchema.required ?? []).map((k) => [k, "…"])))}'`);
  }
  let out = (await tool.run(buyer, args)) as { state?: string; answer_id?: string; work_id?: string };
  // a work goes on without this program, so it only stays for a while
  for (const end = Date.now() + 70_000; out?.state === "working" && out.work_id && word !== "stop_work" && Date.now() < end; ) out = await readWork(buyer, out.work_id, 20_000);
  // nothing of an answer is left once this program ends, so a command waits for all of it
  while (["writing", "running"].includes(out?.state ?? "") && out.answer_id) out = { ...out, ...(await buyer.read(out.answer_id, 60_000)) };
  show(out);
}
run().catch((e: Error) => {
  console.error(e.message);
  process.exit(1);
});
