import { type Keypair, type xdr } from "@stellar/stellar-sdk";
import { BaseClient, none } from "./base.js";
import type { Chain, SubmitOptions } from "../tx.js";
import { big, native, sv } from "../scval.js";
import { toBudgetStatus, type BudgetStatus, type Caps, type SpendKind } from "../types.js";

export const capsScVal = (c: Caps) =>
  sv.struct({
    per_day: sv.i128(c.perDay),
    per_provider_day: sv.i128(c.perProviderDay),
    per_kind: sv.symbolMapI128(c.perKind as Record<string, bigint>),
  });

export interface SpendCall {
  kind: SpendKind;
  provider: string;
  amount: bigint;
  target: string;
  func: string;
  args: xdr.ScVal[];
}

export class BudgetClient extends BaseClient {
  constructor(chain: Chain, id: string) {
    super(chain, id, "budget");
  }
  status = (): Promise<BudgetStatus> => this.read("status", [], toBudgetStatus);
  isRevoked = () => this.read("is_revoked", [], Boolean);
  spentBy = (provider: string) => this.read("spent_by", [sv.address(provider)], big);
  spentOn = (kind: SpendKind) => this.read("spent_on", [sv.symbol(kind)], big);

  fund(from: Keypair, amount: bigint, opts?: SubmitOptions<null>) {
    return this.send(from, "fund", [sv.address(from.publicKey()), sv.i128(amount)], none, opts);
  }
  spendArgs(c: SpendCall): xdr.ScVal[] {
    return [sv.symbol(c.kind), sv.address(c.provider), sv.i128(c.amount), sv.address(c.target), sv.symbol(c.func), sv.vec(c.args)];
  }
  spendOp(c: SpendCall) {
    return this.op("spend", this.spendArgs(c));
  }
  /** The agent spends; the return value is the target's own return value. */
  spend<T = unknown>(agent: Keypair, c: SpendCall, decode: (o: any) => T = (o) => o as T, opts?: SubmitOptions<T>) {
    return this.chain.submit<T>(agent, this.spendOp(c), { label: `budget.spend(${c.kind} -> ${c.func})`, ...opts, decode: (v) => decode(native(v)) });
  }
  setCaps(owner: Keypair, caps: Caps, opts?: SubmitOptions<null>) {
    return this.send(owner, "set_caps", [capsScVal(caps)], none, opts);
  }
  revoke(owner: Keypair, opts?: SubmitOptions<bigint>) {
    return this.send(owner, "revoke", [], big, opts);
  }
  sweep(caller: Keypair, opts?: SubmitOptions<bigint>) {
    return this.send(caller, "sweep", [], big, opts);
  }
  /** Owner only: send the budget's whole balance of `asset` (not the budget token) to the owner. */
  collect(owner: Keypair, asset: string, opts?: SubmitOptions<bigint>) {
    return this.send(owner, "collect", [sv.address(asset)], big, opts);
  }
}
