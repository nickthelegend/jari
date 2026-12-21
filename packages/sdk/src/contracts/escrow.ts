import type { Keypair, xdr } from "@stellar/stellar-sdk";
import { BaseClient, none } from "./base.js";
import type { Chain, SubmitOptions } from "../tx.js";
import { big, num, sv } from "../scval.js";
import { toJob, toPurchase, toTask, type Job, type MilestoneIn, type Purchase, type Task } from "../types.js";

export const milestoneScVal = (m: MilestoneIn) =>
  sv.struct({
    amount: sv.i128(m.amount),
    kind: sv.u32(m.kind),
    check_hash: sv.bytes32(m.checkHash),
    verifiers: sv.addresses(m.verifiers),
    threshold: sv.u32(m.threshold),
    fee: sv.i128(m.fee),
  });

export interface OpenJobArgs {
  buyer: string;
  provider: string;
  token: string;
  specHash: string;
  milestones: MilestoneIn[];
  deadline: bigint;
}
export interface PostTaskArgs {
  owner: string;
  token: string;
  reward: bigint;
  specHash: string;
  freeSubmissions: number;
  deposit: bigint;
  arbiter: string;
  minPassed: number;
  deadline: bigint;
}
export interface LockPurchaseArgs {
  buyer: string;
  provider: string;
  token: string;
  amount: bigint;
  keyHash: string;
  ctHash: string;
  expiry: bigint;
}

export class EscrowClient extends BaseClient {
  constructor(chain: Chain, id: string) {
    super(chain, id, "escrow");
  }
  admin = () => this.read("admin", [], String);
  registry = () => this.read("registry", [], String);
  job = (id: bigint | number): Promise<Job> => this.read("job", [sv.u64(id)], toJob);
  jobCount = () => this.read("job_count", [], big);
  task = (id: bigint | number): Promise<Task> => this.read("task", [sv.u64(id)], toTask);
  taskCount = () => this.read("task_count", [], big);
  purchase = (id: bigint | number): Promise<Purchase> => this.read("purchase", [sv.u64(id)], toPurchase);
  purchaseCount = () => this.read("purchase_count", [], big);

  jobs = (ids: (bigint | number)[]): Promise<Job[]> => this.many("Job", ids.map((i) => [sv.u64(i)]), toJob, (i) => this.job(ids[i]));
  tasks = (ids: (bigint | number)[]): Promise<Task[]> => this.many("Task", ids.map((i) => [sv.u64(i)]), toTask, (i) => this.task(ids[i]));
  purchases = (ids: (bigint | number)[]): Promise<Purchase[]> => this.many("Purchase", ids.map((i) => [sv.u64(i)]), toPurchase, (i) => this.purchase(ids[i]));

  openJobArgs(a: OpenJobArgs): xdr.ScVal[] {
    return [sv.address(a.buyer), sv.address(a.provider), sv.address(a.token), sv.bytes32(a.specHash), sv.vec(a.milestones.map(milestoneScVal)), sv.u64(a.deadline)];
  }
  openJob(buyer: Keypair, a: Omit<OpenJobArgs, "buyer">, opts?: SubmitOptions<bigint>) {
    return this.send(buyer, "open_job", this.openJobArgs({ ...a, buyer: buyer.publicKey() }), big, opts);
  }
  deliver(provider: Keypair, job: bigint | number, idx: number, resultHash: string, opts?: SubmitOptions<null>) {
    return this.send(provider, "deliver", [sv.address(provider.publicKey()), sv.u64(job), sv.u32(idx), sv.bytes32(resultHash)], none, opts);
  }
  attest(verifier: Keypair, job: bigint | number, idx: number, pass: boolean, reportHash: string, opts?: SubmitOptions<null>) {
    return this.send(verifier, "attest", [sv.address(verifier.publicKey()), sv.u64(job), sv.u32(idx), sv.bool(pass), sv.bytes32(reportHash)], none, opts);
  }
  accept(buyer: Keypair, job: bigint | number, idx: number, opts?: SubmitOptions<null>) {
    return this.send(buyer, "accept", [sv.address(buyer.publicKey()), sv.u64(job), sv.u32(idx)], none, opts);
  }
  claimAfterReview(provider: Keypair, job: bigint | number, idx: number, opts?: SubmitOptions<null>) {
    return this.send(provider, "claim_after_review", [sv.address(provider.publicKey()), sv.u64(job), sv.u32(idx)], none, opts);
  }
  refundExpired(caller: Keypair, job: bigint | number, opts?: SubmitOptions<bigint>) {
    return this.send(caller, "refund_expired", [sv.u64(job)], big, opts);
  }

