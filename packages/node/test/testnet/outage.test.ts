/**
 * The owner's server when testnet goes away: every answer here is the real testnet's, passed on by a cable that the test pulls.
 * It counts Snapback's seats at 07:36 UTC on Dec 23 2026, when all ten were taken. It only reads, and needs no key. The ledger has gone
 * on since: a server whose clock is set back also counts the rentals that came later, so the test counts those on the ledger too.
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { endOf, seated } from "@jari/sdk";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { deployment } from "../../src/index.js";
import { deskAt } from "../outage.js";

const FULL = Date.UTC(2026, 11, 23, 7, 36);
const SNAPBACK = { owner: "GB3T3ZH6GXEEN6CLTXQOQDLA6D7DYSDIS3E5O6X2H3J3KDUAFGWGC5NN", plans: { hour: "30", week: "29" } };
let cable: "in" | "cut" | "silent" = "in";
let passed = 0;
let line: Server;
let rpc: string;
const fresh = () => deskAt(rpc, SNAPBACK.owner, SNAPBACK.plans);
const later = (secs: number) => vi.setSystemTime(FULL + secs * 1000);
type Ask = ReturnType<typeof deskAt>["ask"];
/** Asks until the count is new. Not expect.poll: that moves the faked clock. */
async function counted(ask: Ask) {
  for (let i = 0; i < 100; i++) {
    const { seats } = await ask();
    if (seats.age === 0) return seats;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error("no new count in 20 s");
}

beforeAll(async () => {
  line = createServer(async (q, a) => {
    if (cable === "cut") return void q.socket.destroy();
    const body: Buffer[] = [];
    for await (const x of q) body.push(x as Buffer);
    if (cable === "silent") return;
    const r = await fetch(deployment().rpc, { method: "POST", headers: { "content-type": "application/json" }, body: Buffer.concat(body) });
    passed++;
    a.writeHead(r.status, { "content-type": "application/json" }).end(Buffer.from(await r.arrayBuffer()));
  });
  await new Promise<void>((r) => line.listen(0, "127.0.0.1", r));
  rpc = `http://127.0.0.1:${(line.address() as AddressInfo).port}`;
});
afterAll(() => (vi.useRealTimers(), line.closeAllConnections(), line.close()));
beforeEach(() => {
  cable = "in";
  vi.useFakeTimers({ toFake: ["Date"], now: FULL }); // only the clock on the wall: waiting still takes its time
});

describe.each(["cut", "silent"] as const)("the line is %s", (how) => {
  it("answers from its last count at once, says how old it is, and drops it after ten minutes", async () => {
    const { c, ask } = fresh();
    // the same count, made here
    const theirs = (await c.market.allSubs()).filter((s) => s.provider === SNAPBACK.owner && Object.values(SNAPBACK.plans).includes(String(s.plan)));
    const there = theirs.filter((s) => Number(s.start) * 1000 <= FULL && endOf(s) * 1000 > FULL);
    expect(there.length).toBe(10);
    const taken = 10 + seated(theirs, 10).filter((s) => Number(s.start) * 1000 > FULL).length;
    expect(await counted(ask)).toEqual({ total: 10, taken, age: 0 });

    cable = how;
    for (const secs of [20, 40, 540, 600]) {
      later(secs);
      const { state, seats, ms } = await ask();
      expect(state).toBe("online");
      expect(seats).toMatchObject({ total: 10, age: secs });
      expect(ms).toBeLessThan(100); // it doesn't wait for testnet at all
      if (secs === 540) expect(seats.taken).toBe(taken);
    }
    later(601);
    const old = await ask();
    expect(old.seats).toEqual({ total: 10, taken: null });
    expect(old.ms).toBeLessThan(2000);

    cable = "in";
    later(620);
    expect(await counted(ask)).toMatchObject({ total: 10, taken: expect.any(Number) });
  }, 90_000);
});

it("a newer count is read behind the answer, not in front of it", async () => {
  const { ask } = fresh();
  await counted(ask);
  const was = passed;
  later(16);
  const first = await ask();
  expect([first.seats.age, first.ms < 100, passed]).toEqual([16, true, was]);
  await counted(ask);
  expect(passed).toBeGreaterThan(was);
}, 60_000);
