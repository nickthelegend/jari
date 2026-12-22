/**
 * One wallet runs in one place, on Stellar testnet and with the real command: every server here is its own `jari`
 * process with its own folder. Needs an agent that can work (`pnpm model`, or ANTHROPIC_API_KEY).
 */
import { spawn, type ChildProcess } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { REPO } from "@jari/node";
import { afterAll, describe, expect, it } from "vitest";

const base = resolve(process.env.JARI_TEST_DIR ?? resolve(REPO, ".jari/tests"));
mkdirSync(base, { recursive: true });
const all = mkdtempSync(join(base, "move-"));
const [a, b, copy] = ["a", "b", "copy"].map((d) => join(all, d));
const main = resolve(REPO, "packages/cli/dist/main.js");
const env = (dir: string) => ({ ...process.env, JARI_LOCAL_DIR: dir, JARI_LISTED: "off", JARI_PLANS: "off", JARI_NODE_URL: "", JARI_MODEL_FILE: process.env.JARI_MODEL_FILE ?? resolve(REPO, ".jari/models/Qwen3.5-2B-Q4_K_M.gguf") });

/** Runs a command to its end; `input` goes to its stdin. */
const run = (dir: string, args: string[], input = "") =>
  new Promise<{ code: number | null; out: string; err: string }>((ok) => {
    const p = spawn(process.execPath, [main, ...args], { env: env(dir) });
    let [out, err] = ["", ""];
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (err += d));
    p.once("exit", (code) => setTimeout(() => ok({ code, out, err }), 50));
    p.stdin.end(input);
  });
const running: ChildProcess[] = [];
function server(dir: string) {
  const p = spawn(process.execPath, [main, "start", "--json", "--port", "0"], { env: env(dir), stdio: ["ignore", "pipe", "pipe"] });
  running.push(p);
  let text = "";
  p.stdout!.on("data", (d) => (text += d));
  p.stderr!.on("data", (d) => (text += d));
  const ended = new Promise<number | null>((r) => p.once("exit", r));
  return {
    ended,
    stop: () => (p.kill("SIGINT"), ended),
    text: () => text,
    /** What people see instead of its agents, or "" when they take questions. */
    shut: async () => {
      const m = /"line":"online at ([^"]+)"/.exec(text);
      return m ? (((await fetch(`${m[1]}/agents`).then((r) => r.json())) as { setup?: string }).setup ?? "") : "not listening yet";
    },
    /** Its agents take questions. */
    open: async (secs = 60) => {
      for (const t0 = Date.now(); Date.now() - t0 < secs * 1000; await new Promise((r) => setTimeout(r, 300))) {
        const m = /"line":"online at ([^"]+)","owner":"(G[A-Z0-9]{55})"/.exec(text);
        const now = m && (await fetch(`${m[1]}/agents`).then((r) => r.json() as Promise<{ setup?: string }>, () => null));
        if (now && !now.setup) return m[2];
        if (p.exitCode !== null) throw new Error(`it stopped: ${text}`);
      }
      throw new Error(`not open after ${secs} s: ${text}`);
    },
  };
}
afterAll(() => running.forEach((p) => p.kill("SIGKILL")));

describe("a wallet that moves to another computer", () => {
  let owner = "";
  let packed = "";
  it("can't leave, or start twice, while it runs", async () => {
    const one = server(a);
    owner = await one.open();
    const left = await run(a, ["move"]);
    expect(left).toMatchObject({ code: 1, out: "" });
    expect(left.err).toContain("Jari already runs from");
    expect((await run(a, ["start", "--port", "0"])).err).toContain("Jari already runs from");
    expect(await one.stop()).toBe(0);
  }, 180_000);

  it("arrives whole, and nothing of it is printed", async () => {
    const left = await run(a, ["move"]);
    packed = left.out;
    const secret = readFileSync(join(a, "node/owner.secret"), "utf8").trim();
    expect(left).toMatchObject({ code: 0 });
    expect(left.err + left.out).not.toContain(secret);
    const came = await run(b, ["take"], packed);
    expect(came).toMatchObject({ code: 0, out: "" });
    expect(came.err).toContain(owner);
    expect(came.err).not.toContain(secret);
    expect(readFileSync(join(b, "node/owner.secret"), "utf8").trim() === secret).toBe(true);
    expect(statSync(join(b, "node/owner.secret")).mode & 0o777).toBe(0o600);
    // a folder that has a wallet keeps it, and a damaged one is refused
    expect((await run(b, ["take"], packed)).err).toContain("already a wallet");
    expect((await run(copy, ["take"], packed.replace(/.{9}$/m, "AAAAAAAA="))).err).toContain("damaged");
    expect(existsSync(join(copy, "node/owner.secret"))).toBe(false);
  }, 60_000);

  it("runs there and never again here", async () => {
    expect((await run(a, ["start", "--port", "0"])).err).toContain("was moved to another computer");
    const there = server(b);
    expect(await there.open()).toBe(owner);
    const back = await run(a, ["move", "--undo"]);
    expect(back.code).toBe(1);
    expect(back.err).toContain("already started on the other computer");

    // somebody copies the folder by hand and starts that: the first one stops by itself, before the copy opens
    cpSync(b, copy, { recursive: true });
    const second = server(copy);
    expect(await there.ended).toBe(1);
    expect(there.text()).toContain("Another copy of this folder started");
    expect(await second.shut()).toMatch(/Moving in|not listening/);
    expect(second.text()).not.toContain("trouble");
    expect(await second.open(120)).toBe(owner);
    expect((await run(b, ["start", "--port", "0"])).err).toContain("Another copy of this folder started");
    expect(await second.stop()).toBe(0);
  }, 300_000);
});
