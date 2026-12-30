/**
 * Live: a repository's tests on a Runner, through the one file that anybody's agent downloads. The owner's server is this
 * repository's own `jari start` with a new wallet, on this computer; the person's wallet is new too. Real test USDC.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bundle } from "../../bundle.mjs";

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "jari-run-test-"));
// the sandbox hides a home folder's hidden folders from programs, so that is where a wallet belongs
const own = mkdtempSync(join(homedir(), ".jari-test-"));
let owner: ChildProcess;
let port: number;
const said: string[] = [];
const until = (what: RegExp, ms: number) =>
  new Promise<void>((ok, no) => {
    const t0 = Date.now();
    const t = setInterval(() => {
      if (said.some((l) => what.test(l))) clearInterval(t), ok();
      else if (Date.now() - t0 > ms || owner.exitCode !== null) clearInterval(t), no(new Error(`the owner's server never said ${what}:\n${said.join("").slice(-1500)}`));
    }, 200);
  });
const tool = (name: string, args: object = {}) =>
  new Promise<any>((ok, no) => {
    const p = spawn(process.execPath, [join(dir, "jari.mjs"), name, JSON.stringify(args)], { cwd: dir, env: { PATH: process.env.PATH, HOME: dir, JARI_NODE_PORT: String(port) }, stdio: ["ignore", "pipe", "pipe"] });
    let [out, err] = ["", ""];
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (err += d));
    p.once("close", (code) => (code === 0 ? ok(JSON.parse(out)) : no(new Error(err))));
  });

describe("a repository's tests, on a Runner", () => {
  const repo = join(dir, "slug");
  beforeAll(async () => {
    writeFileSync(join(dir, "jari.mjs"), (await bundle()).file);
    cpSync(here("../small-repo"), repo, { recursive: true });
    port = await new Promise<number>((ok) => {
      const s = createServer().listen(0, "127.0.0.1", () => {
        const at = (s.address() as AddressInfo).port;
        s.close(() => ok(at));
      });
    });
    owner = spawn(process.execPath, [here("../../../cli/bin/jari.js"), "start", here("../../../../agents/runner"), "--port", String(port), "--json"], { env: { PATH: process.env.PATH, HOME: process.env.HOME, JARI_LOCAL_DIR: own, JARI_LISTED: "off" }, stdio: ["ignore", "pipe", "pipe"] });
    for (const s of [owner.stdout!, owner.stderr!]) s.on("data", (d) => said.push(String(d)));
    await until(/"kind":"online"/, 60_000);
    await tool("set_up", { usdc: "0.50" });
  }, 240_000);
  afterAll(async () => {
    if (owner && owner.exitCode === null) {
      owner.kill("SIGINT");
      await new Promise((r) => owner.once("close", r));
    }
    for (const d of [dir, own]) rmSync(d, { recursive: true, force: true });
  }, 120_000);

  it("is found by what is needed, with a price for a second and its limits", async () => {
    const all = await tool("find_agents", { for: "run my tests" });
    expect(all[0]).toMatchObject({ agent: expect.stringMatching(/^runner/), online: true, usdc_per_second: "0.0005", hire_with: "run_program", limits: { seconds: 60, memory_mb: 256, internet: "none" } });
  }, 60_000);
  it("runs them, says which one failed, and pays for the seconds", async () => {
    const r = await tool("run_program", { folder: repo, run: "node --test", usdc: "0.03" });
    expect(r).toMatchObject({ state: "finished", exit_code: 1, sent: 4, receipt: "signed by both sides, and public" });
    expect(r.output).toContain("no line at the end");
    expect(r.output).toMatch(/fail 2/);
    expect(Number(r.cost_usdc)).toBeCloseTo(Math.ceil(r.seconds) * 0.0005, 7);
    const back = await tool("take_back", { agent: r.agent });
    expect(back.transaction).toMatch(/^[0-9a-f]{64}$/);
    expect(Number(back.paid_usdc)).toBeCloseTo(Number(r.cost_usdc), 7);
    expect(Number(back.paid_usdc) + Number(back.back_usdc)).toBeCloseTo(0.03, 7);
  }, 120_000);
  it("sets nothing aside for a program that asks for too much, or for a folder with a key in it", async () => {
    const before = (await tool("budget")).in_it_usdc;
    await expect(tool("run_program", { folder: repo, run: "node --test", seconds: 600, usdc: "0.03" })).rejects.toThrow("the most is 60");
    writeFileSync(join(repo, "deploy.js"), `const key = "S${"B".repeat(55)}"`);
    await expect(tool("run_program", { folder: repo, run: "node --test", usdc: "0.03" })).rejects.toThrow("deploy.js (a Stellar secret key)");
    expect(await tool("budget")).toMatchObject({ in_it_usdc: before, limits: [] });
  }, 60_000);
});
