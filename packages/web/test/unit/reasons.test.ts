import { callTime } from "../../src/data/format";
/**
 * Why an agent made a call is known only to its owner's server. The page's first look at a record is often without that server,
 * because its address comes from the registry a moment later. The events and the reasons are Trend's own, as the public server gave them.
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { foldEvents, type AgentRecord } from "@jari/sdk";
import { afterAll, beforeAll, expect, it } from "vitest";
import saved from "./trend.json" with { type: "json" };
import { P } from "../../src/data/chain";
import { store } from "../../src/data/local";
import { KEEP, listOf, readList } from "../../src/data/traders";

const ref = { contract: P.record!.id, owner: saved.record.owner, n: saved.record.n };
const agent = { ...ref, name: saved.record.name, chain: foldEvents(saved.events as Parameters<typeof foldEvents>[0]) } as AgentRecord;
let server: Server;
let url = "";
let answer: { events: unknown[]; why: Record<string, string> } | null = null;
const asked: string[] = [];
beforeAll(async () => {
  store.set(`${KEEP}${ref.contract}/${ref.owner}/${ref.n}`, JSON.stringify(saved.events));
  server = createServer((req, res) => {
    asked.push(req.url!);
    if (!answer) return void res.writeHead(502).end();
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify(answer));
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise((ok) => server.close(ok)));

const why = () => listOf(ref)!.why;
it("shows the list without the server, and its reasons once the server is known", async () => {
  await readList(agent, null);
  expect(listOf(ref)!.proven).toBe(true);
  expect(listOf(ref)!.calls.filter((c) => c.state === "opened")).toHaveLength(Object.keys(saved.why).length);
  expect(why()).toEqual({});

  await readList(agent, url); // it answers 502
  expect(why()).toEqual({});

  // the server is behind: it lacks the newest events and the last reason
  const last = Math.max(...Object.keys(saved.why).map(Number));
  answer = { events: saved.events.slice(0, -2), why: Object.fromEntries(Object.entries(saved.why).filter(([i]) => Number(i) !== last)) };
  await readList(agent, url);
  expect(Object.keys(why())).toHaveLength(last);
  expect(why()[last]).toBeUndefined();

  answer = { events: saved.events, why: saved.why };
  await readList(agent, url);
  expect(why()).toEqual(saved.why);
  expect(why()[0]).toBe("SOL fell 0.82% in six hours, the largest move of the four for its size. I follow it.");
});
it("doesn't ask again until there is a new event", async () => {
  const before = asked.length;
  await readList(agent, url);
  await readList(agent, null);
  expect(asked).toHaveLength(before);
  expect(asked.every((u) => u === "/record/trend")).toBe(true);
  expect(why()).toEqual(saved.why);
});

it("keeps call rows on the UTC clock used for price observations across midnight", () => {
  const at = Date.parse("2026-12-31T23:55:00Z") / 1000;
  expect(callTime(at, true, false, at + 600)).toBe("31 Dec, 23:55 UTC");
  expect(callTime(at + 600, true, true, at)).toBe("00:05 UTC");
});
