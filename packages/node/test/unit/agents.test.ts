/** Agent folders: what is read from them, what is refused and why, and what an agent's tools really do. */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Claude, LocalModel, Proofreader, REPO, Spend, Weights, findAgents, jobBox, makeAgent, parseAgent, sandbox, type RunEvent } from "../../src/index.js";
import { TOOLS, useTool } from "../../src/tools.js";

const dir = mkdtempSync(join(tmpdir(), "jari-agents-"));
process.env.JARI_LOCAL_DIR = join(dir, "local");
afterAll(() => {
  delete process.env.JARI_LOCAL_DIR;
  rmSync(dir, { recursive: true, force: true });
});
const good = (over: Record<string, string | null> = {}, body = "You explain hard text in plain words.") => {
  const keys: Record<string, string | null> = { name: "Plain", job: "Says it in plain words", model: "qwen3.5-2b", price: "0.01", hour: "0.05 for 30", week: "1.00 for 1000", ...over };
  return `---\n${Object.entries(keys).filter(([, v]) => v !== null).map(([k, v]) => `${k}: ${v}`).join("\n")}\n---\n${body}\n`;
};
const parse = (over?: Record<string, string | null>, body?: string) => parseAgent(good(over, body), join(dir, "My Agent"), "AGENT.md");
const engines = () => {
  const weights = new Weights();
  const local = new LocalModel(weights);
  return { local, proof: new Proofreader(local), claude: new Claude(new Spend(join(dir, "spend.json"))) };
};
const put = (name: string, text: string) => {
  mkdirSync(join(dir, name), { recursive: true });
  writeFileSync(join(dir, name, "AGENT.md"), text);
  return join(dir, name);
};

