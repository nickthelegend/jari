/** Temporary volume and offline event pages. The HTTP test uses the real local server. */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { connect, packagedArchive, type Deployment } from "@jari/sdk";
import deployment from "../../../../deployments/testnet.json" with { type: "json" };
import type { Desk } from "../../src/desk.js";
import { serve } from "../../src/server.js";
import { SettlementStore } from "../../src/settlements.js";
import type { Weights } from "../../src/weights.js";

const dirs: string[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
function setup() {
  const dir = mkdtempSync(join(tmpdir(), "jari-index-"));
  dirs.push(dir);
  const file = join(dir, "settlements.json");
  const c = connect(deployment as Deployment);
  const saved = packagedArchive(c)!;
  const health = { oldestLedger: saved.through, latestLedger: saved.through + 10 };
  vi.spyOn(c.chain.server, "getHealth").mockResolvedValue(health as never);
  const events = vi.spyOn(c.chain.server, "getEvents").mockImplementation(async () => ({
    events: [], latestLedger: health.latestLedger, cursor: ((BigInt(health.latestLedger + 1) << 32n) - 1n) + "-4294967295",
  }) as never);
  const say = vi.fn();
  return { health, saved, events, say, file, open: () => new SettlementStore(c, say, file) };
}

describe("the team's settlement list", () => {
  it("restarts from the last renamed checkpoint, ignoring an interrupted write", async () => {
    const { health, saved, events, say, file, open } = setup();
    const store = open();
    expect(store.archive).toEqual(saved);
    await store.refresh();
    writeFileSync(file + ".new", "{");
    const restarted = open();
    expect(restarted.archive).toEqual({ ...saved, through: health.latestLedger });
    const startLedger = ++health.latestLedger;
    await restarted.refresh();
    expect(events.mock.lastCall![0]).toMatchObject({ startLedger, endLedger: startLedger + 1 });
    expect(open().archive?.through).toBe(startLedger);
    expect(say).not.toHaveBeenCalled();
  });
  it("keeps the last good file and retries from there after a failed scan", async () => {
    const { health, events, say, file, open } = setup();
    const store = open();
    await store.refresh();
    const before = readFileSync(file, "utf8");
    const next = ++health.latestLedger;
    events.mockRejectedValueOnce(new Error("Offline."));
    await store.refresh();
    expect(say).toHaveBeenCalledTimes(1);
    expect(readFileSync(file, "utf8")).toBe(before);
    expect(store.archive?.through).toBe(next - 1);
    await store.refresh();
    expect(store.archive?.through).toBe(next);
  });
  it("does not publish an update if it cannot write the file", async () => {
    const { health, say, file, open } = setup();
    const store = open();
    await store.refresh();
    const prior = store.archive;
    health.latestLedger++;
    mkdirSync(file + ".new");
    await store.refresh();
    expect(store.archive).toBe(prior);
    expect(open().archive).toEqual(prior);
    expect(say).toHaveBeenCalledTimes(1);
  });
  it("refuses to cross even one expired ledger", async () => {
    const { health, saved, events, say, open } = setup();
    health.oldestLedger = saved.through + 2;
    const store = open();
    await store.refresh();
    expect(store.archive).toEqual(saved);
    expect(events).not.toHaveBeenCalled();
    expect(say.mock.calls[0][0].text).toContain(String(saved.through + 1));
  });
  it("ignores a stale file, the wrong deployment and malformed data", () => {
    const { saved, file, open } = setup();
    for (const data of [{ ...saved, through: saved.through - 1 }, { ...saved, through: saved.through + 1, contracts: [] }, { ...saved, through: saved.through + 1, jobs: [] }]) {
      writeFileSync(file, JSON.stringify(data));
      expect(open().archive).toEqual(saved);
    }
  });
  it("refreshes on listening and serves a cacheable public copy without starting a scan per visit", async () => {
    const { saved, events, health, open } = setup();
    const store = open();
    const server = serve({} as Desk, {} as Weights, undefined, store);
    try {
      await new Promise<void>((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
      const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/settlements`;
      for (let i = 0; i < 2; i++) {
        const r = await fetch(url, { headers: { origin: "https://page.example" } });
        expect(r.headers.get("access-control-allow-origin")).toBe("*");
        expect(r.headers.get("cache-control")).toBe("public, max-age=300");
        expect(await r.json()).toEqual({ ...saved, through: health.latestLedger });
      }
      expect(events).toHaveBeenCalledTimes(1);
    } finally {
      server.closeAllConnections();
      server.close();
    }
  });
});
