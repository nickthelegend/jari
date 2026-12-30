/**
 * pnpm record:work [page]: the whole promise, once, and kept as a run. In an empty folder with an empty home: the one line,
 * as SKILL.md says it, then "review this small repository, run its tests and fix the README's English, spend at most 0.50"
 * for three agents, over MCP. What a person's own AI would decide (who does what) stands here, in `parts`: no AI drives this.
 *
 * With a page, its SKILL.md and jari.mjs are used; without one, those of this repository. The Code reviewer and the
 * Proofreader are asked on our public server. If nobody online runs programs, `jari start agents/runner` is started here.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { bundle } from "./bundle.mjs";

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const PROMPT = "review this small repository, run its tests and fix the README's English, spend at most 0.50";
const home = mkdtempSync(join(tmpdir(), "jari-home-"));
const work = mkdtempSync(join(tmpdir(), "jari-clean-"));
const own = mkdtempSync(join(homedir(), ".jari-test-"));
const repo = join(work, "slug");
const t0 = Date.now();
const steps: { at: number; did: string; got?: unknown }[] = [];
const note = (did: string, got?: unknown) => {
  steps.push({ at: Math.round((Date.now() - t0) / 100) / 10, did, ...(got === undefined ? {} : { got }) });
  console.log(`${String(steps.at(-1)!.at).padStart(6)} s  ${did}`);
};
let port = 1;
const env = () => ({ PATH: process.env.PATH ?? "", HOME: home, JARI_NODE_PORT: String(port) });
const sh = (line: string) =>
  new Promise<string>((ok, no) => {
    const p = spawn("sh", ["-c", line], { cwd: work, env: env(), stdio: ["ignore", "pipe", "pipe"] });
    let [out, err] = ["", ""];
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (err += d));
    p.once("close", (code) => (code === 0 ? ok(out) : no(new Error(err || out))));
  });

let page: Server | undefined;
let owner: ChildProcess | undefined;
let site = process.argv[2]?.replace(/\/$/, "");
try {
  if (!site) {
    let made: Awaited<ReturnType<typeof bundle>>;
    page = createServer((q, r) => (q.url === "/SKILL.md" ? r.end(made.skill) : q.url === "/jari.mjs" ? r.end(made.file) : r.writeHead(404).end()));
    await new Promise<void>((ok) => page!.listen(0, "127.0.0.1", ok));
    site = `http://127.0.0.1:${(page.address() as AddressInfo).port}`;
    made = await bundle(site);
  }
  cpSync(here("test/small-repo"), repo, { recursive: true });
  const skill = await (await fetch(`${site}/SKILL.md`)).text();
  const [get, setup] = [...skill.matchAll(/```sh\n([\s\S]*?)```/g)].map((m) => m[1]);
  const sum = (await sh(get)).trim();
  if (sum !== /```text\n(\w{64})\n/.exec(skill)?.[1]) throw new Error("jari.mjs has another SHA-256 than SKILL.md says");
  note("downloaded jari.mjs, and its SHA-256 is right", { sha256: sum });
  note("made a wallet and a budget contract", JSON.parse(await sh(setup)));

  const client = new Client({ name: "record-work", version: "0" });
  const connect = () => client.connect(new StdioClientTransport({ command: process.execPath, args: [join(home, ".jari/jari.mjs")], env: env(), cwd: work, stderr: "ignore" }));
  const tool = async (name: string, args: object = {}) => {
    const r = await client.callTool({ name, arguments: args as Record<string, unknown> }, undefined, { timeout: 180_000 });
    const text = (r.content as { text: string }[])[0].text;
    if (r.isError) throw new Error(`${name}: ${text}`);
    return JSON.parse(text);
  };
  await connect();
  const need = async (what: string) => (await tool("find_agents", { for: what })).find((a: { online: boolean; hire_with: string }) => a.online && a.hire_with !== "buy_call");
  const reviewer = await need("review my code");
  const writer = await need("fix my English");
  const findRunner = async () => (await tool("find_agents", { for: "run my tests" })).find((a: { online: boolean; hire_with: string }) => a.online && a.hire_with === "run_program");
  let runner = await findRunner();
  let local = false;
  if (!runner) {
    local = true;
    port = await new Promise<number>((ok) => {
      const s = createServer().listen(0, "127.0.0.1", () => {
        const at = (s.address() as AddressInfo).port;
        s.close(() => ok(at));
      });
    });
    const said: string[] = [];
    owner = spawn(process.execPath, [here("../cli/bin/jari.js"), "start", here("../../agents/runner"), "--port", String(port), "--json"], { env: { PATH: process.env.PATH, HOME: process.env.HOME, JARI_LOCAL_DIR: own, JARI_LISTED: "off" }, stdio: ["ignore", "pipe", "pipe"] });
    for (const s of [owner.stdout!, owner.stderr!]) s.on("data", (d) => said.push(String(d)));
    for (const end = Date.now() + 90_000; !said.some((l) => l.includes('"kind":"online"')); await new Promise((r) => setTimeout(r, 300))) if (Date.now() > end || owner.exitCode !== null) throw new Error(`the Runner didn't start: ${said.join("").slice(-800)}`);
    await client.close();
    await connect();
    // it makes its account and its plans on Stellar first
    for (const end = Date.now() + 90_000; !runner && Date.now() < end; await new Promise((r) => setTimeout(r, 2000))) runner = await findRunner();
  }
  if (!reviewer || !writer || !runner) throw new Error(`Not everybody is online: ${JSON.stringify({ reviewer: reviewer?.agent, writer: writer?.agent, runner: runner?.agent })}`);
  const short = (a: any) => ({ agent: a.agent, name: a.name, owner: a.owner, model: a.model, price: a.usdc_per_100_words ?? a.usdc_per_second, record: a.record });
  note(`found ${reviewer.name}, ${runner.name}${local ? " (started on this computer)" : ""} and ${writer.name}`, [reviewer, runner, writer].map(short));

  const parts = [
    { name: "tests", agent: runner.agent, run: "node --test" },
    { name: "review", agent: reviewer.agent, task: "Review this small JavaScript repository. Its tests were run already, and their output is below. For each real bug: the file and line, the input that breaks it, and the fix.", send: ["src", "test"], reads: ["tests"], usdc: "0.30" },
    { name: "readme", agent: writer.agent, send: ["README.md"], usdc: "0.10" },
  ];
  let w = await tool("give_work", { usdc: "0.50", folder: repo, parts });
  note(`gave the work, number ${w.work_id}`);
  let shown = "";
  while (w.state === "working") {
    const now = w.parts.map((p: { name: string; state: string }) => `${p.name} ${p.state}`).join(", ");
    if (now !== shown) note((shown = now));
    w = await tool("read_work", { work_id: w.work_id });
  }
  note(`${w.state}: ${w.paid_usdc} USDC paid, ${w.back_usdc} back`);
  const budget = await tool("budget");
  await client.close();

  const at = new Date(t0).toISOString();
  const file = `runs/work-${at.replace(/[:.]/g, "-")}.json`;
  const run = { kind: "jari-work", at, madeBy: "packages/mcp/record-work.ts, over MCP. No AI chose the parts", prompt: PROMPT, page: page ? "this repository's own files" : site, runnerOnThisComputer: local, seconds: Math.round((Date.now() - t0) / 1000), steps, parts, work: w, budget };
  writeFileSync(here(`../../${file}`), `${JSON.stringify(run, null, 2)}\n`);
  console.log(`\n${file}`);
  for (const p of w.parts) console.log(`\n--- ${p.name}: ${p.agent_name}, ${p.state}, ${p.paid_usdc} USDC of ${p.limit_usdc}\n${p.output ?? p.text ?? p.error}`);
  console.log("");
  for (const t of w.receipt.transactions) console.log(`${t.part}: ${t.what}\n  ${t.link}`);
  if (w.parts.some((p: { state: string }) => p.state !== "done")) process.exitCode = 1;
} finally {
  page?.close();
  if (owner && owner.exitCode === null) {
    owner.kill("SIGINT");
    await new Promise((r) => owner!.once("close", r));
  }
  for (const d of [home, work, own]) rmSync(d, { recursive: true, force: true });
}
