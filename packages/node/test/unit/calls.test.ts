import { mkdtempSync, readFileSync, statSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Keypair, StrKey } from "@stellar/stellar-sdk";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import type { CallMessage } from "@jari/sdk";
import { Calls, readCall } from "../../src/calls.js";
import type { Desk } from "../../src/desk.js";
import { serve } from "../../src/server.js";
import { Weights } from "../../src/weights.js";

const owner = Keypair.random().publicKey();
const contract = StrKey.encodeContract(Buffer.alloc(32, 7));
const call = (over: Partial<CallMessage> = {}): CallMessage => ({
  v: 1, agent: "trend", record: { contract, owner, n: 0 }, index: 17, coin: "BTC", up: true, salt: "5a".repeat(32), hash: "ab".repeat(32), size: "20000000000",
  committedAt: 1_800_000_000, startsAt: 1_800_000_300, endsAt: 1_800_007_500, openBy: 1_800_018_300, commitTx: "cd".repeat(32), ledger: 6_400_000, why: "BTC rose 1.20% in six hours", ...over,
});

describe("a trading agent hands its calls over", () => {
  let dir: string;
  let calls: Calls;
  let server: Server;
  let url: string;
  let asked: number;
  let ledger: (m: CallMessage) => Promise<string | null>;
  const said: string[] = [];
  const servers: Server[] = [];
  const token = () => readFileSync(join(dir, "calls.token"), "utf8").trim();
  const send = async (body: unknown, headers: Record<string, string> = { authorization: `Bearer ${token()}` }) => {
    const r = await fetch(`${url}/calls`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });
    const text = await r.text();
    said.push(text);
    return { status: r.status, ...JSON.parse(text) } as { status: number; stored?: boolean; error?: string };
  };
  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), "jari-calls-"));
    asked = 0;
    ledger = async () => null;
    calls = new Calls(owner, (m) => (asked++, ledger(m)), dir);
    const desk = { say: (h: { text: string }) => said.push(h.text), owner: { address: owner }, calls } as unknown as Desk;
    server = serve(desk, new Weights());
    servers.push(server);
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => servers.forEach((s) => (s.closeAllConnections(), s.close())));

  it("takes a call that the ledger confirms, once, and still has it after a restart", async () => {
    expect(await send(call())).toEqual({ status: 200, stored: true });
    expect(await send(call())).toEqual({ status: 200, stored: false });
    expect(asked).toBe(1);
    expect(await send(call({ index: 18, hash: "ef".repeat(32) }))).toMatchObject({ status: 200, stored: true });
    const again = new Calls(owner, ledger, dir);
    expect(again.of("trend").map((c) => c.index)).toEqual([18, 17]);
    expect(again.of("trend")[1]).toEqual(call());
    expect(again.recordOf("trend")).toEqual({ contract, owner, n: 0 });
    expect([again.of("snapback"), again.recordOf("snapback")]).toEqual([[], null]);
  });
  it("keeps one copy when the same call arrives twice at once", async () => {
    let read = () => {};
    const slow = new Promise<null>((r) => (read = () => r(null)));
    ledger = () => slow;
    const both = [calls.take(call()), calls.take(call())];
    read();
    expect((await Promise.all(both)).sort()).toEqual([false, true]);
    expect(asked).toBe(2);
    expect(calls.of("trend")).toHaveLength(1);
  });
  it("holds an idle connection for longer than the proxy in front of it does", async () => {
    const r = await fetch(`${url}/record/trend`);
    await r.text();
    expect(Number(/timeout=(\d+)/.exec(r.headers.get("keep-alive") ?? "")?.[1])).toBeGreaterThan(90);
  });
  it("needs this computer and the token", async () => {
    for (const headers of [{}, { authorization: "Bearer " }, { authorization: `Bearer ${"0".repeat(64)}` }, { authorization: token() }, { authorization: `Bearer ${token()}`, "x-forwarded-for": "1.2.3.4" }, { authorization: `Bearer ${token()}`, origin: "https://evil.example" }] as Record<string, string>[]) {
      expect(await send(call(), headers)).toMatchObject({ status: 403 });
    }
    expect(asked).toBe(0);
    expect(calls.of("trend")).toEqual([]);
    await send(call());
    for (const f of ["calls.token", "calls.json"]) expect(statSync(join(dir, f)).mode & 0o77).toBe(0);
  });
  it("refuses another owner's record, a call the ledger denies, and says try again when nobody knows", async () => {
    expect(await send(call({ record: { contract, owner: Keypair.random().publicKey(), n: 0 } }))).toMatchObject({ status: 403 });
    ledger = async () => "another hash is on chain for this call";
    expect(await send(call())).toMatchObject({ status: 400, error: "That call doesn't match the ledger: another hash is on chain for this call." });
    ledger = async () => {
      throw new Error("fetch failed");
    };
    expect(await send(call())).toMatchObject({ status: 503 });
    expect(calls.of("trend")).toEqual([]);
  });
  it("ties a name to the first record it came with, and a number to its first call", async () => {
    await send(call());
    expect(await send(call({ record: { contract, owner, n: 1 }, index: 18 }))).toMatchObject({ status: 400, error: "trend has another record." });
    expect(await send(call({ agent: "snapback", index: 18 }))).toMatchObject({ status: 400, error: "That record belongs to trend." });
    expect(await send(call({ hash: "ef".repeat(32) }))).toMatchObject({ status: 400, error: "Another call has that number." });
    expect(calls.of("trend")).toHaveLength(1);
  });
  it("takes only calls: every field of the right kind, and nothing else kept", async () => {
    const odd: Record<string, unknown> = { v: 2, agent: "../x", index: -1, coin: "btc", up: "yes", salt: "5a", hash: "AB".repeat(32), size: "1.5", committedAt: 0, startsAt: 1.5, endsAt: null, openBy: "1", commitTx: "", ledger: -1, why: 3, record: { contract: owner, owner, n: 0 } };
    for (const [k, v] of Object.entries(odd)) expect([k, (await send({ ...call(), [k]: v })).status]).toEqual([k, 400]);
    for (const bad of ["[]", "7", "null", "{"]) expect((await send(bad)).status).toBe(400);
    expect(asked).toBe(0);
    const kept = readCall({ ...call({ why: `a\nb\u202e${"좋".repeat(300)}` }), extra: 1 })!;
    expect(kept).not.toHaveProperty("extra");
    expect([...kept.why!]).toHaveLength(200);
    expect(kept.why!.startsWith("a b 좋")).toBe(true);
    expect(readCall(call({ why: "  " }))!.why).toBeNull();
  });
  it("never says a sealed call's salt or reason in an answer or a log line", () => {
    expect(said.length).toBeGreaterThan(20);
    for (const s of said) for (const secret of [call().salt, call().why!, '"up"', "BTC"]) expect(s).not.toContain(secret);
  });
});