describe("AGENT.md", () => {
  it("is read into prices in USDC units, answers, seats and tools", () => {
    expect(parse({ tools: "read_page, run", seats: "5", model: "claude-haiku-5-5" })).toMatchObject({ id: "my-agent", name: "Plain", unitPrice: 10_000n, hour: { price: 500_000n, calls: 30 }, week: { price: 10_000_000n, calls: 1000 }, seats: 5, tools: ["read_page", "run"], edits: false });
  });
  it("names the line and says what to write instead", () => {
    for (const [over, why] of [
      [{ price: "free" }, "AGENT.md, line 5: price is an amount of USDC, like 0.10"],
      [{ price: "0" }, "line 5: price is an amount"],
      [{ price: "0.0000001" }, "at most 6 decimals"],
      [{ hour: "0.05" }, "line 6: hour is a price and a number of answers, like 0.10 for 20"],
      [{ hour: "0.05 for 0" }, "at least one answer"],
      [{ week: null }, "AGENT.md: week is missing"],
      [{ seats: "2.5" }, "seats is a whole number from 1 to 50"],
      [{ tools: "shell" }, 'there is no tool "shell"; there are read_page, list_files, read_code, run, read_file'],
      [{ colour: "red" }, 'there is no setting "colour"'],
      [{ model: "gpt-9" }, "model is qwen3.5-2b"],
      [{ model: "claude-haiku-5-5", edits: "yes" }, "edits works with qwen3.5-2b only"],
      [{ model: "llama", address: "https://api.example.com/v1" }, "line 8:"],
    ] as const) expect(() => parse(over as Record<string, string | null>), JSON.stringify(over)).toThrow(why);
    expect(() => parse({}, "Hi")).toThrow("write its instructions under the settings");
    expect(() => parseAgent("You explain things.", dir, "AGENT.md")).toThrow("AGENT.md, line 1");
  });
  it("the ones that come with Jari are all good", () => {
    expect(findAgents([join(REPO, "agents")]).map((a) => [a.id, a.trades ? "trades" : a.runs ? "runs" : a.model, a.edits])).toEqual([["foreman", "claude-haiku-5-5", false], ["hunch", "trades", false], ["laggard", "trades", false], ["proofreader", "qwen3.5-2b", true], ["reviewer", "claude-haiku-5-5", false], ["runner", "runs", false], ["snapback", "trades", false], ["trend", "trades", false], ["watcher", "claude-haiku-5-5", false]]);
  });
  it("a trading agent says when its calls come, and has no model or price by the word", () => {
    const text = (over: Record<string, string | null> = {}) => `---\n${Object.entries({ kind: "trades", name: "Trend", job: "Follows the move", every: "120 min from 00:01", hold: "120 min", hour: "0.10", week: "2.00", seats: "10", ...over }).filter(([, v]) => v !== null).map(([k, v]) => `${k}: ${v}`).join("\n")}\n---\nEvery two hours it looks at four coins.`;
    const f = parseAgent(text(), join(dir, "trend"), "AGENT.md");
    expect(f).toMatchObject({ id: "trend", hour: { price: 1_000_000n, calls: 1 }, week: { price: 20_000_000n, calls: 84 }, seats: 10, trades: { every: 7200, from: 60, hold: 7200 } });
    for (const [over, why] of [
      [{ price: "0.01" }, 'there is no setting "price" for a trading agent'],
      [{ every: "2 h" }, "line 5: every is written like 120 min from 00:01"],
      [{ every: "50 min from 00:01" }, "a whole number of times"],
      [{ every: "60 min from 01:01" }, "within its first stretch"],
      [{ hold: "20 min" }, "hold is 30 to 720 min"],
      [{ hold: "31 min" }, "in steps of 5"],
      [{ hold: null }, "hold is missing"],
      [{ hour: "0.10 for 20" }, "hour is an amount of USDC"],
    ] as const) expect(() => parseAgent(text(over as Record<string, string | null>), join(dir, "trend"), "AGENT.md"), JSON.stringify(over)).toThrow(why);
    expect(() => parseAgent(good({ kind: "chats" }), join(dir, "x"), "AGENT.md")).toThrow("kind is trades, runs or hires");
  });
  it("a trading agent says which model makes its calls, or that its own rule does", () => {
    const label = (d: string) => makeAgent(findAgents([join(REPO, d)])[0], engines()).model;
    expect(label("agents/trend")).toEqual({ id: "own", name: "Its own rule", runs: "computer" });
    expect(label("agents/hunch")).toEqual({ id: "claude-haiku-5-5", name: "Claude Haiku 5.5", runs: "api" });
    const text = readFileSync(join(REPO, "agents/hunch/AGENT.md"), "utf8");
    expect(text).toMatch(/^job: An AI picks each call\. It can lose\.$/m); // the page puts the model's name beside it
    expect(() => parseAgent(text.replace("claude-haiku-5-5", "a-better-one"), join(dir, "hunch"), "AGENT.md")).toThrow("line 5: for a trading agent, model is one of claude-haiku-5-5");
  });
  it("the open model sleeps between questions: whoever wakes it reads that, and a stop doesn't wait for it", async () => {
    // everything here is ours but the model itself, which is 1.28 GB: test/testnet/desk.test.ts asks the real one
    class Sleeper extends LocalModel {
      up = false;
      override get awake() {
        return this.up;
      }
      override async wake() {
        await new Promise((r) => setTimeout(r, 40));
        this.up = true;
        this.wokeMs = 6200;
      }
      override async say(q: Parameters<LocalModel["say"]>[0]) {
        q.onText?.("Fine.");
        return "Fine.";
      }
    }
    const local = new Sleeper(new Weights());
    const agent = makeAgent(findAgents([join(REPO, "agents/proofreader")])[0], { ...engines(), local, proof: new Proofreader(local) });
    const read = async (signal = new AbortController().signal) => {
      const notes: string[] = [];
      for await (const e of agent.run("its fine", signal, [])) notes.push(e.type === "tool" ? `${e.ok ? "done" : "now"}: ${e.note}` : e.type);
      return notes;
    };
    expect(await read()).toEqual(["now: Waking up", "done: Woke up in 1 s", "part", "text"]);
    expect(await read()).toEqual(["part", "text"]);
    local.up = false; // five quiet minutes later
    const stop = new AbortController();
    const at = read(stop.signal);
    stop.abort();
    expect(await at).toEqual(["now: Waking up, 6 s last time"]);
  });
  it("a trading agent is on sale only where its trading program has run, and online while it runs", () => {
    const a = makeAgent(findAgents([join(REPO, "agents/trend")])[0], engines());
    const at = join(dir, "local/trader/trend");
    expect([a.here(), a.state().state]).toEqual([false, "offline"]);
    mkdirSync(at, { recursive: true });
    expect([a.here(), a.state()]).toEqual([true, { state: "offline", reason: "Its trading program is off" }]);
    writeFileSync(join(at, "running"), "");
    expect(a.state()).toEqual({ state: "online" });
    utimesSync(join(at, "running"), new Date(), new Date(Date.now() - 40_000));
    expect(a.state().state).toBe("offline");
    expect(() => a.run("Hi", new AbortController().signal, [])).toThrow("answers no questions");
  });
  it("two folders with one name are refused, and so is an empty one", () => {
    const [a, b] = [put("one/same", good()), put("two/same", good())];
    expect(() => findAgents([a, b])).toThrow("two folders are called same");
    mkdirSync(join(dir, "empty"));
    expect(() => findAgents([join(dir, "empty")])).toThrow("has no agent in it");
  });
});

