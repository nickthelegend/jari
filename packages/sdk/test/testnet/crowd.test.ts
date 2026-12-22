import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { Keypair } from "@stellar/stellar-sdk";
import { SAMPLE_QUOTES, TESTNET, connect, ensureFunded, solve, taskHash } from "../../src/index.js";

// Two buyers who press "hire" in the same second simulate the same next job id;
// the later one lands on an entry it never declared and fails. Nothing moved, so the client tries again.
const p = connect(JSON.parse(readFileSync(new URL("../../../../deployments/testnet.json", import.meta.url), "utf8")));

describe("several buyers at once (testnet)", () => {
  it("every one gets a job of their own", async () => {
    const ks = await Promise.all(
      [0, 1, 2, 3].map(async () => {
        const k = Keypair.random();
        await ensureFunded(p.chain, k.publicKey());
        return k;
      }),
    );
    const deadline = BigInt(Math.floor(Date.now() / 1000) + 3600);
    const rs = await Promise.all(ks.map((k, i) => p.referee.post(k, { provider: ks[(i + 1) % ks.length].publicKey(), token: TESTNET.xlm, amount: 50_000_000n, task: SAMPLE_QUOTES, deadline })));
    expect(new Set(rs.map((r) => r.returnValue)).size).toBe(ks.length);
    const jobs = await p.escrow.jobs(rs.map((r) => r.returnValue));
    jobs.forEach((j, i) => {
      expect(j.buyer).toBe(ks[i].publicKey());
      expect(j.milestones[0].checkHash).toBe(taskHash(SAMPLE_QUOTES));
    });
    // every worker does the job, so the test leaves no money waiting
    const worker = (i: number) => ks[(i + 1) % ks.length];
    await Promise.all(rs.map((r, i) => p.referee.handIn(worker(i), r.returnValue, 0, solve(SAMPLE_QUOTES))));
    const vs = await Promise.all(rs.map((r, i) => p.referee.check(ks[i], r.returnValue)));
    expect(vs.map((v) => v.returnValue.pass)).toEqual([true, true, true, true]);
    console.log(rs.map((r, i) => `job ${r.returnValue}: post ${r.hash}, check ${vs[i].hash}`).join("\n"));
  }, 240_000);
});
