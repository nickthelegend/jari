import type { Keypair, xdr } from "@stellar/stellar-sdk";
import { BaseClient, none } from "./base.js";
import type { Chain, SubmitOptions } from "../tx.js";
import { big, native, sv } from "../scval.js";
import { answerScVal, taskScVal, toAnswer, toRefTask, toVerdict, type RefAnswer, type RefTask, type Verdict } from "../referee.js";

export interface PostArgs {
  buyer: string;
  provider: string;
  token: string;
  amount: bigint;
  task: RefTask;
  deadline: bigint;
}

/** The keyless verifier: it checks the work itself and makes the escrow pay or refund. */
export class RefereeClient extends BaseClient {
  constructor(chain: Chain, id: string) {
    super(chain, id, "referee");
  }
  escrow = () => this.read("escrow", [], String);
  task = (job: bigint | number, idx = 0) => this.read("task", [sv.u64(job), sv.u32(idx)], (o) => (o ? toRefTask(o) : null) as RefTask | null);
  answer = (job: bigint | number, idx = 0) => this.read("answer", [sv.u64(job), sv.u32(idx)], (o) => (o ? toAnswer(o) : null) as RefAnswer | null);
  verdict = (job: bigint | number, idx = 0) => this.read("verdict", [sv.u64(job), sv.u32(idx)], (o) => (o ? toVerdict(o) : null) as Verdict | null);
  /** First-milestone tasks of many jobs in one request; null for a job that never went through the referee. */
  async tasks(jobs: (bigint | number)[]): Promise<(RefTask | null)[]> {
    const vals = await this.chain.entries(this.id, jobs.map((j) => sv.vec([sv.symbol("Task"), sv.u64(j), sv.u32(0)])));
    return vals.map((v) => (v ? toRefTask(native(v)) : null));
  }
  /** The contract's own check as a view: what would this answer get? */
  judge = (t: RefTask, a: RefAnswer): Promise<Verdict> => this.read("judge", [taskScVal(t), answerScVal(a)], toVerdict);

  postArgs(a: PostArgs): xdr.ScVal[] {
    return [sv.address(a.buyer), sv.address(a.provider), sv.address(a.token), sv.i128(a.amount), taskScVal(a.task), sv.u64(a.deadline)];
  }
  post(buyer: Keypair, a: Omit<PostArgs, "buyer">, opts?: SubmitOptions<bigint>) {
    return this.send(buyer, "post", this.postArgs({ ...a, buyer: buyer.publicKey() }), big, opts);
  }
  attach(caller: Keypair, job: bigint | number, idx: number, task: RefTask, opts?: SubmitOptions<null>) {
    return this.send(caller, "attach", [sv.u64(job), sv.u32(idx), taskScVal(task)], none, opts);
  }
  handIn(provider: Keypair, job: bigint | number, idx: number, answer: RefAnswer, opts?: SubmitOptions<null>) {
    return this.send(provider, "hand_in", [sv.address(provider.publicKey()), sv.u64(job), sv.u32(idx), answerScVal(answer)], none, opts);
  }
  /** Anyone may call this. */
  check(caller: Keypair, job: bigint | number, idx = 0, opts?: SubmitOptions<Verdict>) {
    return this.send(caller, "check", [sv.u64(job), sv.u32(idx)], toVerdict, opts);
  }
}
