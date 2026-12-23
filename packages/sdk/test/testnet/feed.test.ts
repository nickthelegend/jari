/** What the page shows a renter while a call runs, on a call that is over: there the contract has said what is right. */
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { RECORD, agentsOf, connect, markAt, marksBetween, outcome, readCalls, type Coin } from "../../src/index.js";

const d = JSON.parse(readFileSync(new URL("../../../../deployments/testnet.json", import.meta.url), "utf8"));
const { chain } = connect(d);
const feed = d.contracts.record.feed as string;
const OWNER = "GB3T3ZH6GXEEN6CLTXQOQDLA6D7DYSDIS3E5O6X2H3J3KDUAFGWGC5NN";

it("a call's prices and its result are the ones the contract used", { timeout: 120_000 }, async () => {
  const agents = await agentsOf(chain, d.contracts.record.contract, OWNER);
  const calls = (await Promise.all(agents.map((a) => readCalls(chain, a)))).flatMap((l) => l.calls);
  const c = calls.filter((x) => x.state === "opened").sort((a, b) => b.endsAt - a.endsAt)[0];
  const coin = c.coin as Coin;
  const marks = await marksBetween(chain, feed, coin, c.startsAt, c.endsAt);
  expect(marks[0].at).toBe(c.startsAt);
  expect(marks.at(-1)!.at).toBe(c.endsAt);
  expect(marks.length).toBeLessThanOrEqual((c.endsAt - c.startsAt) / RECORD.tick + 1);
  expect(Number(marks[0].price) / 1e14).toBe(c.startPrice);
  expect(Number(marks.at(-1)!.price) / 1e14).toBe(c.endPrice);
  expect(outcome(c.size, c.up!, marks[0].price, marks.at(-1)!.price)).toBe(c.result);

  // looked at again with what is already here, and in the middle of the call
  const half = c.startsAt + (c.endsAt - c.startsAt) / 2;
  const early = await marksBetween(chain, feed, coin, c.startsAt, half);
  expect(early.at(-1)!.at).toBeLessThanOrEqual(half);
  expect(await marksBetween(chain, feed, coin, c.startsAt, c.endsAt, early)).toEqual(marks);
  // a price from the future doesn't exist
  expect(await markAt(chain, feed, coin, Math.ceil(Date.now() / 300_000) * 300 + 600)).toBeNull();
});
