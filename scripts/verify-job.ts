/**
 * pnpm verify:job <id> [<id> ...]: no keys, no LLM.
 *
 * Reads escrow job <id> from chain, loads its spec, checks, delivered results
 * and verifier reports from runs/content by hash (each file must hash to its
 * name), and for every attestation:
 *   - the report names the milestone's result_hash and check_hash and the
 *     verdict the verifier put on chain, and hashes to the on-chain report_hash;
 *   - the deterministic check is re-run here (node --test on the committed test
 *     file, or Ajv + exact quotes against the page text the verifier fetched,
 *     stored by its sha256) and must give the same pass/fail;
 *   - for a quorum member, a failed deterministic check must mean a FAIL on
 *     chain; a pass on chain needs the rubric score >= 6 in the report.
 * A job the referee contract decided needs no files: its task, answer and
 * verdict are read from chain and the check is run again here.
 * Exits 1 on any mismatch.
 */
import { resolve } from "node:path";
import { connect, moneyChecks, refereeChecks } from "../packages/sdk/dist/index.js";
import { ContentStore, schemaChecks, testsCheck } from "../packages/agent/src/index.ts";
import { ROOT, readJson } from "./lib.ts";

const ids = process.argv.slice(2).filter((a) => /^\d+$/.test(a));
if (!ids.length) {
  console.error("usage: pnpm verify:job <job id> [...]");
  process.exit(2);
}
const p = connect(readJson(`${ROOT}deployments/testnet.json`));
const runs = resolve(ROOT, "runs/content");
const store = new ContentStore(runs, runs);
const KIND = ["TestHash", "Schema", "Quorum", "BuyerReview"];
let failures = 0;
const ok = (m: string) => console.log(`ok    ${m}`);
const bad = (m: string) => {
  failures++;
  console.log(`FAIL  ${m}`);
};

for (const id of ids) {
  const j = await p.escrow.job(BigInt(id));
  console.log(`== job #${id} on ${p.escrow.id}: ${j.status}, provider ${j.provider.slice(0, 6)}…, ${j.milestones.length} milestone(s)`);
  if (j.milestones.every((m) => m.verifiers.length === 1 && m.verifiers[0] === p.referee.id)) {
    // decided by the referee contract: task, answer and verdict are all on chain
    for (const i of j.milestones.keys()) {
      const [task, answer, verdict] = await Promise.all([p.referee.task(j.id, i), p.referee.answer(j.id, i), p.referee.verdict(j.id, i)]);
      for (const c of refereeChecks(j, i, p.referee.id, task, answer, verdict)) (c.ok ? ok : bad)(`#${id}/m${i + 1} ${c.claim} (${c.here.length > 60 ? c.here.slice(0, 24) + "…" : c.here})`);
    }
    for (const c of moneyChecks(j, "of the job's token")) (c.ok ? ok : bad)(`#${id} ${c.claim} (${c.here})`);
    continue;
  }
  let spec: any;
  try {
    spec = store.getJson(j.specHash);
    ok(`spec ${j.specHash.slice(0, 12)}… found in runs/content and re-hashes`);
  } catch (e) {
    bad(`spec: ${(e as Error).message}`);
    continue;
  }
  for (const [i, m] of j.milestones.entries()) {
    const tag = `#${id}/m${i + 1} ${KIND[m.kind]}`;
    if (!m.resultHash) {
      ok(`${tag}: ${m.status}, nothing delivered`);
      continue;
    }
    if (m.kind === 3) {
      ok(`${tag}: ${m.status} (decided by the buyer, no verifier)`);
      continue;
    }
    let result: Buffer, check: string;
    try {
      result = store.get(m.resultHash);
      check = store.getText(m.checkHash);
    } catch (e) {
      bad(`${tag}: ${(e as Error).message}`);
      continue;
    }
    ok(`${tag}: result ${m.resultHash.slice(0, 12)}… and check ${m.checkHash.slice(0, 12)}… re-hash`);
    // the deterministic check, re-run here
    let det: { pass: boolean; what: string };
    if (m.kind === 0) {
      const t = await testsCheck(result.toString("utf8"), check);
      det = { pass: t.pass, what: `node --test exit ${t.exitCode}${t.timedOut ? " (timed out)" : ""}` };
    } else {
      let parsed: unknown = null;
      try {
        parsed = JSON.parse(result.toString("utf8"));
      } catch {
        parsed = null;
      }
      // the page text the verifiers fetched, by hash (from the first report that has one)
      let pageText: string | null = null;
      for (const a of m.attestations) {
        try {
          const r = store.getJson(a.reportHash);
          const h = r.check?.page?.textSha256;
          if (h) {
            pageText = store.getText(h);
            break;
          }
        } catch {
          /* checked below */
        }
      }
      const checks = schemaChecks(JSON.parse(check), parsed, pageText);
      det = { pass: checks.every((c) => c.pass), what: checks.map((c) => `${c.name} ${c.pass ? "ok" : "FAIL"}`).join(", ") };
    }
    console.log(`      re-run: ${det.pass ? "PASS" : "FAIL"} (${det.what})`);
    for (const a of m.attestations) {
      const who = `${tag} attestation by ${a.verifier.slice(0, 6)}… (${a.pass ? "PASS" : "FAIL"} on chain)`;
      let r: any;
      try {
        r = store.getJson(a.reportHash);
      } catch (e) {
        bad(`${who}: report ${(e as Error).message}`);
        continue;
      }
      const fields = r.resultHash === m.resultHash && r.checkHash === m.checkHash && r.specHash === j.specHash && r.job === id && r.milestone === i && r.verifier?.address === a.verifier && r.pass === a.pass;
      if (!fields) {
        bad(`${who}: report fields do not match the chain`);
        continue;
      }
      if (r.check?.pass !== det.pass) {
        bad(`${who}: report says the deterministic check ${r.check?.pass ? "passed" : "failed"}, re-run says ${det.pass ? "pass" : "fail"}`);
        continue;
      }
      if (m.kind === 2) {
        if (!det.pass && a.pass) bad(`${who}: PASS on chain although the deterministic check fails`);
        else if (det.pass && a.pass !== (r.rubric?.score >= 6)) bad(`${who}: rubric ${r.rubric?.score}/10 does not match the verdict`);
        else ok(`${who}: report ${a.reportHash.slice(0, 12)}… matches; deterministic ${det.pass ? "pass" : "fail"}${r.rubric?.score !== undefined ? `, rubric ${r.rubric.score}/10` : ""}`);
      } else if (a.pass !== det.pass) bad(`${who}: verdict differs from the re-run`);
      else ok(`${who}: report ${a.reportHash.slice(0, 12)}… matches and the re-run agrees`);
    }
  }
}
console.log(failures ? `\n${failures} mismatch(es)` : `\nall checks agree with the chain`);
process.exit(failures ? 1 : 0);
