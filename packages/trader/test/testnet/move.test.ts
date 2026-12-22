/**
 * The owner's wallet moves to another computer while a trading call is sealed: the real `jari` command, the live record
 * contract, throwaway accounts. The new place has to open that call, and the old one may never seal another.
 * Opening takes at least 40 minutes, so that part is `RUN_LONG=1`.
 */
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { Keypair } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { connect, readAgent, readCalls, type RecordClient } from "@jari/sdk";
import { REPO, isHome } from "@jari/node";
import { Prices, Store, Trader, followTrend, type Agent, type Parts } from "../../src/index.js";

const d = JSON.parse(readFileSync(resolve(REPO, "deployments/testnet.json"), "utf8"));
const { chain, record } = connect(d);
const r = record as RecordClient;
const base = resolve(process.env.JARI_TEST_DIR ?? resolve(REPO, ".jari/tests"));
mkdirSync(base, { recursive: true });
const all = mkdtempSync(join(base, "trader-move-"));
const [here, there] = ["here", "there"].map((x) => join(all, x));

const main = resolve(REPO, "packages/cli/dist/main.js");
const env = (dir: string) => ({ ...process.env, JARI_LOCAL_DIR: dir, JARI_LISTED: "off", JARI_PLANS: "off", JARI_NODE_URL: "" });
const run = (dir: string, args: string[], input = "") =>
  new Promise<{ code: number | null; out: string; err: string }>((ok) => {
    const p = spawn(process.execPath, [main, ...args], { env: env(dir) });
    let [out, err] = ["", ""];
    p.stdout.on("data", (x) => (out += x));
    p.stderr.on("data", (x) => (err += x));
    p.once("exit", (code) => setTimeout(() => ok({ code, out, err }), 50));
    p.stdin.end(input);
  });
/** `jari start` until the wallet is open there, then Ctrl-C: from then on this is where it lives. */
const visit = (dir: string) =>
  new Promise<void>((ok, no) => {
    const p = spawn(process.execPath, [main, "start", "--json", "--port", "0"], { env: env(dir), stdio: ["ignore", "pipe", "pipe"] });
    let text = "";
    const look = async () => {
      const at = /"line":"online at ([^"]+)"/.exec(text)?.[1];
      const now = at && (await fetch(`${at}/agents`).then((x) => x.json() as Promise<{ setup?: string }>, () => null));
      if (now && !now.setup) return void p.kill("SIGINT");
      if (p.exitCode === null) setTimeout(look, 500);
    };
    for (const s of [p.stdout, p.stderr]) s.on("data", (x) => (text += x));
    p.once("exit", (code) => (code === 0 ? ok() : no(new Error(text))));
    void look();
  });
const ownerOf = (dir: string) => Keypair.fromSecret(readFileSync(join(dir, "node/owner.secret"), "utf8").trim());

const quick: Agent = { name: "quick", every: 30, offset: 0, hold: 1_800, sizePct: 10, decide: async (p) => followTrend(await p.recent()) };
const parts = (dir: string): Parts => ({ record: r, prices: new Prices(chain, d.contracts.record.feed), store: new Store(join(dir, "trader/quick")), owner: ownerOf(dir).publicKey(), isHome: () => isHome(chain, ownerOf(dir).publicKey(), dir), say: () => {} });
const due = () => new Promise((ok) => setTimeout(ok, 31_000));
const onChain = async () => (await readAgent(chain, { contract: r.id, owner: ownerOf(here).publicKey(), n: 0 }))!;

describe("a wallet that moves while a call is sealed", () => {
  it("a call is sealed at the old place", async () => {
    await visit(here);
    const t = new Trader(quick, parts(here));
    await t.open(ownerOf(here));
    await t.step();
    expect((await onChain()).open.map((c) => c.index)).toEqual([0]);
  }, 240_000);

  it("the move carries what opens it, says until when, and prints none of it", async () => {
    const left = await run(here, ["move"]);
    expect(left.code, left.err).toBe(0);
    expect(left.err).toMatch(/1 trading call is sealed\. The first, quick 0, has to be opened by \d\d:\d\d UTC: .+ left/);
    const came = await run(there, ["take"], left.out);
    expect(came.code, came.err).toBe(0);
    const [salt] = new Store(join(here, "trader/quick")).secrets().map((s) => s.salt);
    expect(new Store(join(there, "trader/quick")).secrets().map((s) => s.salt)).toEqual([salt]);
    for (const text of [left.err, came.err, came.out]) expect(text).not.toContain(salt);
  }, 60_000);

  it("the old place seals nothing more, and the new one goes on at the next number", async () => {
    await visit(there);
    await due();
    const old = new Trader(quick, parts(here));
    await old.step();
    expect(old.away).toBe(true);
    expect((await onChain()).made).toBe(1);
    const p = parts(there);
    await new Trader(quick, p).step();
    const a = await onChain();
    expect([a.made, a.open.map((c) => c.index)]).toEqual([2, [0, 1]]);
    for (const c of a.open) expect(p.store.secrets().some((s) => s.seal === c.seal)).toBe(true);
  }, 300_000);

  it.runIf(process.env.RUN_LONG)("the new place opens both, in time, and nothing was missed", async () => {
    const p = parts(there);
    const t = new Trader({ ...quick, every: 86_400 }, p);
    for (; (await onChain()).open.length; await new Promise((ok) => setTimeout(ok, 20_000))) await t.step();
    const a = await onChain();
    expect([a.finished, a.missed]).toEqual([2, 0]);
    const { calls, proven } = await readCalls(chain, { contract: r.id, owner: ownerOf(there).publicKey(), n: 0 }, p.store.events());
    expect([proven, ...calls.map((c) => c.state)]).toEqual([true, "opened", "opened"]);
  }, 5_400_000);
});
