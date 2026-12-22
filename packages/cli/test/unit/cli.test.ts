/** The command as a person runs it: the built file, in its own process. */
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { findAgents, sandbox } from "@jari/node";

const dir = mkdtempSync(join(tmpdir(), "jari-cli-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const jari = (...args: string[]) => spawnSync(process.execPath, [resolve(import.meta.dirname, "../../dist/main.js"), ...args], { cwd: dir, encoding: "utf8", env: { ...process.env, JARI_LOCAL_DIR: join(dir, "local"), ANTHROPIC_API_KEY: "" } });

describe("jari", () => {
  it("says what it can do, and that a wrong word isn't one of them", () => {
    expect(jari().stdout).toContain("jari start [folder…]");
    const r = jari("sell");
    expect([r.status, r.stderr.includes('There is no "jari sell".')]).toEqual([1, true]);
  });
  it("init makes an agent that start can read, once", () => {
    expect(jari("init", "contract-reader").status).toBe(0);
    expect(findAgents([join(dir, "contract-reader")])[0]).toMatchObject({ id: "contract-reader", name: "Contract reader", hour: { calls: 30 } });
    expect(jari("init", "contract-reader").stderr).toContain("is already there");
  });
  it("names the line that is wrong instead of starting", () => {
    jari("init", "broken");
    const file = join(dir, "broken/AGENT.md");
    writeFileSync(file, readFileSync(file, "utf8").replace(/^price:.*/m, "price: lots"));
    const s = jari("start", "broken");
    expect(s.status).toBe(1);
    expect(s.stderr).toMatch(/AGENT\.md, line \d+: price is an amount of USDC/);
  });
  it.skipIf(!sandbox().kind)("sandbox runs a command the way a job runs, and hands back its exit code", () => {
    const r = jari("sandbox", "--", "node -e 'console.log(6*7)'; exit 3");
    expect([r.stdout, r.status]).toEqual(["42\n", 3]);
    expect(jari("sandbox", "--", `cat '${join(dir, "contract-reader/AGENT.md")}'`).stdout).toMatch(/Operation not permitted|No such file/);
    const all = jari("sandbox");
    expect([all.status, all.stdout.match(/✓ refused/g)?.length]).toEqual([0, 5]);
  });
});
