/** Real programs through the Runner, the same ones whichever way they go: in this computer's sandbox, or through the socket. */
import { readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { RUNS } from "@jari/sdk";
import { beforeAll, describe, expect, it } from "vitest";
import { findAgents, makeAgent, type Agent, type RunEvent } from "../src/agents.js";
import { REPO } from "../src/files.js";
import type { Runner } from "../src/runner.js";

export const [file] = findAgents([resolve(REPO, "agents/runner")]);
export const agent = (r: Runner): Agent => makeAgent(file, { runner: r } as Parameters<typeof makeAgent>[1]);
export const go = async (a: Agent, p: unknown, signal = new AbortController().signal, on?: (e: RunEvent) => void) => {
  const all: RunEvent[] = [];
  for await (const e of a.run(typeof p === "string" ? p : JSON.stringify(p), signal)) all.push(e), on?.(e);
  const exit = all.find((e) => e.type === "exit") as Extract<RunEvent, { type: "exit" }> | undefined;
  return { all, exit, seconds: all.filter((e) => e.type === "second").length, out: all.map((e) => (e.type === "text" ? e.delta : "")).join("") };
};

/** `can`: false where nothing walls a program in. Then these are skipped, and the title says why. */
export const programs = (where: string, make: () => Runner, can = true) =>
  describe.skipIf(!can)(`a program ${where}`, () => {
    let r: Runner;
    beforeAll(async () => {
      r = make();
      await r.look();
    });
    it("gives back what it wrote, its exit code, and one second for each that began", async () => {
      expect(r.state(true)).toEqual({ state: "online" });
      const p = await go(agent(r), { files: { "lib/x.js": "exports.x = 6 * 7", "a.js": 'console.log(require("./lib/x").x); setTimeout(() => process.exit(3), 1500)' }, run: "node a.js" });
      expect(p).toMatchObject({ out: "42\n", seconds: 2, exit: { code: 3 } });
      expect(p.all[0]).toEqual({ type: "second", n: 1 });
      expect(p.all.at(-1)!.type).toBe("exit");
      expect((await go(agent(r), "console.log(1)")).out).toBe("1\n");
    }, 20_000);
    it("is stopped at its time and says so", async () => {
      const p = await go(agent(r), { files: {}, run: "echo a; sleep 30", secs: 2 });
      expect(p).toMatchObject({ out: "a\n", exit: { code: null, killed: "time" } });
      expect(p.seconds).toBeLessThanOrEqual(3);
    }, 20_000);
    it("ends at once when the one who pays stops, and the next one can run", async () => {
      const cut = new AbortController();
      const t0 = Date.now();
      const p = await go(agent(r), { files: {}, run: "sleep 30" }, cut.signal, (e) => e.type === "second" && cut.abort());
      expect(p.exit?.code ?? null).toBeNull();
      expect(Date.now() - t0).toBeLessThan(5000);
      expect((await go(agent(r), "console.log(2)")).out).toBe("2\n");
    }, 20_000);
    it("isn't begun when it asks for more than there is", async () => {
      await expect(go(agent(r), { files: {}, run: "true", secs: RUNS.secs + 1 })).rejects.toThrow("the most is 60");
    });
    it("leaves no file here", async () => {
      await new Promise((ok) => setTimeout(ok, 300));
      expect(readdirSync(tmpdir()).filter((f) => f.startsWith("jari-run-"))).toEqual([]);
    });
  });
