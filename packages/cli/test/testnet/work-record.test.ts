/** Read-only. The CLI and MCP both call checkAgent. Compare against the table and a cold read. */
import { expect, it } from "vitest";
import { connect, fromUnits, OURS, rankings } from "@jari/sdk";
import { deployment } from "@jari/node";
import { checkAgent } from "../../src/find.js";
import { owners } from "../../src/online.js";

it("counts a lost vote and paid work consistently, even without the owner", async () => {
  const c = connect(deployment());
  const owner = OURS[0];
  const online = (await owners(c, "http://localhost:1")).filter((p) => p.info.owner === owner);
  const table = await rankings(c, online);
  const cold = await rankings(c, []);
  for (const agent of ["watcher", "reviewer"]) {
    const row = table.find((r) => r.owner === owner && r.agent === agent)!;
    const offline = cold.find((r) => r.owner === owner && r.agent === agent)!;
    expect(offline.read).toBe(false);
    expect(offline.whole).toEqual(row.whole);
    expect(offline.done).toBe(row.whole!.done);
    expect(offline.failures).toBe(row.whole!.late + row.whole!.failed);
    if (agent === "watcher") expect(offline.failures).toBeGreaterThan(0);
    else expect(offline.done).toBeGreaterThan(0);
    const result = await checkAgent(c, owner + "/" + agent);
    expect(row.payers).toBeGreaterThan(0);
    expect(result.customers).toBe(row.payers);
    expect(row.hired).toBe(row.limits + row.seats + row.taken);
    expect(result.jobs).toMatchObject({
      times_hired: row.hired, different_payers: row.payers, whole_jobs_taken: row.taken,
      hires_without_scored_outcome: row.unscored, market_refunded_usdc: fromUnits(row.back),
      done: row.done, failed: row.failures, no_answer: row.read ? row.silent : null,
      stake_lost_usdc: fromUnits(row.lost), small_jobs_available: row.read,
    });
  }
}, 150_000);
