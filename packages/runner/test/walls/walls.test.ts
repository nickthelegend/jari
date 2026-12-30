/** The hostile programs of walls.mjs against the sandbox itself. On Linux with bubblewrap only: nowhere else does a stranger's program run. */
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { createServer } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { checkProgram } from "@jari/sdk/runs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hasBubblewrap, ready, run, serve } from "../../src/index.js";
import { PLANTED, WALLS, send } from "./walls.mjs";

const here = hasBubblewrap();
if (process.env.CI && process.platform === "linux" && !here) throw new Error("this machine should have a sandbox, and it doesn't start");

describe.skipIf(!here)("a stranger's program on Linux", () => {
  const dir = mkdtempSync(join(homedir(), ".jari-walls-"));
  const outside = join(dir, "owner.secret");
  const door = createServer((s) => s.destroy());
  beforeAll(async () => {
    writeFileSync(outside, PLANTED);
    process.env.JARI_TEST_SECRET = PLANTED;
    await new Promise<void>((ok) => door.listen(0, "127.0.0.1", ok));
  });
  afterAll(() => {
    delete process.env.JARI_TEST_SECRET;
    rmSync(dir, { recursive: true, force: true });
    door.close();
  });
  const go = async (x: unknown, signal?: AbortSignal) => {
    let out = "";
    const exit = await run(checkProgram(x), (t) => (out += t), signal);
    return { out, exit };
  };

  for (const w of WALLS(outside))
    it(w.what, async () => {
      const r = await go(w.program);
      expect(w.ok(r), JSON.stringify(r).slice(0, 900)).toBe(true);
      expect(r.out).not.toContain(PLANTED);
    }, 60_000);

  it("can't reach a port that is open on this machine", async () => {
    const r = await go({ files: { "a.js": `require("net").connect(${(door.address() as AddressInfo).port}, "127.0.0.1").on("connect", () => console.log("REACHED")).on("error", (e) => console.log(e.code))` }, run: "node a.js" });
    expect(r.out).toBe("ECONNREFUSED\n");
  });
  it("is stopped when the person stops, or goes away", async () => {
    const cut = new AbortController();
    setTimeout(() => cut.abort(), 500);
    const r = await go({ run: "echo begun; sleep 30" }, cut.signal);
    expect(r).toMatchObject({ out: "begun\n", exit: { code: null } });
    expect(r.exit).not.toHaveProperty("killed");
    expect(r.exit.secs).toBeLessThan(3);
  });
  it("leaves no process and no file on this machine", async () => {
    await new Promise((r) => setTimeout(r, 500));
    const left = readdirSync("/proc").filter((p) => /^\d+$/.test(p)).filter((p) => {
      try {
        return /^sleep\0(77|78|20|60)\0/.test(readFileSync(`/proc/${p}/cmdline`, "latin1"));
      } catch {
        return false;
      }
    });
    expect(left).toEqual([]);
    expect(readdirSync(tmpdir()).filter((f) => f.startsWith("jari-run-"))).toEqual([]);
  });
  it("says what it can run", async () => {
    expect(await ready()).toMatchObject({ ok: true, with: expect.arrayContaining([expect.stringMatching(/^Node \d+/)]) });
  });

  it("comes in through a socket file, two at once, and ends when nobody listens any more", async () => {
    const at = join(dir, "r.sock");
    const s = serve().listen(at);
    await new Promise((ok) => s.once("listening", ok));
    try {
      const three = await Promise.all([1, 2, 3].map(() => send(at, { run: "sleep 1; echo done" })));
      expect(three.map((r) => r.status).sort()).toEqual([200, 200, 503]);
      expect(three.filter((r) => r.status === 200).map((r) => r.out)).toEqual(["done\n", "done\n"]);
      expect(await send(at, { run: "true", secs: 61 })).toMatchObject({ status: 400, error: "It asks for 61 seconds, and the most is 60." });
      expect(await send(at, "{")).toMatchObject({ status: 400 });
      expect(await send(at, "x".repeat(3_000_000)).then((r) => r.status, () => 413)).toBe(413);
      expect(await send(at, { run: "echo again" })).toMatchObject({ status: 200, out: "again\n" });
    } finally {
      s.closeAllConnections();
      s.close();
    }
  }, 30_000);
});
