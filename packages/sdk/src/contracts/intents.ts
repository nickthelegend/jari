import type { Keypair, xdr } from "@stellar/stellar-sdk";
import { BaseClient, none } from "./base.js";
import type { Chain, SubmitOptions } from "../tx.js";
import { big, sv } from "../scval.js";
import { toBid, toIntent, toReceipt, toYield, type Bid, type Intent, type Leg, type Receipt, type YieldIntent } from "../types.js";

export interface PostSwapArgs {
  /** Who escrows token_in and receives token_out (an account or a budget contract). */
  user: string;
  tokenIn: string;
  tokenOut: string;
  amountIn: bigint;
  signedMin: bigint;
  /** sha256 of the stored quote JSON, hex. */
  quoteHash: string;
  refPath: string[];
  solverBps: number;
  bidLedgers: number;
  fillLedgers: number;
}

export const legScVal = (l: Leg) => sv.struct({ amount_in: sv.i128(l.amountIn), pairs: sv.addresses(l.pairs) });

export class IntentsClient extends BaseClient {
  constructor(chain: Chain, id: string) {
    super(chain, id, "intents");
  }
  admin = () => this.read("admin", [], String);
  registry = () => this.read("registry", [], String);
  router = () => this.read("router", [], String);
  blendFactory = () => this.read("blend_factory", [], (o) => (o ?? null) as string | null);
  count = () => this.read("count", [], big);
  yieldCount = () => this.read("yield_count", [], big);
  intent = (id: bigint | number): Promise<Intent> => this.read("intent", [sv.u64(id)], toIntent);
  receipt = (id: bigint | number): Promise<Receipt | null> => this.read("receipt", [sv.u64(id)], (o) => (o ? toReceipt(o) : null));
  bids = (id: bigint | number): Promise<Bid[]> => this.read("bids", [sv.u64(id)], (o) => (o as any[]).map(toBid));
  yieldIntent = (id: bigint | number): Promise<YieldIntent> => this.read("yield_intent", [sv.u64(id)], toYield);

  intents = (ids: (bigint | number)[]): Promise<Intent[]> => this.many("Intent", ids.map((i) => [sv.u64(i)]), toIntent, (i) => this.intent(ids[i]));
  yieldIntents = (ids: (bigint | number)[]): Promise<YieldIntent[]> => this.many("Yield", ids.map((i) => [sv.u64(i)]), toYield, (i) => this.yieldIntent(ids[i]));

  setBlendFactory(admin: Keypair, factory: string, opts?: SubmitOptions<null>) {
    return this.send(admin, "set_blend_factory", [sv.address(factory)], none, opts);
  }

  /** The exact `post_swap` argument list (also used by budget.spend). */
  postSwapArgs(a: PostSwapArgs): xdr.ScVal[] {
    return [
      sv.address(a.user),
      sv.address(a.tokenIn),
      sv.address(a.tokenOut),
      sv.i128(a.amountIn),
      sv.i128(a.signedMin),
      sv.bytes32(a.quoteHash),
      sv.addresses(a.refPath),
      sv.u32(a.solverBps),
      sv.u32(a.bidLedgers),
      sv.u32(a.fillLedgers),
    ];
  }
  postSwap(user: Keypair, a: Omit<PostSwapArgs, "user">, opts?: SubmitOptions<bigint>) {
    return this.send(user, "post_swap", this.postSwapArgs({ ...a, user: user.publicKey() }), big, opts);
  }
  bidOp(solver: string, id: bigint | number, promisedOut: bigint) {
    return this.op("bid", [sv.address(solver), sv.u64(id), sv.i128(promisedOut)]);
  }
  bid(solver: Keypair, id: bigint | number, promisedOut: bigint, opts?: SubmitOptions<null>) {
    return this.send(solver, "bid", [sv.address(solver.publicKey()), sv.u64(id), sv.i128(promisedOut)], none, opts);
  }
  settleArgs(solver: string, id: bigint | number, legs: Leg[]) {
    return [sv.address(solver), sv.u64(id), sv.vec(legs.map(legScVal))];
  }
  settleOp(solver: string, id: bigint | number, legs: Leg[]) {
    return this.op("settle", this.settleArgs(solver, id, legs));
  }
  settle(solver: Keypair, id: bigint | number, legs: Leg[], opts?: SubmitOptions<Receipt>) {
    return this.send(solver, "settle", this.settleArgs(solver.publicKey(), id, legs), toReceipt, opts);
  }
  expire(caller: Keypair, id: bigint | number, opts?: SubmitOptions<null>) {
    return this.send(caller, "expire", [sv.u64(id)], none, opts);
  }
  cancel(user: Keypair, id: bigint | number, opts?: SubmitOptions<null>) {
    return this.send(user, "cancel", [sv.address(user.publicKey()), sv.u64(id)], none, opts);
  }

  postYieldArgs(a: { user: string; token: string; amount: bigint; benchPool: string; solverBps: number; minSecs: bigint }) {
    return [sv.address(a.user), sv.address(a.token), sv.i128(a.amount), sv.address(a.benchPool), sv.u32(a.solverBps), sv.u64(a.minSecs)];
  }
  postYield(user: Keypair, a: { token: string; amount: bigint; benchPool: string; solverBps: number; minSecs: bigint }, opts?: SubmitOptions<bigint>) {
    return this.send(user, "post_yield", this.postYieldArgs({ ...a, user: user.publicKey() }), big, opts);
  }
  takeYield(solver: Keypair, id: bigint | number, pool: string, opts?: SubmitOptions<null>) {
    return this.send(solver, "take_yield", [sv.address(solver.publicKey()), sv.u64(id), sv.address(pool)], none, opts);
  }
  closeYield(caller: Keypair, id: bigint | number, opts?: SubmitOptions<null>) {
    return this.send(caller, "close_yield", [sv.address(caller.publicKey()), sv.u64(id)], none, opts);
  }
  cancelYield(user: Keypair, id: bigint | number, opts?: SubmitOptions<null>) {
    return this.send(user, "cancel_yield", [sv.address(user.publicKey()), sv.u64(id)], none, opts);
  }
}
