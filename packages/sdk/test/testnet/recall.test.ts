/**
 * A record without the public server's events: worked out again from the transactions that Horizon keeps. The events are only held
 * back here, as the server itself does after a week. Everything that is read is the real thing.
 */
import { scValToNative, xdr } from "@stellar/stellar-sdk";
import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { FeedHistory, agentsOf, connect, foldEvents, readCalls, rebuildEvents, recallCalls, wholeFrom, type AgentRecord, type SavedEvent } from "../../src/index.js";

const root = new URL("../../../../", import.meta.url);
const json = (path: string) => JSON.parse(readFileSync(new URL(path, root), "utf8"));
const d = json("deployments/testnet.json");
const copy = json("packages/web/public/records/snapback.json") as { owner: string; events: SavedEvent[] };
const missed = json("runs/miss-2026-12-22T23-51-39-395Z.json");

/** The public server on the day it has dropped every event before this ledger. */
function later(first = Infinity) {
  const { chain } = connect(d);
  const ask = chain.server.getEvents.bind(chain.server);
  chain.server.getEvents = async (q) => {
    const r = await ask(q);
    return { ...r, events: r.events.filter((e) => e.ledger >= first) };
  };
  return chain;
}
let ours: AgentRecord;
beforeAll(async () => {
  ours = (await agentsOf(connect(d).chain, d.contracts.record.contract, copy.owner)).find((a) => a.name === "snapback")!;
});
/** Runs `then` while Horizon's pages behind `path` come changed. */
async function answering(path: string, change: (records: any[]) => any[], then: () => Promise<void>) {
  const real = globalThis.fetch;
  globalThis.fetch = async (...q: Parameters<typeof fetch>) => {
    const r = await real(...q);
    if (!String(q[0]).includes(path)) return r;
    const page = await r.json();
    page._embedded.records = change(page._embedded.records);
    return new Response(JSON.stringify(page), { status: 200 });
  };
  try {
    await then();
  } finally {
    globalThis.fetch = real;
  }
}
/** A call may be made while a test runs: the list up to the hash that was read before it. */
const upTo = (events: SavedEvent[], hash: string) => events.some((_, i) => foldEvents(events.slice(0, i + 1)) === hash);

describe("a record whose events are gone", { timeout: 180_000 }, () => {
  it("comes back from the agent's and Reflector's transactions alone, byte for byte", async () => {
    const chain = later();
    expect((await readCalls(chain, ours)).calls).toEqual([]);
    const events = await rebuildEvents(chain, ours);
    // the first call, opened at a loss, among them: https://stellar.expert/explorer/testnet/tx/d4dedb32ba45ce5b7847b3f50faac5860079206cc3fcd73a86c8b9a1f70e5eb2
    expect(events.slice(0, copy.events.length)).toEqual(copy.events);
    expect(upTo(events, ours.chain)).toBe(true);
  });
  it("closes the gap between a copy and what the server still has", async () => {
    const [saved, gone] = [copy.events.slice(0, 6), copy.events.slice(6, -4)];
    const chain = later(copy.events.at(-4)!.ledger);
    const before = await readCalls(chain, ours, saved);
    expect(gone.length).toBeGreaterThan(4);
    expect([before.proven, wholeFrom(before.calls)]).toEqual([false, false]);
    const after = await recallCalls(chain, ours, saved);
    expect([after.proven, wholeFrom(after.calls)]).toEqual([true, true]);
    expect(after.events.slice(0, copy.events.length)).toEqual(copy.events);
  });
  it("doesn't build on a copy that leaves a loss out", async () => {
    const lie = copy.events.filter((_, i) => i !== 1 && i !== 2);
    const { events, proven } = await recallCalls(later(), ours, lie);
    expect(proven).toBe(true);
    expect(events.slice(0, copy.events.length)).toEqual(copy.events);
  });
  it("finds a missed call too, whoever posted it", async () => {
    const chain = later();
    const [silent] = await agentsOf(chain, d.contracts.record.contract, missed.record.owner);
    const { calls, proven } = await recallCalls(chain, silent);
    expect(proven).toBe(true);
    expect(calls.map((c) => [c.state, c.result, c.closeTx])).toEqual([["missed", -1_000n * 10_000_000n, undefined]]);
  });
  it("takes nothing that the ledger's own hash of a transaction doesn't confirm", async () => {
    // every price five minutes late, as if Reflector had published others
    await answering("/operations?", (records) => {
      const updates = records.map((o) => o.parameters?.[2]);
      return records.map((o, i) => ({ ...o, parameters: o.parameters && [o.parameters[0], o.parameters[1], updates[i - 1] ?? updates[i], o.parameters[3]] }));
    }, async () => {
      const events = await rebuildEvents(later(), ours);
      expect(events).toEqual(copy.events.slice(0, events.length));
      expect(events.length).toBeLessThan(3);
    });
  });
  it("leaves a hole where a call can't be found, and calls nobody a loser for it", async () => {
    // as if somebody else had opened call 3
    const gone = copy.events.findIndex((e, i) => e.kind === "reveal" && i > 5);
    await answering("/transactions?", (records) => records.filter((t) => t.hash !== copy.events[gone].tx), async () => {
      const { calls, events, proven } = await recallCalls(later(copy.events[gone + 3].ledger), ours);
      expect([proven, wholeFrom(calls)]).toEqual([false, false]);
      expect(events.slice(0, gone)).toEqual(copy.events.slice(0, gone));
      expect(events.length).toBeGreaterThan(gone + 2);
      expect(calls.filter((c) => c.state === "missed")).toEqual([]);
    });
  });
  it("says that it can't read, not that there was no price", async () => {
    const { chain } = connect(d);
    const sealed = copy.events[0];
    const opened = copy.events.find((e) => e.kind === "reveal")!; // the same call
    const feed = new FeedHistory(chain, sealed.ledger);
    const [, coin, , , from] = scValToNative(xdr.ScVal.fromXDR(opened.data, "base64")) as [number, string, boolean, Uint8Array, bigint];
    const [, , , , start] = scValToNative(xdr.ScVal.fromXDR(sealed.data, "base64")) as [number, Uint8Array, bigint, bigint, bigint];
    const real = globalThis.fetch;
    globalThis.fetch = async (...q: Parameters<typeof fetch>) => (String(q[0]).includes("/operations?") ? new Response("away", { status: 404 }) : real(...q));
    try {
      for (let i = 0; i < 2; i++) await expect(feed.price(coin, Number(start))).rejects.toThrow("HTTP 404");
    } finally {
      globalThis.fetch = real;
    }
    expect(await feed.price(coin, Number(start))).toBe(BigInt(from));
    expect(await feed.price("NOTHING", Number(start))).toBe(0n);
    expect(await feed.price(coin, 4_000_000_000)).toBe(null);
  });
});
