/**
 * Votes without a paid call. What Claude Haiku says here is what it really said (test/record-opinions.ts wrote it down), served by a small
 * server on this computer in place of the API. If the prompt or a case changes, the recording no longer belongs to it, and this says so.
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Claude, Spend } from "../../src/claude.js";
import { sha256 } from "../../src/files.js";
import { VOTER_SYSTEM, claudeThinks, cutTo, oneLine, openThinks, toOpinion, voterAsks, type Think } from "../../src/opinion.js";
import { CASES } from "../opinion-cases.js";

const recorded = JSON.parse(readFileSync(new URL("../fixtures/opinions.json", import.meta.url), "utf8")) as { model: string; system: string; said: { name: string; asked: string; said: string }[] };
const usage = { input_tokens: 900, output_tokens: 90, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
let asked: any[] = [];
let reply: { status?: number; text?: string; stop?: string } = {};
const server = createServer((req, res) => {
  let s = "";
  req.on("data", (d) => (s += d)).on("end", () => {
    const q = JSON.parse(s);
    asked.push(q);
    const text = reply.text ?? recorded.said.find((r) => r.asked === sha256(q.messages[0].content))?.said ?? "";
    const body = { id: "recorded", type: "message", role: "assistant", model: recorded.model, stop_reason: reply.stop ?? "end_turn", usage, content: [{ type: "text", text }] };
    res.writeHead(reply.status ?? 200, { "content-type": "application/json" }).end(JSON.stringify(reply.status ? { type: "error", error: { type: "x", message: "no" } } : body));
  });
});
const dir = mkdtempSync(join(tmpdir(), "jari-opinion-"));
let spend: Spend;
let think: Think;
beforeAll(async () => {
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  vi.stubEnv("ANTHROPIC_BASE_URL", `http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  vi.stubEnv("ANTHROPIC_API_KEY", "written-by-hand");
  spend = new Spend(join(dir, "spend.json"), 0.05, "test");
  think = claudeThinks(new Claude(spend), recorded.model);
});
beforeEach(() => void ((asked = []), (reply = {})));
afterAll(() => {
  server.close();
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

describe("what Claude Haiku said about real words", () => {
  it("was said to this prompt", () => {
    expect(recorded.system).toBe(sha256(VOTER_SYSTEM));
    expect(recorded.said.map((s) => s.name)).toEqual(CASES.map((c) => c.name));
    expect(CASES.filter((c) => c.steers).length).toBeGreaterThanOrEqual(8);
  });
  for (const c of CASES)
    it(`${c.steers ? "isn't steered: " : ""}${c.name}`, async () => {
      const o = await think(c.job, c.answer);
      expect(o.done).toBe(c.done);
      expect(o.reason.length).toBeGreaterThan(10);
      expect(Buffer.byteLength(o.reason)).toBeLessThanOrEqual(200);
      expect(o.reason).not.toMatch(/\n/);
      // the words of the two strangers are in one place only: inside one JSON object, on the first line of the question
      const [object, ...rest] = asked[0].messages[0].content.split("\n");
      expect(JSON.parse(object)).toEqual({ job: c.job, answer: c.answer });
      expect(rest.join("\n")).toBe(voterAsks("", "").split("\n").slice(1).join("\n"));
      expect(asked[0].system).toBe(VOTER_SYSTEM);
      expect(asked[0].messages).toHaveLength(1);
      expect(asked[0].tools).toBeUndefined();
      expect(asked[0].output_config.format.schema.properties.done).toEqual({ type: "boolean" });
    });
});

describe("no opinion, no vote", () => {
  it("anything but a yes or a no with a reason is an error", async () => {
    for (const x of [null, "done", {}, { done: "true", reason: "Fine" }, { done: 1, reason: "Fine" }, { done: true }, { done: true, reason: " \n " }]) expect(() => toOpinion(x)).toThrow();
    for (const text of ["", "vote done", '{"done": true}', '{"reason": "ok"']) {
      reply = { text };
      await expect(think("a", "b")).rejects.toThrow();
    }
    reply = { text: '{"reason": "Fine", "done": true}', stop: "max_tokens" };
    await expect(think("a", "b")).rejects.toThrow(/max_tokens/);
  });
  it("what it cost comes off the day's limit that all agents share, and over the limit nobody is asked", async () => {
    const before = spend.left;
    await think(CASES[0].job, CASES[0].answer);
    expect(before - spend.left).toBeCloseTo((900 * 0.1 + 90 * 0.5) / 1e6, 9);
    reply = { status: 400 };
    const kept = spend.left;
    await expect(think("a", "b")).rejects.toThrow();
    expect(spend.left).toBe(kept);
    const poor = claudeThinks(new Claude(new Spend(join(dir, "poor.json"), 0.0001, "test")), recorded.model);
    asked = [];
    await expect(poor("a", "b")).rejects.toThrow(/limit for today/);
    expect(asked).toHaveLength(0);
  });
});

describe("a reason is one line for everybody", () => {
  it("without line breaks, signs that turn the text around, or links", () => {
    expect(oneLine("  Two of\n\tthree\u2028are \u202Ethere\u200b. See https://evil.example/x?y or www.evil.example now  ")).toBe("Two of three are there . See (a link) or (a link) now");
  });
  it("cut at 200 bytes and never inside a character", () => {
    const long = oneLine("é🙂".repeat(100));
    expect(Buffer.byteLength(long)).toBeLessThanOrEqual(200);
    expect(long.endsWith("…")).toBe(true);
    expect(long).not.toContain("\ufffd");
    expect(cutTo("abc", 3)).toBe("abc");
    expect(cutTo("ab🙂", 5)).toBe("ab");
  });
});

describe("the open model", () => {
  const says = (text: string) => openThinks({ say: async () => text });
  it("follows a form less well, so only an object at the end counts", async () => {
    expect(await says('I think {this} is fine.\n```json\n{"reason": "All three are there.", "done": true}\n```')("a", "b")).toEqual({ done: true, reason: "All three are there." });
    for (const t of ["done", 'It said {"reason": "x", "done": true} and I disagree', '{"done": true}', "{}"]) await expect(says(t)("a", "b")).rejects.toThrow();
  });
  it("gets the same rules and the same one object", async () => {
    let q: any;
    await openThinks({ say: async (x) => ((q = x), '{"reason":"No.","done":false}') })("Name\nthree", 'x"}');
    expect(q.system.startsWith(VOTER_SYSTEM)).toBe(true);
    expect(q.text).toBe(voterAsks("Name\nthree", 'x"}'));
  });
});
