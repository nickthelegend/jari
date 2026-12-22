import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { Keypair } from "@stellar/stellar-sdk";
import { commitPublicKeyHex, signCommitment, type CallMessage, type Channel, type Sub } from "@jari/sdk";
import { afterAll, describe, expect, it } from "vitest";
import { Channels, Line, MIN_REFUND_WAIT, Pipe, Refused, Subs, Weights, checkChannel, fromHere, type Signed } from "../../src/index.js";
import { costUsd } from "../../src/claude.js";

const dir = mkdtempSync(join(tmpdir(), "jari-node-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const MARKET = "CC4OZF6IZJTKIKI3UYONLKA72VISWXPFVXU4BFREJAZDNUMS2JCTF7F5";
const code = (f: () => unknown) => {
  try {
    f();
  } catch (e) {
    return e instanceof Refused ? e.code : String(e);
  }
  return "accepted";
};

const key = Keypair.random();
const channel = (o: Partial<Channel> = {}) =>
  ({ id: 7n, payer: "GP", payee: "GO", token: "CT", deposit: 100_000n, commitKey: commitPublicKeyHex(key), plan: null, pricePerCall: 10_000n, refundWait: 3600n, settled: 0n, calls: 0, status: "Open", ...o }) as Channel;
const sign = (calls: number, k = key, ch = "7"): Signed => ({ channel: ch, calls, cumulative: String(calls * 10_000), sig: signCommitment(k, MARKET, BigInt(ch), BigInt(calls * 10_000), calls).toString("hex") });

describe("a channel the owner can trust", () => {
  it("refuses one that pays someone else, in another token, at another price, or that can be emptied too fast", () => {
    const check = (o: Partial<Channel>) => code(() => checkChannel(channel(o), "GO", "CT", 10_000n));
    expect(check({})).toBe("accepted");
    expect(check({ payee: "GX" })).toBe("not_payee");
    expect(check({ token: "CX" })).toBe("wrong_token");
    expect(check({ pricePerCall: 1n })).toBe("wrong_price");
    expect(check({ refundWait: MIN_REFUND_WAIT - 1n })).toBe("short_wait");
    expect(check({ status: "Closing" })).toBe("channel_not_open");
    expect(check({ status: "Closed" })).toBe("channel_not_open");
  });
});

describe("signatures while an answer is written", () => {
  const fresh = () => {
    const c = new Channels(join(dir, `${Math.random()}.json`), MARKET);
    c.open(channel(), sign(0));
    return c;
  };
  it("takes a rising total for delivered words only", () => {
    const c = fresh();
    expect(code(() => c.accept(sign(1)))).toBe("too_much");
    c.books["7"].owed = 4;
    expect(code(() => c.accept(sign(3)))).toBe("accepted");
    expect(code(() => c.accept(sign(2)))).toBe("bad_calls");
    expect(code(() => c.accept(sign(5)))).toBe("too_much");
    expect(c.books["7"].signed.calls).toBe(3);
  });
  it("never goes over the deposit, and refuses a wrong amount, key or channel", () => {
    const c = fresh();
    c.books["7"].owed = 50;
    expect(code(() => c.accept(sign(11)))).toBe("over_deposit");
    expect(code(() => c.accept({ ...sign(3), cumulative: "20000" }))).toBe("bad_amount");
    expect(code(() => c.accept({ ...sign(3), cumulative: "3e4" }))).toBe("bad_amount");
    expect(code(() => c.accept(sign(3, Keypair.random())))).toBe("bad_signature");
    expect(code(() => c.accept({ ...sign(3), channel: "8" }))).toBe("unknown_channel");
    expect(code(() => c.accept({ ...sign(3), sig: "nope" }))).toBe("bad_signature");
    // a signature for channel 8 is worth nothing on channel 7
    expect(code(() => c.accept({ ...sign(3, key, "8"), channel: "7" }))).toBe("bad_signature");
  });
  it("needs a valid signature for zero before the first word, so the owner can always send the money back", () => {
    const c = new Channels(join(dir, "zero.json"), MARKET);
    expect(code(() => c.open(channel(), { ...sign(0), sig: "" }))).toBe("bad_signature");
    expect(c.books["7"]).toBeUndefined();
  });
  it("won't restart a channel it lost the book for below what the chain already settled", () => {
    const c = new Channels(join(dir, "lost.json"), MARKET);
    expect(code(() => c.open(channel({ calls: 4 }), sign(2)))).toBe("behind");
    expect(code(() => c.open(channel({ calls: 4 }), sign(4)))).toBe("accepted");
  });
  it("keeps the last signature across a restart", () => {
    const f = join(dir, "keep.json");
    const c = new Channels(f, MARKET);
    c.open(channel(), sign(0)).owed = 5;
    c.accept(sign(5));
    expect(new Channels(f, MARKET).books["7"].signed).toEqual(sign(5));
  });
  it("waits for payment, and gives up in time or when stopped", async () => {
    const c = fresh();
    c.books["7"].owed = 9;
    setTimeout(() => c.accept(sign(1)), 5);
    setTimeout(() => c.accept(sign(2)), 10);
    expect(await c.paidUp("7", 2, 1000)).toBe(true);
    expect(await c.paidUp("7", 3, 20)).toBe(false);
    const stop = new AbortController();
    setTimeout(() => stop.abort(), 5);
    const t = Date.now();
    expect(await c.paidUp("7", 3, 5000, stop.signal)).toBe(false);
    expect(Date.now() - t).toBeLessThan(1000);
  });
});

describe("subscriptions", () => {
  const T = 1_800_000_000;
  const sub = (id: number, o: Partial<Sub> = {}) =>
    ({ id: BigInt(id), plan: 1n, subscriber: "GS", provider: "GO", token: "CT", periods: 3, start: BigInt(T), pricePerPeriod: 500_000n, periodSecs: 3600n, status: "Active", claimed: {}, paid: 1_500_000n, refunded: 0n, createdAt: BigInt(T), ...o }) as Sub;
  const agentOf = (plan: bigint) => (plan === 1n ? { id: "p", seats: 2 } : null);
  const book = () => new Subs(join(dir, `${Math.random()}.json`));
  const use = (period: number) => ({ job: "j", period, words: 9, ending: "finished", questionHash: "a", answerHash: "b", at: "t" });

  it("gives seats to the oldest first and refuses the one bought while full", () => {
    const s = book();
    const all = [sub(1), sub(2), sub(3)];
    const admit = (x: Sub, now = T + 10) => code(() => s.admit({ sub: x, all, seats: 2, calls: 5, now }));
    expect(admit(all[0])).toBe("accepted");
    expect(admit(all[1])).toBe("accepted");
    expect(admit(all[2])).toBe("no_seat");
    expect(admit(all[0], T + 3 * 3600)).toBe("sub_over");
  });
  it("frees a seat when a subscription ends, for whoever buys after that", () => {
    const s = book();
    const all = [sub(1, { periods: 1 }), sub(2), sub(3, { start: BigInt(T + 3600) })];
    expect(s.admit({ sub: all[2], all, seats: 2, calls: 5, now: T + 3700 })).toBe(0);
  });
  it("counts the answers of a period and starts again in the next", () => {
    const s = book();
    for (let i = 0; i < 5; i++) s.add(1n, use(0));
    const x = sub(1);
    expect(code(() => s.admit({ sub: x, all: [x], seats: 2, calls: 5, now: T + 60 }))).toBe("no_answers_left");
    expect(s.admit({ sub: x, all: [x], seats: 2, calls: 5, now: T + 3601 })).toBe(1);
  });
  it("claims a period only after it ended, only if it answered in it, and only once", () => {
    const s = book();
    s.beat("p", T - 30);
    s.beat("p", T + 30);
    const x = sub(1);
    s.add(1n, use(0));
    s.add(1n, use(2));
    const due = (now: number, y = x) => s.due([y], agentOf, now).map((d) => d.period);
    expect(due(T + 3599)).toEqual([]);
    expect(due(T + 3600)).toEqual([0]);
    expect(due(T + 3 * 3600)).toEqual([0, 2]);
    expect(due(T + 3 * 3600, sub(1, { claimed: { 0: "x" } }))).toEqual([2]);
  });
  it("never claims for someone without a seat, or a first period bought while it was offline", () => {
    const s = book();
    s.beat("p", T - 5000);
    for (const id of [1n, 3n]) s.add(id, use(0));
    expect(s.due([sub(1)], agentOf, T + 4000)).toEqual([]);
    s.beat("p", T);
    expect(s.due([sub(1), sub(2), sub(3)], agentOf, T + 4000).map((d) => d.sub.id)).toEqual([1n]);
  });
  it("divides a split one's answers by seat, so a seat that was sold keeps only what was left in it", () => {
    const s = book();
    const x = sub(1);
    const admit = (seat: number, now = T + 60) => code(() => s.admit({ sub: x, all: [x], seats: 2, calls: 5, now, share: { seat, calls: 2 } }));
    for (let i = 0; i < 2; i++) s.add(1n, { ...use(0), seat: 0 });
    expect([admit(0), admit(1), admit(0, T + 3601)]).toEqual(["no_answers_left", "accepted", "accepted"]);
    expect([s.used(1n, 0, 0), s.used(1n, 0, 1), s.used(1n, 0)]).toEqual([2, 0, 2]);
  });
  it("earns a period of a trading agent with the first call its renter saw, and counts each call once", () => {
    const s = book();
    s.beat("p", T);
    const seen = (index: number, period = 0) => s.sawCall(1n, period, { index, hash: "ab".repeat(32) } as CallMessage);
    expect(s.due([sub(1)], agentOf, T + 3600)).toEqual([]);
    expect([seen(4), seen(4), seen(5), seen(5, 1)]).toEqual([true, false, true, true]);
    expect(s.used(1n, 0)).toBe(2);
    expect(s.due([sub(1)], agentOf, T + 3600).map((d) => d.period)).toEqual([0]);
  });
  it("answers each signed question once", () => {
    const s = book();
    s.nonce("sub:1", 5);
    expect(code(() => s.nonce("sub:1", 5))).toBe("seen");
    expect(code(() => s.nonce("sub:1", 4))).toBe("seen");
    expect(code(() => s.nonce("sub:2", 4))).toBe("accepted");
    expect(code(() => s.nonce("sub:1", 1.5))).toBe("seen");
  });
});

describe("the owner's own page", () => {
  const req = (o: { ip?: string; host?: string; origin?: string; xff?: string }) =>
    ({ socket: { remoteAddress: o.ip ?? "127.0.0.1" }, headers: { host: o.host ?? "localhost:8790", ...(o.origin ? { origin: o.origin } : {}), ...(o.xff ? { "x-forwarded-for": o.xff } : {}) } }) as any;
  it("opens only from this computer", () => {
    expect(fromHere(req({}))).toBe(true);
    expect(fromHere(req({ origin: "http://localhost:5188" }))).toBe(true);
    expect(fromHere(req({ ip: "::ffff:127.0.0.1" }))).toBe(true);
    expect(fromHere(req({ ip: "10.0.0.4" }))).toBe(false);
    expect(fromHere(req({ host: "evil.example" }))).toBe(false);
    expect(fromHere(req({ origin: "https://evil.example" }))).toBe(false);
    expect(fromHere(req({ origin: "http://localhost.evil.example" }))).toBe(false);
    expect(fromHere(req({ xff: "1.2.3.4" }))).toBe(false);
  });
});

describe("the model file", () => {
  const data = Buffer.from("not really a model, but bytes all the same".repeat(4000));
  const sha = createHash("sha256").update(data).digest("hex");
  const host = async (bytes: Buffer, first: "whole" | "cut" | "quiet" = "whole", bad = 1) => {
    let n = 0;
    const s = createServer((req, res) => {
      const from = Number(/bytes=(\d+)-/.exec(req.headers.range ?? "")?.[1] ?? 0);
      const part = bytes.subarray(from);
      res.writeHead(from ? 206 : 200, { "content-length": part.length });
      if (first !== "whole" && n++ < bad) {
        res.write(part.subarray(0, 60_000));
        // cut: the line breaks; quiet: it stays open and nothing more comes
        if (first === "cut") setTimeout(() => res.destroy(), 30);
      } else res.end(part);
    });
    await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
    return { url: `http://127.0.0.1:${(s.address() as any).port}/m`, close: () => new Promise((r) => (s.closeAllConnections(), s.close(r))) };
  };
  it("arrives only when asked for, and counts only when its hash matches", async () => {
    const h = await host(data);
    const f = join(dir, "m1.gguf");
    const w = new Weights({ bytes: data.length, sha256: sha, url: h.url }, f);
    expect([w.state, existsSync(f)]).toEqual(["missing", false]);
    await w.get();
    expect([w.state, w.got, w.error]).toEqual(["ready", data.length, null]);
    expect(readFileSync(f).equals(data)).toBe(true);
    expect(new Weights({ bytes: data.length, sha256: sha, url: h.url }, f).state).toBe("ready");
    await h.close();
  });
  it.each(["cut", "quiet"] as const)("carries on by itself when the download is %s", async (how) => {
    const h = await host(data, how, 2);
    const w = new Weights({ bytes: data.length, sha256: sha, url: h.url, quietMs: 300, retryMs: 20 }, join(dir, `m2-${how}.gguf`));
    await w.get();
    expect([w.state, w.got, w.error]).toEqual(["ready", data.length, null]);
    await h.close();
  });
  it("gives up when nothing arrives any more, and says so", async () => {
    const h = await host(data);
    await h.close();
    const w = new Weights({ bytes: data.length, sha256: sha, url: h.url, retryMs: 5 }, join(dir, "m4.gguf"));
    await w.get();
    expect([w.state, w.error]).toEqual(["missing", "The connection to the model's host broke. Try again: it carries on where it stopped."]);
  });
  it("deletes a file with the right size and the wrong bytes", async () => {
    const wrong = Buffer.from(data);
    wrong[1234] ^= 1;
    const h = await host(wrong);
    const f = join(dir, "m3.gguf");
    const w = new Weights({ bytes: data.length, sha256: sha, url: h.url }, f);
    await w.get();
    expect(w.state).toBe("missing");
    expect(w.error).toMatch(/not the published one/);
    expect(existsSync(f) || existsSync(`${f}.part`)).toBe(false);
    // the same file put there by hand is checked too
    writeFileSync(f, wrong);
    const again = new Weights({ bytes: data.length, sha256: sha, url: h.url }, f);
    await again.settled();
    expect(again.state).toBe("missing");
    await h.close();
  });
});

describe("waiting lines", () => {
  it("answers in order, and someone who gives up leaves the line", async () => {
    const line = new Line(1);
    const seen: number[] = [];
    let go = () => {};
    const first = line.run(() => new Promise<void>((r) => (go = r)));
    const quit = new AbortController();
    const second = line.run(async () => void seen.push(2), quit.signal);
    const third = line.run(async () => void seen.push(3));
    expect(line.ahead).toBe(3);
    quit.abort();
    await expect(second).rejects.toThrow("stopped while waiting");
    expect(line.ahead).toBe(2);
    go();
    await Promise.all([first, third]);
    expect(seen).toEqual([3]);
    expect(line.ahead).toBe(0);
  });
  it("hands on what was said before a failure", async () => {
    const p = new Pipe<string>();
    p.push("a");
    setTimeout(() => (p.push("b"), p.end(new Error("cut"))), 5);
    const got: string[] = [];
    await expect((async () => { for await (const x of p) got.push(x); })()).rejects.toThrow("cut");
    expect(got).toEqual(["a", "b"]);
  });
});

describe("the owner's bill", () => {
  it("counts what the cache wrote and read, and the dearer price of a long prompt", () => {
    const u = { input_tokens: 1_000_000, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
    expect(costUsd("claude-sonnet-5-6", u)).toBeCloseTo(2, 9);
    expect(costUsd("claude-haiku-5-5", u)).toBeCloseTo(0.5, 9);
    expect(costUsd("claude-haiku-5-5", { ...u, input_tokens: 10_000, cache_creation_input_tokens: 40_000, cache_read_input_tokens: 50_000 })).toBeCloseTo(0.001 + 0.005 + 0.0005, 9);
    expect(costUsd("claude-haiku-5-5", { ...u, input_tokens: 10_000, cache_creation_input_tokens: 40_000, cache_read_input_tokens: 50_001 })).toBeCloseTo(0.005 + 0.025 + 0.00250005, 9);
  });
});