describe("an agent's state", () => {
  it("is offline with the reason when its model has no key", () => {
    delete process.env.ANTHROPIC_API_KEY;
    const [f] = findAgents([put("claude", good({ model: "claude-haiku-5-5" }))]);
    expect(makeAgent(f, engines()).state()).toEqual({ state: "offline", reason: "Its owner hasn't set a model key" });
  });
  it("needs its model when the file isn't there yet, and says how big it is", () => {
    const [f] = findAgents([put("plain", good())]);
    expect(makeAgent(f, engines()).state()).toMatchObject({ state: "needs-model", reason: expect.stringMatching(/GB/) });
  });
  it("small knowledge goes into the instructions; too much for the small model is refused before it is sold", () => {
    const at = put("knows", good());
    mkdirSync(join(at, "knowledge"));
    writeFileSync(join(at, "knowledge/prices.md"), "x".repeat(9001));
    expect(() => makeAgent(findAgents([at])[0], engines())).toThrow("can hold 9,000");
  });
  it("tools and the small model are refused together", () => {
    expect(() => makeAgent(findAgents([put("tooled", good({ tools: "read_page" }))])[0], engines())).toThrow("too small to use tools well");
  });
});

/** A model server this test runs itself: it speaks the open API, so the client is tested on real HTTP. */
describe("a model in another program", () => {
  let srv: Server;
  let base: string;
  const asked: any[] = [];
  beforeAll(async () => {
    srv = createServer((req, res) => {
      let b = "";
      req.on("data", (d) => (b += d)).on("end", () => {
        if (req.url === "/v1/models") return void res.setHeader("content-type", "application/json").end(JSON.stringify({ data: [{ id: "tiny" }] }));
        asked.push(JSON.parse(b));
        res.setHeader("content-type", "text/event-stream");
        for (const t of ["Plain ", "words."]) res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: t } }] })}\n\n`);
        res.end("data: [DONE]\n\n");
      });
    });
    await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}/v1`;
  });
  afterAll(() => srv.close());
  it("is found, answers word by word, and remembers the talk", async () => {
    const a = makeAgent(findAgents([put("open", good({ model: "tiny", address: base }))])[0], engines());
    await a.look!();
    expect(a.state()).toEqual({ state: "online" });
    const history: unknown[] = [];
    let said = "";
    for await (const e of a.run("What is a lien?", new AbortController().signal, history)) if (e.type === "text") said += e.delta;
    expect(said).toBe("Plain words.");
    for await (const _ of a.run("And a deed?", new AbortController().signal, history));
    expect(asked[1].messages.map((m: any) => m.role)).toEqual(["system", "user", "assistant", "user"]);
  });
  it("is offline with the reason when that program is shut or has another model", async () => {
    const other = makeAgent(findAgents([put("other", good({ model: "big", address: base }))])[0], engines());
    await other.look!();
    expect(other.state()).toMatchObject({ state: "offline", reason: expect.stringContaining("big") });
    const shut = makeAgent(findAgents([put("shut", good({ model: "tiny", address: "http://127.0.0.1:9/v1" }))])[0], engines());
    await shut.look!();
    expect(shut.state().state).toBe("offline");
  });
});

describe.skipIf(!sandbox().kind)("tools", () => {
  const use = async (name: string, input: unknown, files: Record<string, string> = {}) => {
    const box = jobBox(files);
    const seen: RunEvent[] = [];
    try {
      const g = useTool(Object.values(TOOLS), { id: "1", name, input }, { signal: new AbortController().signal, box });
      for (;;) {
        const n = await g.next();
        if (n.done) return { seen, result: n.value };
        seen.push(n.value);
      }
    } finally {
      box.end();
    }
  };
  it("runs a command in the job's own folder and hands back what it printed", async () => {
    const { result, seen } = await use("run", { command: "node -e \"console.log(require('fs').readFileSync('question.txt','utf8').length)\"" }, { "question.txt": "seven!!" });
    expect(result.text).toMatch(/^7\n\[exit 0, /);
    expect(seen).toMatchObject([{ note: expect.stringMatching(/^Running node -e/) }, { ok: true }]);
  });
  it("shows the system's own refusal", async () => {
    const secret = join(dir, "owner.secret");
    writeFileSync(secret, "not a real key");
    const { result, seen } = await use("run", { command: `cat '${secret}'` });
    expect(result.text).not.toContain("not a real key");
    if (sandbox().kind === "seatbelt") expect(seen.at(-1)).toMatchObject({ ok: false, denied: expect.stringContaining("Operation not permitted") });
  });
  it("turns down a call that isn't one string", async () => {
    for (const input of [null, {}, { command: 5 }, { command: ["ls"] }, { command: "x".repeat(4001) }]) expect((await use("run", input)).result.ok).toBe(false);
    expect((await use("format_disk", { command: "ls" })).result.text).toContain("there is no such tool");
  });
  it("won't read a page inside the owner's network", async () => {
    for (const url of ["http://127.0.0.1:8790/desk", "http://localhost/", "http://192.168.1.1/", "file:///etc/passwd"]) expect((await use("read_page", { url })).result.ok, url).toBe(false);
  });
});
