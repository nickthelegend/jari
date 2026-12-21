/**
 * A receipt is a list of things anyone can redo from public data. These
 * functions take what the chain returned and redo the hashing, the check and
 * the sums. The web app's receipt page, `pnpm verify` and `pnpm verify:job`
 * all call them, so they cannot disagree.
 */
import { answerHash, judge, taskHash, verdictHash, verdictText, type RefAnswer, type RefTask, type Verdict } from "./referee.js";
import { fromUnits } from "./network.js";
import type { Job } from "./types.js";

export interface ReceiptCheck {
  id: string;
  ok: boolean;
  /** What has to be true, in plain words. */
  claim: string;
  /** What was worked out here, and what the chain holds. */
  here: string;
  chain: string;
}

/** The money of any job: every unit that went in came out where the milestones say. */
export function moneyChecks(j: Job, unit: string): ReceiptCheck[] {
  let released = 0n;
  let refunded = 0n;
  let fees = 0n;
  let open = 0n;
  for (const m of j.milestones) {
    const paidFees = m.fee * BigInt(m.attestations.length);
    const allFees = m.fee * BigInt(m.verifiers.length);
    fees += paidFees;
    if (m.status === "Released") {
      released += m.amount;
      refunded += allFees - paidFees;
    } else if (m.status === "Failed" || m.status === "Refunded") refunded += m.amount + allFees - paidFees;
    else open += m.amount + allFees - paidFees;
  }
  const row = (id: string, claim: string, here: bigint, chain: bigint): ReceiptCheck => ({ id, ok: here === chain, claim, here: `${fromUnits(here)} ${unit}`, chain: `${fromUnits(chain)} ${unit}` });
  return [
    row("released", "The worker got exactly the milestones that passed", released, j.released),
    row("refunded", "The buyer got back every milestone that did not", refunded, j.refunded),
    row("total", "Nothing is missing: paid, refunded, fees and still held add up to what went in", released + refunded + fees + open, j.total),
  ];
}

/** One milestone the referee contract decided (or will). */
export function refereeChecks(j: Job, idx: number, refereeId: string, task: RefTask | null, answer: RefAnswer | null, verdict: Verdict | null): ReceiptCheck[] {
  const m = j.milestones[idx];
  const out: ReceiptCheck[] = [
    {
      id: "judge",
      ok: m.verifiers.length === 1 && m.verifiers[0] === refereeId,
      claim: "The only verifier is the referee contract, so no person holds the pass or fail",
      here: refereeId,
      chain: m.verifiers.join(", "),
    },
  ];
  if (task) out.push({ id: "task", ok: taskHash(task) === m.checkHash, claim: "The task shown is the one the buyer locked money on", here: taskHash(task), chain: m.checkHash });
  if (answer) out.push({ id: "answer", ok: answerHash(answer) === m.resultHash, claim: "The answer shown is the one the worker delivered", here: answerHash(answer), chain: m.resultHash ?? "nothing delivered" });
  if (task && answer && verdict) {
    const redo = judge(task, answer);
    const att = m.attestations[0];
    out.push({ id: "check", ok: verdictHash(redo) === verdictHash(verdict), claim: "Running the check again here gives the same verdict", here: verdictText(redo, task), chain: verdictText(verdict, task) });
    out.push({
      id: "report",
      ok: !!att && att.verifier === refereeId && att.pass === redo.pass && att.reportHash === verdictHash(redo),
      claim: `That verdict is the one that ${redo.pass ? "paid" : "refunded"} the money`,
      here: verdictHash(redo),
      chain: att?.reportHash ?? "no verdict yet",
    });
  }
  return out;
}
