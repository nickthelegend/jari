/** The way a stranger's program takes on the server: over a socket file, into bubblewrap. On Linux only, like that server. */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hasBubblewrap, serve } from "@jari/runner";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Runner } from "../../src/runner.js";
import { agent, go, programs } from "../programs.js";

const can = hasBubblewrap();
if (process.env.CI && process.platform === "linux" && !can) throw new Error("this machine should have a sandbox, and it doesn't start");

describe.skipIf(!can)("through a socket, as from the agents' container", () => {
  const dir = mkdtempSync(join(tmpdir(), "jari-socket-"));
  const at = join(dir, "r.sock");
  let door = serve();
  const open = () => new Promise<void>((ok) => (door = serve()).listen(at, ok));
  const shut = () => new Promise<void>((ok) => (door.closeAllConnections(), door.close(() => ok())));
  beforeAll(open);
  afterAll(async () => {
    await shut();
    rmSync(dir, { recursive: true, force: true });
  });
  programs("over the socket", () => new Runner(at, true));
  it("says it when the container goes away in the middle, and is there again with it", async () => {
    const r = new Runner(at, true);
    await r.look();
    expect(r.state(false)).toEqual({ state: "online" });
    expect(r.with[0]).toMatch(/^Node \d+/);
    const half = go(agent(r), { files: {}, run: "sleep 20" });
    setTimeout(shut, 700);
    await expect(half).rejects.toThrow("stopped in the middle");
    await r.look();
    expect(r.state(false)).toEqual({ state: "offline", reason: "Its container is off" });
    await open();
    await r.look();
    expect((await go(agent(r), "console.log(3)")).out).toBe("3\n");
  }, 30_000);
});
