/**
 * Hunch without a paid call. The answers here are WRITTEN BY HAND and served by a small server on this computer in place of
 * the API: they show what this program does with an answer, and nothing about what Claude would say. The one real
 * exchange, a key that Anthropic refuses, is in test/testnet/hunch.test.ts.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { History, Prices } from "../../src/prices.js";

const usage = { input_tokens: 2000, output_tokens: 400, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
let reply: { status?: number; body: object };
const answer = (text: string, stop_reason = "end_turn") => ({ body: { id: "by-hand", type: "message", role: "assistant", model: "claude-haiku-5-5", stop_reason, usage, content: [{ type: "thinking", thinking: "", signature: "" }, { type: "text", text }] } });
let asked: any[] = [];
const server = createServer((req, res) => {
  let s = "";
  req.on("data", (d) => (s += d)).on("end", () => {
    asked.push(JSON.parse(s));
    res.writeHead(reply.status ?? 200, { "content-type": "application/json" }).end(JSON.stringify(reply.body));
  });
});
const h = Object.fromEntries(["BTC", "ETH", "SOL", "XLM"].map((c, i) => [c, [{ at: 1_797_955_200, price: 0.123456789 * 10 ** i }]])) as History;
const prices = { hourly: async () => h, recent: async () => h } as unknown as Prices;
const dir = mkdtempSync(join(tmpdir(), "jari-hunch-"));
let m: typeof import("../../src/hunch.js");
let left: () => number;

beforeAll(async () => {
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  vi.stubEnv("ANTHROPIC_BASE_URL", `http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  vi.stubEnv("ANTHROPIC_API_KEY", "written-by-hand");
  vi.stubEnv("JARI_LOCAL_DIR", dir);
  vi.stubEnv("JARI_DAILY_USD", "0.02");
  m = await import("../../src/hunch.js");
  const { Spend } = await import("@jari/node");
  left = () => new Spend(join(dir, "node/spend.json"), undefined, "test").left;
});
beforeEach(() => void (asked = []));
afterAll(() => {
  server.close();
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

const good = JSON.stringify({ coin: "SOL", direction: "down", why: " It fell\n in each of the last five hours. " });
it("an answer becomes a call, and what it cost comes off the day's limit", async () => {
  const before = left();
  reply = answer(good);
  expect(await m.hunch(prices)).toEqual({ coin: "SOL", up: false, why: "It fell in each of the last five hours." });
  expect(before - left()).toBeCloseTo((2000 * 0.1 + 400 * 0.5) / 1e6, 9);
  expect(asked).toHaveLength(1);
  expect(asked[0].model).toBe("claude-haiku-5-5");
  expect(asked[0].output_config.format.schema.properties.coin.enum).toEqual(["BTC", "ETH", "SOL", "XLM"]);
  expect(asked[0].messages[0].content).toContain("BTC, US dollars, UTC\nby the hour: 16:00 0.1234568\nby five minutes: 16:00 0.1234568");
});
it("Laggard gets the same prices and another task, and its hour", async () => {
  reply = answer(good);
  await m.hunch(prices);
  await m.laggard(prices);
  const [a, b] = asked;
  expect(b.messages).toEqual(a.messages);
  expect(a.system).toContain("higher or lower two hours from now");
  expect(b.system).toContain("higher or lower one hour from now");
  expect(b.system).toContain("behind the other three catches up");
  expect(a.system).not.toContain("catches up");
});
it("a refusal, an answer cut short and an answer that isn't a call are errors, and never a call", async () => {
  for (const [r, why] of [
    [answer("", "refusal"), "gave no call (refusal)"],
    [answer(good.slice(0, 20), "max_tokens"), "gave no call (max_tokens)"],
    [answer('{"coin":"DOGE","direction":"up","why":"x"}'), "isn't a call"],
    [answer("buy SOL"), "JSON"],
  ] as const) {
    reply = r;
    await expect(m.hunch(prices)).rejects.toThrow(why);
  }
});
it("the API's own errors cost nothing when it did no work, and are not tried again at once", async () => {
  const before = left();
  reply = { status: 401, body: { type: "error", error: { type: "authentication_error", message: "by hand" } } };
  await expect(m.hunch(prices)).rejects.toThrow("the owner's API key was refused");
  reply = { status: 429, body: { type: "error", error: { type: "rate_limit_error", message: "by hand" } } };
  await expect(m.hunch(prices)).rejects.toThrow(/429/);
  expect(asked).toHaveLength(2);
  expect(left()).toBeCloseTo(before, 9);
});
it("with the day's limit used up it asks nothing", async () => {
  reply = { status: 500, body: { type: "error", error: { type: "api_error", message: "by hand" } } };
  // nobody can tell what a broken answer cost, so each counts in full
  for (let i = 0; i < 20 && left() > 0.0015; i++) await m.hunch(prices).catch(() => {});
  asked = [];
  await expect(m.hunch(prices)).rejects.toThrow("limit for today, so it skips this call");
  expect(asked).toEqual([]);
});
it("only a coin, a direction and a reason make a call", () => {
  for (const x of [null, "SOL", {}, { coin: "SOL", direction: "flat", why: "x" }, { coin: "SOL", direction: "up" }, { coin: "SOL", direction: "up", why: " " }]) expect(() => m.toIdea(x)).toThrow("isn't a call");
  expect(m.toIdea({ coin: "SOL", direction: "up", why: "word ".repeat(100) }).why.length).toBeLessThanOrEqual(180);
});
it("is off: it starts by name only, and without a key nothing is started", async () => {
  const { AGENTS } = await import("../../src/rules.js");
  const { start } = await import("../../src/start.js");
  expect(AGENTS.filter((a) => a.off).map((a) => a.name)).toEqual(["hunch", "laggard"]);
  // this folder has no wallet, so a start gets no further than that, and says which agents it was about
  await expect(start({ dir })).rejects.toThrow("no owner's wallet");
  vi.stubEnv("ANTHROPIC_API_KEY", "");
  await expect(start({ dir, names: ["hunch"] })).rejects.toThrow("Setup required: hunch needs ANTHROPIC_API_KEY. Nothing was started.");
});
