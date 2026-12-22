/** Every job with what was written on it: the referee contract's task, answer and verdict for all of them, in one ledger read. */
import { sv, native, toAnswer, toRefTask, toVerdict, type Job, type RefAnswer, type RefTask, type Verdict } from "@pumasi/sdk";
import { P, job as readJob, jobs, load, peek } from "./chain";

export interface Sheet {
  job: Job;
  /** Judged by the referee contract, not by agents. */
  byContract: boolean;
  task: RefTask | null;
  answer: RefAnswer | null;
  verdict: Verdict | null;
}
export type Mark = "paid" | "refused" | "expired" | "late" | "open";
/** The word a job's paper carries. */
export const markOf = (j: Job): Mark => (j.status === "Completed" ? "paid" : j.status === "Frozen" ? "refused" : j.status === "Expired" ? "expired" : Number(j.deadline) * 1000 < Date.now() ? "late" : "open");
export const MARK_WORD: Record<Mark, string> = { paid: "Paid", refused: "Refused", expired: "Expired", late: "Too late", open: "Waiting" };

export const isRefereed = (j: Job) => j.milestones[0]?.verifiers[0] === P.referee.id;

async function written(list: Job[]): Promise<Sheet[]> {
  const mine = list.filter(isRefereed);
  const keys = (tag: string) => mine.map((j) => sv.vec([sv.symbol(tag), sv.u64(j.id), sv.u32(0)]));
  const vals = mine.length ? await P.chain.entries(P.referee.id, [...keys("Task"), ...keys("Answer"), ...keys("Verdict")]) : [];
  const at = new Map(mine.map((j, i) => [j.id, i]));
  const n = mine.length;
  return list.map((job) => {
    const i = at.get(job.id);
    if (i === undefined) return { job, byContract: false, task: null, answer: null, verdict: null };
    const [t, a, v] = [vals[i], vals[n + i], vals[2 * n + i]];
    return { job, byContract: true, task: t ? toRefTask(native(t)) : null, answer: a ? toAnswer(native(a)) : null, verdict: v ? toVerdict(native(v)) : null };
  });
}

export const wall = () => load("wall", async () => written(await jobs()));
/** The wall already holds most papers, so one opened from it is there at once. */
export const peekSheet = (id: string) => peek<Sheet[]>("wall")?.find((s) => s.job.id.toString() === id) ?? peek<Sheet>(`sheet:${id}`);
export const sheet = (id: string) => load(`sheet:${id}`, async () => (await written([await readJob(id)]))[0]);
