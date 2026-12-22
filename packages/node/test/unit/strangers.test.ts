/** What a public address meets: the owner's daily limit, crowds, and links into private networks. */
import { execFile } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Claude, Gate, LocalModel, Proofreader, SPENT, Spend, Weights, makeAgent, mostUsd, parseAgent, threads, trimTalk, visitor, type Limits } from "../../src/index.js";
import { checkLink, isPublic } from "../../src/public-net.js";

const dir = mkdtempSync(join(tmpdir(), "jari-strangers-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
let n = 0;
const file = () => join(dir, `spend-${n++}.json`);

describe("the owner's limit for the day, for all agents together", () => {
  it("lets in only as many calls at once as could all cost their most", () => {
    const s = new Spend(file(), 2);
    const holds = Array.from({ length: 10 }, () => s.hold(0.6));
    expect(holds.map(Boolean)).toEqual([true, true, true, false, false, false, false, false, false, false]);
    expect(s.left).toBeCloseTo(0.2, 9);
    holds[0]!(0.01); // cost far less than its most: the rest is free again
    expect([s.usd, s.left]).toEqual([expect.closeTo(0.01, 9), expect.closeTo(0.79, 9)]);
    expect(s.hold(0.6)).toBeTruthy();
    expect(s.hold(0.6)).toBeNull();
  });
  it("settles once, never for more than was set aside, and in full when nobody knows", () => {
    const s = new Spend(file(), 1);
    const h = s.hold(0.3)!;
    h(5);
    h(0.1);
    expect(s.usd).toBeCloseTo(0.3, 9);
    s.hold(0.2)!();
    expect(s.usd).toBeCloseTo(0.5, 9);
  });
  it("survives a restart, and a call that was open then counts in full", () => {
    const f = file();
    const a = new Spend(f, 2);
    a.hold(0.5)!(0.4);
    a.hold(0.9); // the server is killed here
    const b = new Spend(f, 2);
    expect([b.usd, b.left]).toEqual([expect.closeTo(1.3, 9), expect.closeTo(0.7, 9)]);
    expect(b.hold(0.8)).toBeNull();
    expect(new Spend(f, 2).usd).toBeCloseTo(1.3, 9);
  });
  it("is one limit for several programs that share the folder", async () => {
    const f = file();
    const one = `import { Spend } from ${JSON.stringify(join(import.meta.dirname, "../../dist/claude.js"))}; const s = new Spend(${JSON.stringify(f)}, 1.005, process.argv[1]); let n = 0; for (let i = 0; i < 200; i++) { const h = s.hold(0.01); if (h) { n++; h(0.01); } } console.log(n);`;
    const got = await Promise.all(["a", "b", "c", "d"].map((by) => new Promise<number>((ok, no) => execFile(process.execPath, ["--input-type=module", "-e", one, by], (e, out) => (e ? no(e) : ok(Number(out)))))));
    expect(got.reduce((x, y) => x + y, 0)).toBe(100);
    expect(new Spend(f, 1.005).left).toBeCloseTo(0.005, 9);
    // a program that starts again pays for its own open calls, not for its neighbour's
    const g = file();
    new Spend(g, 1, "trader").hold(0.2);
    expect(new Spend(g, 1, "agents").usd).toBe(0);
    expect(new Spend(g, 1, "trader").usd).toBeCloseTo(0.2, 9);
  });
  it("starts at zero on a new day, and keeps counting what is still running", () => {
    const f = file();
    writeFileSync(f, JSON.stringify({ day: "2026-01-01", usd: 1.99, open: {} }));
    expect(new Spend(f, 2).usd).toBe(0);
  });
  it("a limit that isn't a number stops the server instead of meaning no limit", () => {
    for (const bad of ["two", "NaN", -1, "2 dollars"]) expect(() => new Spend(file(), bad as string)).toThrow("JARI_DAILY_USD is an amount in dollars");
    expect(new Spend(file(), 0).hold(0.000001)).toBeNull();
  });
  it("no real request can cost more than what is set aside for it", () => {
    // every byte a token, all of it written to the cache, and all the words it may write
    expect(mostUsd("claude-haiku-5-5", 10_000, 6000)).toBeCloseTo(0.00125 + 0.003, 9);
    expect(mostUsd("claude-haiku-5-5", 100_001, 6000)).toBeCloseTo(0.062500625 + 0.015, 9);
  });

  describe("at the limit", () => {
    const calls: string[] = [];
    let api: Server;
    beforeAll(async () => {
      api = createServer((req, res) => (calls.push(`${req.method} ${req.url}`), res.writeHead(500).end()));
      await new Promise<void>((r) => api.listen(0, "127.0.0.1", r));
      process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${(api.address() as AddressInfo).port}`;
      process.env.ANTHROPIC_API_KEY = "not-a-real-key";
    });
    afterAll(() => {
      api.close();
      delete process.env.ANTHROPIC_BASE_URL;
      delete process.env.ANTHROPIC_API_KEY;
    });
    const watcher = (daily: number) => {
      const claude = new Claude(new Spend(file(), daily));
      const local = new LocalModel(new Weights());
      const f = parseAgent("---\nname: Watcher\njob: Reads a page\nmodel: claude-haiku-5-5\nprice: 0.01\nhour: 0.10 for 20\nweek: 2.00 for 500\n---\nYou read pages for people.\n", join(dir, "watcher"));
      return { claude, agent: makeAgent(f, { local, proof: new Proofreader(local), claude }) };
    };
    it("the agent says so, and the model isn't called", async () => {
      const { claude, agent } = watcher(0.02);
      expect(agent.state()).toEqual({ state: "online" });
      claude.spend.hold(0.02)!();
      expect(agent.state()).toEqual({ state: "offline", reason: SPENT });
      const read = async () => { for await (const _ of agent.run("What changed?", new AbortController().signal, [])); };
      await expect(read()).rejects.toThrow(SPENT);
      expect(calls).toEqual([]);
    });
    it("a call that fails without an answer is counted at its most", async () => {
      const { claude, agent } = watcher(1);
      await expect((async () => { for await (const _ of agent.run("What changed?", new AbortController().signal, [])); })()).rejects.toThrow();
      expect(calls).toHaveLength(1);
      expect(claude.spend.usd).toBeGreaterThan(0.003);
      expect(claude.spend.left).toBeCloseTo(1 - claude.spend.usd, 9);
    });
  });
});

describe("a long talk", () => {
  it("is let go from its oldest question, and a tool's result never loses its call", () => {
    const turn = (q: string) => [
      { role: "user", content: q },
      { role: "assistant", content: [{ type: "tool_use", id: q, name: "read_page", input: { url: "x" } }] },
      { role: "user", content: [{ type: "tool_result", tool_use_id: q, content: "p".repeat(1000) }] },
      { role: "assistant", content: [{ type: "text", text: "Nothing changed." }] },
    ];
    const talk = [...turn("one"), ...turn("two"), ...turn("three")] as any[];
    trimTalk(talk, 2600);
    expect(talk).toEqual([...turn("two"), ...turn("three")]);
    trimTalk(talk, 10);
    expect(talk).toEqual([]);
  });
});

describe("crowds", () => {
  const max: Limits = { asks: 3, asksAll: 5, closes: 1, closesAll: 10, calls: 4, callsAll: 100, atOnce: 2, atOnceAll: 3 };
  it("counts each visitor and everyone together, and says when to come back", () => {
    let t = 0;
    const g = new Gate(max, () => t);
    for (let i = 0; i < 3; i++) g.ask("a")();
    t = 20 * 60_000;
    expect(() => g.ask("a")).toThrow("That was 3 questions in an hour. Try again in 40 minutes.");
    g.ask("b")();
    g.ask("b")();
    expect(() => g.ask("c")).toThrow("The agents here have answered all they can this hour. Try again in 40 minutes.");
    t = 60 * 60_000;
    expect(() => g.ask("c")()).not.toThrow();
  });
  it("holds the answers written at the same time", () => {
    const g = new Gate({ ...max, asks: 100, asksAll: 100 });
    const done = [g.ask("a"), g.ask("a")];
    expect(() => g.ask("a")).toThrow("2 answers are still being written for you.");
    g.ask("b");
    expect(() => g.ask("c")).toThrow("Too many people are waiting");
    done[0]();
    done[0](); // twice is once
    expect(() => g.ask("c")).not.toThrow();
    expect(() => g.ask("d")).toThrow("Too many people are waiting");
  });
  it("knows a visitor by the address the proxy wrote, not by one they wrote themselves", () => {
    const req = (remoteAddress: string, xff?: string) => ({ headers: xff ? { "x-forwarded-for": xff } : {}, socket: { remoteAddress } });
    expect(visitor(req("203.0.113.9", "1.2.3.4"))).toBe("203.0.113.9");
    expect(visitor(req("127.0.0.1", "9.9.9.9, 1.2.3.4"))).toBe("1.2.3.4");
    process.env.JARI_BEHIND_PROXY = "1";
    expect(visitor(req("172.18.0.2", "9.9.9.9, 1.2.3.4"))).toBe("1.2.3.4");
    expect(visitor(req("172.18.0.2", "junk"))).toBe("172.18.0.2");
    delete process.env.JARI_BEHIND_PROXY;
    expect(new Set(["2a02:8109:aa:1::5", "2a02:8109:aa:1:ffff:1:2:3", "2a02:8109:00aa:0001::"].map((ip) => visitor(req(ip)))).size).toBe(1);
    expect(visitor(req("2a02:8109:aa:2::5"))).not.toBe(visitor(req("2a02:8109:aa:1::5")));
  });
});

describe("links into private places", () => {
  it("knows every private range, written in any way", () => {
    for (const ip of ["127.0.0.1", "10.0.0.8", "172.18.0.2", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "::1", "::", "fc00::1", "fe80::1", "fec0::1", "::ffff:127.0.0.1", "::ffff:7f00:1", "64:ff9b::7f00:1", "2002:7f00:1::", "2001::1", "2001:db8::1"]) expect(isPublic(ip), ip).toBe(false);
    for (const ip of ["1.1.1.1", "201.18.198.162", "172.32.0.1", "2606:4700::1111"]) expect(isPublic(ip), ip).toBe(true);
  });
  it("refuses them before connecting", () => {
    for (const u of ["http://127.0.0.1/", "http://2130706433/", "http://0x7f.1/", "http://[::ffff:127.0.0.1]/", "http://[::1]/", "http://localhost/", "http://coolify-proxy/", "http://db.internal/", "http://metadata.google.internal./", "http://1.1.1.1:8080/", "http://me:pw@example.com/", "file:///etc/passwd", "ftp://example.com/"]) expect(() => checkLink(new URL(u)), u).toThrow();
    expect(() => checkLink(new URL("https://example.com/a?b"))).not.toThrow();
  });
});

describe("the open model on a small computer", () => {
  it("never gets more threads than the container has processors", () => {
    expect([threads(2, Infinity), threads(8, 2), threads(8, 1.5), threads(1, 0.5)]).toEqual([2, 2, 1, 1]);
  });
  it("and is left alone on a bigger one", () => {
    expect([threads(4, Infinity), threads(10, 6)]).toEqual([0, 0]);
  });
});
