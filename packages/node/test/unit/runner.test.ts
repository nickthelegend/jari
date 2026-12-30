/**
 * The Runner as the owner's server uses it: who may run a program where, what it costs, and that it ends when it has to.
 * The programs here are real ones, in this computer's own sandbox. What a hostile one can't do is tested in packages/runner.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fromUnits } from "@jari/sdk";
import { afterAll, describe, expect, it } from "vitest";
import { parseAgent } from "../../src/agents.js";
import { Runner } from "../../src/runner.js";
import { sandbox } from "../../src/sandbox.js";
import { agent, file, go, programs } from "../programs.js";

const dir = mkdtempSync(join(tmpdir(), "jari-runner-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("the Runner's file", () => {
  it("has a price for a minute, and is paid by the second", () => {
    expect(file).toMatchObject({ runs: true, tools: [], model: "" });
    expect(fromUnits(file.unitPrice)).toBe("0.0005");
    const say = (minute: string) => () => parseAgent(`---\nkind: runs\nname: X\njob: Runs it\nminute: ${minute}\nhour: 0.10 for 20\nweek: 1.00 for 300\nseats: 3\n---\n`, "/x");
    expect(say("0.03")().unitPrice).toBe(5000n);
    expect(say("0.0000001")).toThrow("60 times something");
  });
});

describe("where a program may run", () => {
  it("on a laptop: for the laptop itself, and for nobody else", () => {
    const r = new Runner(null, false);
    expect(r.state(false)).toEqual({ state: "offline", reason: "It runs programs for its own computer only" });
    expect(r.state(true).state).toBe(sandbox().kind ? "online" : "offline");
  });
  it("on a server for strangers without the container: not at all, not even for the server itself", async () => {
    const r = new Runner(null, true);
    expect(r.possible).toBe(false);
    for (const here of [true, false]) expect(r.state(here)).toMatchObject({ state: "offline" });
    await expect(go(agent(r), "1")).rejects.toThrow("container of their own only");
  });
  it("nowhere while the container is off, and it never falls back to this computer", async () => {
    const r = new Runner(join(dir, "nothing.sock"), false);
    expect(r.state(true).state).toBe("offline");
    await r.look();
    expect(r.state(true)).toEqual({ state: "offline", reason: "Its container is off" });
    await expect(go(agent(r), "console.log(1)")).rejects.toThrow("The Runner's container is off");
  });
  it("and a setting nobody understands is said, not guessed", () => {
    const had = process.env.JARI_RUNNER;
    try {
      process.env.JARI_RUNNER = "yes";
      expect(() => new Runner()).toThrow("JARI_RUNNER is 1, 0 or the path");
    } finally {
      if (had === undefined) delete process.env.JARI_RUNNER;
      else process.env.JARI_RUNNER = had;
    }
  });
});

const here = sandbox();
programs(here.kind ? "on this computer" : `on this computer: no sandbox (${here.why})`, () => new Runner(null, false), !!here.kind);
