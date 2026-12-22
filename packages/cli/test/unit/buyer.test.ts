import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Buyer } from "../../src/buyer.js";
import { install } from "../../src/connect.js";
import { TOOLS } from "../../src/tools.js";

const jari = {} as ConstructorParameters<typeof Buyer>[0]; // nothing here asks the chain
const temp = () => mkdtempSync(join(tmpdir(), "jari-buyer-"));

describe("the buyer's file", () => {
  it("keeps what two programs write to it, and never lets a count go back", () => {
    const dir = temp();
    writeFileSync(join(dir, "buyer.json"), JSON.stringify({ budget: "C", owner: "G", agent: "G", limits: [{ channel: "1", calls: 3 }] }));
    const [terminal, claude] = [new Buyer(jari, dir), new Buyer(jari, dir)] as any[];
    terminal.change((s: any) => s.limits.push({ channel: "2", calls: 0 }));
    claude.change((s: any) => s.limits.push({ channel: "3", calls: 0 }));
    claude.patch("1", (l: any) => (l.calls = Math.max(l.calls, 9)));
    terminal.patch("1", (l: any) => (l.calls = Math.max(l.calls, 5)));
    expect(terminal.me.limits).toEqual([{ channel: "1", calls: 9 }, { channel: "2", calls: 0 }, { channel: "3", calls: 0 }]);
    expect(statSync(join(dir, "buyer.json")).mode & 0o77).toBe(0);
  });
  it("says who makes a budget when there is none", async () => {
    await expect(new Buyer(jari, temp()).status()).rejects.toThrow("jari connect");
  });
});

describe("jari connect", () => {
  it("adds itself beside what is in .mcp.json, and leaves a broken one alone", () => {
    const cwd = temp();
    writeFileSync(join(cwd, ".mcp.json"), JSON.stringify({ mcpServers: { other: { command: "x" } }, more: 1 }));
    const files = install(cwd);
    const got = JSON.parse(readFileSync(files[0], "utf8"));
    expect(Object.keys(got.mcpServers)).toEqual(["other", "jari"]);
    expect(got.more).toBe(1);
    writeFileSync(join(cwd, ".mcp.json"), "{ not json");
    expect(() => install(cwd)).toThrow("left alone");
    expect(readFileSync(join(cwd, ".mcp.json"), "utf8")).toBe("{ not json");
  });
  it("writes a command that names only tools there are", () => {
    const text = readFileSync(install(temp())[1], "utf8");
    const named = [...text.matchAll(/`([a-z]+_?[a-z]*)`/g)].map((m) => m[1]).filter((n) => n !== "jari");
    expect(named.length).toBeGreaterThan(4);
    for (const n of named) expect(TOOLS.map((t) => t.name)).toContain(n);
  });
});
