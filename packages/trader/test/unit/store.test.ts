import { mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Keypair } from "@stellar/stellar-sdk";
import { pack, unpack } from "@jari/node";
import type { CallMessage } from "@jari/sdk";
import { Store, callsUrl, post, tell, type Secret } from "../../src/index.js";

let dir: string;
beforeEach(() => (dir = mkdtempSync(join(tmpdir(), "jari-trader-"))));
afterEach(() => rmSync(dir, { recursive: true, force: true }));
const secret = (index: number, seal = String(index)): Secret => ({ index, seal, coin: "BTC", up: true, salt: "00", why: "x" });
const message = (index: number) => ({ v: 1, agent: "trend", index, record: { contract: "C", owner: "G", n: 0 } }) as CallMessage;

describe("an agent's folder", () => {
  it("keeps the same key, and only its owner can read any file in it", () => {
    const s = new Store(join(dir, "trend"));
    const key = s.key().publicKey();
    s.keep(secret(0));
    s.saveEvents([]);
    s.saveOutbox({ next: 1, waiting: [] });
    s.saveSealed([]);
    expect(new Store(s.dir).key().publicKey()).toBe(key);
    const files = readdirSync(s.dir);
    expect(files.sort()).toEqual(["agent.secret", "calls.json", "events.json", "outbox.json", "sealed.json"]);
    for (const f of files) expect(statSync(join(s.dir, f)).mode & 0o777).toBe(0o600);
    expect(statSync(s.dir).mode & 0o777).toBe(0o700);
  });
  it("says so when it can't be written, and what was there stays readable", () => {
    const s = new Store(join(dir, "trend"));
    s.keep(secret(0));
    mkdirSync(join(s.dir, "calls.json.new")); // in the way of the write, for every user: root may write to a read-only folder
    expect(() => s.keep(secret(1))).toThrow(/EISDIR/);
    expect(s.secrets()).toEqual([secret(0)]);
  });
  it("never drops a salt, even when a number is sealed twice", () => {
    const s = new Store(dir);
    s.keep(secret(0, "a"));
    s.keep(secret(0, "b"));
    expect(new Store(dir).secrets().map((x) => x.seal)).toEqual(["a", "b"]);
  });
});

describe("a move to another computer", () => {
  const at = Math.floor(Date.now() / 1000);
  const owned = () => {
    mkdirSync(join(dir, "node"));
    writeFileSync(join(dir, "node/owner.secret"), Keypair.random().secret(), { mode: 0o600 });
    const s = new Store(join(dir, "trader/trend"));
    const key = s.key().publicKey();
    s.keep(secret(7));
    s.saveOutbox({ next: 7, waiting: [message(6)] });
    return { s, key };
  };
  it("carries the key, the salts and what the renters still have to hear", () => {
    const { s, key } = owned();
    s.saveEvents([{ kind: "commit", data: "AAAA", tx: "ab", ledger: 9 }]);
    s.saveSealed([{ index: 7, endsAt: at + 7200, openBy: at + 18_000 }]);
    const there = join(dir, "there");
    unpack(pack(dir, ["there"]), there);
    const t = new Store(join(there, "trader/trend"));
    expect(t.key().publicKey()).toBe(key);
    expect([t.secrets(), t.events(), t.outbox()]).toEqual([s.secrets(), s.events(), s.outbox()]);
  });
  it("is held up while a call has to be opened within the hour, and names it", () => {
    owned().s.saveSealed([{ index: 7, endsAt: at - 9000, openBy: at + 1800 }]);
    expect(() => pack(dir)).toThrow(/The first, trend 7,/);
  });
});

describe("telling the owner's server", () => {
  // a real HTTP server on this computer that answers what the test says
  let server: Server;
  let url: string;
  let answers: number[];
  let got: { auth?: string; index: number }[];
  let owner: string;
  beforeEach(async () => {
    [answers, got] = [[], []];
    owner = message(0).record.owner;
    server = createServer((q, r) => {
      if (q.url === "/health") return void r.end(JSON.stringify({ ok: true, owner }));
      let body = "";
      q.on("data", (b) => (body += b)).on("end", () => {
        got.push({ auth: q.headers.authorization, index: JSON.parse(body).index });
        r.writeHead(answers.shift() ?? 200).end("because");
      });
    });
    await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/calls`;
    mkdirSync(join(dir, "node"));
    writeFileSync(join(dir, "node/calls.token"), "tok\n");
  });
  afterEach(() => new Promise((ok) => server.close(ok)));
  const box = () => {
    const s = new Store(join(dir, "trader/trend"));
    s.saveOutbox({ next: 3, waiting: [message(0), message(1), message(2)] });
    return s;
  };

  it("sends the oldest first, with the token, and forgets what was taken", async () => {
    const s = box();
    expect(await tell(s, (m) => post(m, dir, url), () => {})).toEqual({ is: "taken" });
    expect(got).toEqual([0, 1, 2].map((index) => ({ auth: "Bearer tok", index })));
    expect(s.outbox()).toEqual({ next: 3, waiting: [] });
  });
  it("503 and 403 are tried again later, and nothing behind them jumps the line", async () => {
    for (const code of [503, 403, 500]) {
      const s = box();
      answers = [200, code];
      expect(await tell(s, (m) => post(m, dir, url), () => {})).toEqual({ is: "later", why: `HTTP ${code} because` });
      expect(s.outbox().waiting.map((m) => m.index)).toEqual([1, 2]);
    }
  });
  it("400 is said and not sent again", async () => {
    const s = box();
    const said: string[] = [];
    answers = [400];
    await tell(s, (m) => post(m, dir, url), (t) => said.push(t));
    expect(said).toEqual(["the owner's server refused call 0: HTTP 400 because", "the renters have call 1", "the renters have call 2"]);
    expect(s.outbox().waiting).toEqual([]);
  });
  it("a server that is off, or was never started, is 'later'", async () => {
    expect(await post(message(0), dir, "http://127.0.0.1:9/calls")).toMatchObject({ is: "later" });
    rmSync(join(dir, "node/calls.token"));
    expect(await post(message(0), dir, url)).toEqual({ is: "later", why: "the owner's server hasn't been started yet" });
    expect(got).toEqual([]);
  });
  it("another owner's server on that port gets neither the call nor the token", async () => {
    owner = "somebody else";
    expect(await post(message(0), dir, url)).toEqual({ is: "later", why: `${new URL(url).host} isn't this owner's server` });
    expect(got).toEqual([]);
  });
  it("finds the server on the port it wrote down, or on 8790", () => {
    expect(callsUrl(dir)).toBe("http://127.0.0.1:8790/calls");
    writeFileSync(join(dir, "node/port"), "8792");
    expect(callsUrl(dir)).toBe("http://127.0.0.1:8792/calls");
  });
  it("a call that is sealed while another is being sent stays in the box", async () => {
    const s = box();
    await tell(s, async (m) => {
      if (m.index === 0) s.saveOutbox({ next: 4, waiting: [...s.outbox().waiting, message(3)] });
      return { is: "taken" };
    }, () => {});
    expect(s.outbox()).toEqual({ next: 4, waiting: [message(3)] });
  });
});