  postTaskArgs(a: PostTaskArgs): xdr.ScVal[] {
    return [
      sv.address(a.owner),
      sv.address(a.token),
      sv.i128(a.reward),
      sv.bytes32(a.specHash),
      sv.u32(a.freeSubmissions),
      sv.i128(a.deposit),
      sv.address(a.arbiter),
      sv.u32(a.minPassed),
      sv.u64(a.deadline),
    ];
  }
  postTask(owner: Keypair, a: Omit<PostTaskArgs, "owner">, opts?: SubmitOptions<bigint>) {
    return this.send(owner, "post_task", this.postTaskArgs({ ...a, owner: owner.publicKey() }), big, opts);
  }
  claimTask(worker: Keypair, task: bigint | number, opts?: SubmitOptions<null>) {
    return this.send(worker, "claim_task", [sv.address(worker.publicKey()), sv.u64(task)], none, opts);
  }
  submit(worker: Keypair, task: bigint | number, resultHash: string, opts?: SubmitOptions<number>) {
    return this.send(worker, "submit", [sv.address(worker.publicKey()), sv.u64(task), sv.bytes32(resultHash)], num, opts);
  }
  acceptSubmission(owner: Keypair, task: bigint | number, sub: number, opts?: SubmitOptions<null>) {
    return this.send(owner, "accept_submission", [sv.address(owner.publicKey()), sv.u64(task), sv.u32(sub)], none, opts);
  }
  rejectSubmission(owner: Keypair, task: bigint | number, sub: number, opts?: SubmitOptions<null>) {
    return this.send(owner, "reject_submission", [sv.address(owner.publicKey()), sv.u64(task), sv.u32(sub)], none, opts);
  }
  dispute(worker: Keypair, task: bigint | number, sub: number, opts?: SubmitOptions<null>) {
    return this.send(worker, "dispute", [sv.address(worker.publicKey()), sv.u64(task), sv.u32(sub)], none, opts);
  }
  resolve(arbiter: Keypair, task: bigint | number, sub: number, workerWins: boolean, opts?: SubmitOptions<null>) {
    return this.send(arbiter, "resolve", [sv.address(arbiter.publicKey()), sv.u64(task), sv.u32(sub), sv.bool(workerWins)], none, opts);
  }
  finalizeRejection(caller: Keypair, task: bigint | number, sub: number, opts?: SubmitOptions<null>) {
    return this.send(caller, "finalize_rejection", [sv.u64(task), sv.u32(sub)], none, opts);
  }
  cancelTask(owner: Keypair, task: bigint | number, opts?: SubmitOptions<null>) {
    return this.send(owner, "cancel_task", [sv.address(owner.publicKey()), sv.u64(task)], none, opts);
  }

  lockPurchaseArgs(a: LockPurchaseArgs): xdr.ScVal[] {
    return [sv.address(a.buyer), sv.address(a.provider), sv.address(a.token), sv.i128(a.amount), sv.bytes32(a.keyHash), sv.bytes32(a.ctHash), sv.u64(a.expiry)];
  }
  lockPurchase(buyer: Keypair, a: Omit<LockPurchaseArgs, "buyer">, opts?: SubmitOptions<bigint>) {
    return this.send(buyer, "lock_purchase", this.lockPurchaseArgs({ ...a, buyer: buyer.publicKey() }), big, opts);
  }
  reveal(provider: Keypair, id: bigint | number, key: string, opts?: SubmitOptions<null>) {
    return this.send(provider, "reveal", [sv.address(provider.publicKey()), sv.u64(id), sv.bytes32(key)], none, opts);
  }
  refundPurchase(caller: Keypair, id: bigint | number, opts?: SubmitOptions<null>) {
    return this.send(caller, "refund_purchase", [sv.u64(id)], none, opts);
  }
}
