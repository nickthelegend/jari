/** The one who stands beside a program: clock, memory and output. Without a sandbox, so it runs on every computer. */
import { describe, expect, it } from "vitest";
import { RUNS } from "@jari/sdk/runs";
import { boxArgs, watch } from "../../src/index.js";

const node = (code: string, secs = 10, max = RUNS, signal?: AbortSignal) => {
  let out = "";
  return watch({ cmd: process.execPath, args: ["-e", code], cwd: "/", env: {} }, secs, max, (t) => (out += t), signal).then((exit) => ({ out, exit }));
};

describe("a program that is watched", () => {
  it("gives back its output, its exit code and its seconds", async () => {
    const r = await node('console.log("a"); console.error("b"); setTimeout(() => process.exit(3), 300)');
    expect(r.out.split("\n").sort()).toEqual(["", "a", "b"]);
    expect(r.exit.code).toBe(3);
    expect(r.exit.secs).toBeGreaterThan(0.3);
  });
  it("is stopped when its time is over, and says which limit it was", async () => {
    const r = await node('console.log("x"); setInterval(() => {}, 1000)', 1);
    expect(r).toMatchObject({ out: "x\n", exit: { code: null, killed: "time" } });
    expect(r.exit.secs).toBeLessThan(3);
  });
  it("is stopped when it writes too much, and no more than the limit gets out", async () => {
    const r = await node('for (;;) console.log("y")', 10, { ...RUNS, output: 1000 });
    expect(r.exit).toMatchObject({ code: null, killed: "output" });
    expect(r.out).toHaveLength(1000);
  });
  it("is stopped when it and its children take too much memory", async () => {
    const r = await node('const { spawn } = require("child_process"); for (let i = 0; i < 3; i++) spawn(process.execPath, ["-e", "const a = Buffer.alloc(9e7, 1); setInterval(() => a, 1000)"]); setInterval(() => {}, 1000)', 20, { ...RUNS, memoryMb: 300 });
    expect(r.exit).toMatchObject({ code: null, killed: "memory" });
  }, 30_000);
  it("is stopped by the person without a limit being blamed", async () => {
    const cut = new AbortController();
    setTimeout(() => cut.abort(), 300);
    const r = await node("setInterval(() => {}, 1000)", 10, RUNS, cut.signal);
    expect(r.exit.code).toBeNull();
    expect(r.exit.killed).toBeUndefined();
  });
  it("can't slip a code through by cutting it in two", async () => {
    const r = await node('process.stdout.write("a\\x1b["); setTimeout(() => process.stdout.write("31mb\\r"), 200); setTimeout(() => process.stdout.write("\\nc"), 400)');
    expect(r.out).toBe("ab\nc");
  });
});

describe("the sandbox's own command line", () => {
  it("passes the command as one argument, whatever is in it", () => {
    const a = boxArgs("/f", "/p", 'x"; rm -rf / #$(id)', RUNS);
    expect(a.at(-1)).toBe('x"; rm -rf / #$(id)');
    expect(a.filter((x) => x.includes("rm -rf"))).toHaveLength(1);
    expect(a.slice(a.indexOf("--clearenv")).filter((x) => x === "--setenv")).toHaveLength(3);
    for (const must of ["--unshare-all", "--disable-userns", "--die-with-parent", "--new-session"]) expect(a).toContain(must);
  });
});
