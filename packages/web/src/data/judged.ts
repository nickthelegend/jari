/** Jobs the referee contract has decided, read back from chain with the task, the answer and the verdict. */
import type { Job, RefAnswer, RefTask, Verdict } from "@pumasi/sdk";
import { P, jobs, load, refereeTasks } from "./chain";

export interface Judged {
  job: Job;
  task: RefTask;
  answer: RefAnswer;
  verdict: Verdict;
}
const decided = async () => (await jobs()).filter((j) => j.milestones[0]?.verifiers[0] === P.referee.id && (j.status === "Completed" || j.status === "Frozen"));

const read = (job: Job) =>
  load(`judged:${job.id}`, async (): Promise<Judged> => {
    const [task, answer, verdict] = await Promise.all([P.referee.task(job.id), P.referee.answer(job.id), P.referee.verdict(job.id)]);
    if (!task || !answer || !verdict) throw new Error(`job ${job.id} has no verdict on the referee contract`);
    return { job, task, answer, verdict };
  });

/** The newest job it refused, then the newest it paid. A payment match reads at a glance, so those win when there are any. */
export const lastVerdicts = () =>
  load("judged:last", async () => {
    const [mine, tasks] = await Promise.all([decided(), refereeTasks()]);
    const newest = (status: Job["status"]) => {
      const of = mine.filter((j) => j.status === status);
      return of.find((j) => tasks.get(j.id.toString())?.kind === "invoices") ?? of[0];
    };
    return Promise.all([newest("Frozen"), newest("Completed")].filter((j): j is Job => !!j).map(read));
  });

/** The newest paid and the newest refused jobs in turn, whatever was decided last. */
export const recentVerdicts = () =>
  load("judged:recent", async () => {
    const mine = await decided();
    const paid = mine.filter((j) => j.status === "Completed");
    const refused = mine.filter((j) => j.status === "Frozen");
    const turns = Array.from({ length: Math.max(paid.length, refused.length) }, (_, i) => [paid[i], refused[i]]).flat();
    return Promise.all(turns.filter((j): j is Job => !!j).slice(0, 8).map(read));
  });

export const verdictCount = () =>
  load("judged:count", async () => {
    const mine = await decided();
    const paid = mine.filter((j) => j.status === "Completed").length;
    return { paid, refused: mine.length - paid };
  });
