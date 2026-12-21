import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { Role, connect } from "../../src/index.js";

// Batched ledger reads must say exactly what the contracts' own views say.
const p = connect(JSON.parse(readFileSync(new URL("../../../../deployments/testnet.json", import.meta.url), "utf8")));

describe("batched reads against the views (testnet)", () => {
  it("jobs, tasks and purchases", async () => {
    expect(await p.escrow.jobs([0, 5, 18])).toEqual(await Promise.all([0, 5, 18].map((i) => p.escrow.job(i))));
    expect(await p.escrow.tasks([0])).toEqual([await p.escrow.task(0)]);
    expect(await p.escrow.purchases([0])).toEqual([await p.escrow.purchase(0)]);
  }, 60_000);
  it("referee tasks, with null for a job judged by agents", async () => {
    expect(await p.referee.tasks([17, 18, 20])).toEqual([null, await p.referee.task(18), await p.referee.task(20)]);
  }, 60_000);
  it("agents with their records", async () => {
    const got = await p.registry.agents(Role.Solver);
    expect(got.map((g) => g.info.who)).toEqual(await p.registry.list(Role.Solver));
    for (const g of got) {
      expect(g.info).toEqual(await p.registry.get(g.info.who, Role.Solver));
      expect(g.rep).toEqual(await p.registry.rep(g.info.who));
    }
  }, 60_000);
  it("intents, yield intents, plans and channels", async () => {
    expect(await p.intents.intents([0, 6])).toEqual([await p.intents.intent(0), await p.intents.intent(6)]);
    expect(await p.intents.yieldIntents([0])).toEqual([await p.intents.yieldIntent(0)]);
    expect(await p.market.plans([0])).toEqual([await p.market.plan(0)]);
    expect(await p.market.channels([0])).toEqual([await p.market.channel(0)]);
  }, 60_000);
  it("an id that does not exist is an error, not an empty job", async () => {
    await expect(p.escrow.jobs([999_999])).rejects.toThrow(/NotFound/);
  }, 60_000);
});
