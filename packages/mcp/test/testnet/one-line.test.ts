/**
 * Live: what an agent does that was given one line. A page serves SKILL.md and jari.mjs, and the lines in SKILL.md are run as
 * they stand, in an empty folder with an empty home. Then the Proofreader is hired, whose model is open and runs on our
 * server, and everything goes back.
 */
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, statSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bundle } from "../../bundle.mjs";

const home = mkdtempSync(join(tmpdir(), "jari-home-"));
const work = mkdtempSync(join(tmpdir(), "jari-empty-"));
const sh = (line: string) =>
  new Promise<{ out: string; err: string; code: number | null }>((done) => {
    // port 1: an owner's server on this computer isn't part of this
    const p = spawn("sh", ["-c", line], { cwd: work, env: { PATH: process.env.PATH, HOME: home, JARI_NODE_PORT: "1" }, stdio: ["ignore", "pipe", "pipe"] });
    let [out, err] = ["", ""];
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (err += d));
    p.once("close", (code) => done({ out, err, code }));
  });
const tool = async (name: string, args: object = {}) => {
  const r = await sh(`node ~/.jari/jari.mjs ${name} '${JSON.stringify(args)}'`);
  if (r.code !== 0) throw new Error(r.err);
  return JSON.parse(r.out);
};

describe("one line, in an empty folder", () => {
  let site: string;
  let page: Server;
  beforeAll(async () => {
    let made: Awaited<ReturnType<typeof bundle>>;
    page = createServer((q, r) => (q.url === "/SKILL.md" ? r.end(made.skill) : q.url === "/jari.mjs" ? r.end(made.file) : r.writeHead(404).end()));
    await new Promise<void>((ok) => page.listen(0, "127.0.0.1", ok));
    site = `http://127.0.0.1:${(page.address() as AddressInfo).port}`;
    made = await bundle(site);
  }, 60_000);
  afterAll(() => void page?.close());

  it("sets itself up by what SKILL.md says: the file, its number, a wallet and a budget", async () => {
    const skill = await (await fetch(`${site}/SKILL.md`)).text();
    const [get, setup] = [...skill.matchAll(/```sh\n([\s\S]*?)```/g)].map((m) => m[1]);
    expect((await sh(get)).out.trim()).toBe(/```text\n(\w{64})\n/.exec(skill)![1]);
    const r = await sh(setup);
    expect(r.err).toBe("");
    const got = JSON.parse(r.out);
    expect(got).toMatchObject({ budget: expect.stringMatching(/^C[A-Z2-7]{55}$/), in_it_usdc: "1", revoked: false, limits: [] });
    for (const s of got.steps.filter((x: { transaction?: string }) => x.transaction)) expect(s.transaction).toMatch(/^[0-9a-f]{64}$/);
    // the keys are this person's alone, and were never printed
    expect(r.out).not.toMatch(/\bS[A-Z2-7]{55}\b/);
    const at = join(home, ".jari/buyer");
    for (const f of readdirSync(at)) if (existsSync(join(at, f)) && statSync(join(at, f)).isFile()) expect(statSync(join(at, f)).mode & 0o77, f).toBe(0);
    expect(readdirSync(work)).toEqual([]);
  }, 180_000);

  it("finds the Proofreader, hires it for one question, and gets the rest back", async (t) => {
    const [who] = await tool("find_agents", { for: "fix my English" });
    if (who?.agent !== "proofreader" || !who.online) return t.skip(`the Proofreader isn't online: ${who?.why ?? "nobody fits"}`);
    const limit = await tool("set_limit", { agent: "proofreader", usdc: "0.01" });
    expect(limit.transaction).toMatch(/^[0-9a-f]{64}$/);
    const a = await tool("ask", { agent: "proofreader", question: "their is two mistake in this sentence" });
    expect(a).toMatchObject({ state: "finished", agent: "Proofreader" });
    expect(a.text).toMatch(/there/i);
    const back = await tool("take_back", { agent: "proofreader" });
    expect(Number(back.paid_usdc)).toBeCloseTo(Number(a.cost_usdc), 7);
    expect(Number(back.paid_usdc) + Number(back.back_usdc)).toBeCloseTo(0.01, 7);
    expect(Number((await tool("budget")).in_it_usdc)).toBeCloseTo(1 - Number(a.cost_usdc), 7);
  }, 240_000);
});
