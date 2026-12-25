/** On one agent's real record, copied from testnet: test/fixtures/record.json says how. */
import { scValToNative, xdr } from "@stellar/stellar-sdk";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { RECORD, foldEvents, outcome, sealOf, startOf, toAgentRecord, toCalls, type AgentRef, type SavedEvent } from "../../src/index.js";

const f = JSON.parse(readFileSync(new URL("../fixtures/record.json", import.meta.url), "utf8")) as { readAt: number; ref: AgentRef; entry: string; events: SavedEvent[] };
const agent = (now = f.readAt) => toAgentRecord(f.ref, xdr.ScVal.fromXDR(f.entry, "base64"), now);
const calls = toCalls(f.events, f.readAt);
const opened = calls.filter((c) => c.state === "opened");

describe("a real record", () => {
  it("has a call that was opened and one that is still sealed", () => {
    expect(opened.length).toBeGreaterThan(0);
    expect(agent().open.length).toBeGreaterThan(0);
  });
  it("every opened call shows the coin, the direction and the salt its seal was made of", () => {
    for (const c of opened) {
      const parts = { ...f.ref, index: c.index, coin: c.coin!, up: c.up!, salt: c.salt! };
      expect(sealOf(parts)).toBe(c.seal);
      // and nothing else fits: another direction, another number, another agent, another owner's contract
      for (const other of [{ up: !c.up }, { index: c.index + 1 }, { n: f.ref.n + 1 }, { coin: c.coin === "BTC" ? "ETH" : "BTC" }, { owner: agent().signer }]) expect(sealOf({ ...parts, ...other })).not.toBe(c.seal);
    }
  });
  it("starts at the first price whose five minutes all lie after the commit", () => {
    for (const c of calls) {
      expect(c.startsAt).toBe(startOf(c.committedAt));
      expect(c.startsAt - RECORD.tick).toBeGreaterThan(c.committedAt);
    }
  });
  it("the result is what the two prices say, less the cost, never rounded up", () => {
    for (const c of opened) {
      const moved = ((c.up ? c.endPrice! - c.startPrice! : c.startPrice! - c.endPrice!) / c.startPrice!) * Number(c.size);
      const exact = moved - Number(c.size / RECORD.cost);
      expect(Number(c.result)).toBeLessThanOrEqual(exact + 1); // the two prices are doubles here
      expect(Number(c.result)).toBeGreaterThan(exact - 3);
    }
  });
  it("our own arithmetic gives the contract's result to the last digit", () => {
    const revealed = f.events.filter((e) => e.kind === "reveal").map((e) => scValToNative(xdr.ScVal.fromXDR(e.data, "base64")) as [number, string, boolean, Uint8Array, bigint, bigint, bigint, bigint]);
    expect(revealed.length).toBe(opened.length);
    for (const [index, , up, , from, to, result] of revealed) expect(outcome(calls[index].size, up, from, to)).toBe(result);
    // a call can't lose more than its size, however far the price goes
    expect(outcome(1_000n, true, 100n, 1n)).toBe(-991n);
    expect(outcome(1_000n, false, 100n, 900n)).toBe(-1_000n);
  });
  it("the totals are the calls added up", () => {
    const a = agent();
    expect(a.made).toBe(calls.length);
    expect(a.finished).toBe(opened.length);
    expect(a.won).toBe(opened.filter((c) => c.result! > 0n).length);
    expect(a.account).toBe(RECORD.account + opened.reduce((sum, c) => sum + c.result!, 0n));
    expect(a.open.map((c) => c.seal)).toEqual(calls.filter((c) => c.state === "sealed").map((c) => c.seal));
    expect(a.tooEarly).toBe(a.finished < 30);
  });
  it("folds to the hash on chain, and a list with one event left out, moved or changed doesn't", () => {
    const { chain } = agent();
    expect(foldEvents(f.events)).toBe(chain);
    f.events.forEach((_, i) => expect(foldEvents(f.events.filter((_, j) => j !== i))).not.toBe(chain));
    expect(foldEvents([...f.events].reverse())).not.toBe(chain);
    const last = f.events.at(-1)!;
    const bytes = Buffer.from(last.data, "base64");
    bytes[bytes.length - 1] ^= 1;
    expect(foldEvents([...f.events.slice(0, -1), { ...last, data: bytes.toString("base64") }])).not.toBe(chain);
  });
  it("a call nobody opens in time counts as its whole size lost, before anyone posts it", () => {
    const [c] = agent().open;
    const [intime, late] = [agent(c.openBy), agent(c.openBy + 1)];
    expect(intime.missed).toBe(0);
    expect([late.missed, late.unposted, late.account]).toEqual([1, 1, intime.account - c.size]);
    expect(late.finished).toBe(intime.finished + 1);
    const shown = toCalls(f.events, c.openBy + 1).find((x) => x.index === c.index)!;
    expect([shown.state, shown.result, shown.closeTx]).toEqual(["missed", -c.size, undefined]);
    expect(shown.account).toBe(late.account); // so the curve ends where the headline says
  });
});
