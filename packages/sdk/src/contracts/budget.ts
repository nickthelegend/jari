import { Address, Keypair, Operation, type xdr } from "@stellar/stellar-sdk";
import { BaseClient, none } from "./base.js";
import type { Chain, SubmitOptions, Submitted } from "../tx.js";
import { toUnits } from "../network.js";
import { big, hex, native, sv } from "../scval.js";
import { toRules, type SpendingRules, type Recipient, type HireRequest, toBudgetStatus, type BudgetStatus, type Caps, type SpendKind } from "../types.js";

export const capsScVal = (c: Caps) =>
  sv.struct({
    per_day: sv.i128(c.perDay),
    per_provider_day: sv.i128(c.perProviderDay),
    per_kind: sv.symbolMapI128(c.perKind as Record<string, bigint>),
  });

/** Caps of the demo budgets, in 7-decimal USDC units. */
export function demoCaps(): Caps {
  const U = toUnits;
  return {
    perDay: U("20"),
    perProviderDay: U("8"),
    perKind: { job: U("4"), swap: U("5"), channel: U("2"), sub: U("1"), task: U("1"), buy: U("1") },
  };
}

/** Deploy a fresh owner -> agent budget from budget code that is already on chain. */
export async function deployBudgetContract(chain: Chain, deployer: Keypair, o: { wasmHash: string; owner: string; agent: string; token: string; caps: Caps; venues?: { market: string; court: string } | null }): Promise<Submitted<string>> {
  return chain.submit(
    deployer,
    Operation.createCustomContract({
      address: new Address(deployer.publicKey()),
      wasmHash: Buffer.from(o.wasmHash, "hex"),
      salt: Keypair.random().rawPublicKey(),
      constructorArgs: [sv.address(o.owner), sv.address(o.agent), sv.address(o.token), capsScVal(o.caps),
        // Four arguments for deployed v1 code. Explicit null keeps the general-purpose demo ABI on v2.
        ...(o.venues === undefined ? [] : [sv.option(o.venues, (v) => sv.struct({ market: sv.address(v.market), court: sv.address(v.court) }))])],
    }),
    { label: "budget: deploy", decode: (v) => Address.fromScVal(v).toString() },
  );
}

export interface SpendCall {
  kind: SpendKind;
  provider: string;
  amount: bigint;
  target: string;
  func: string;
  args: xdr.ScVal[];
}

export interface BudgetHire {
  recipient: Recipient;
  call: SpendCall;
  reason: string;
}
const recipientVal = (r: Recipient) => sv.struct({ owner: sv.address(r.owner), id: sv.string(r.id), plan: sv.option(r.plan, sv.u64) });
export const rulesVal = (r: SpendingRules) => sv.struct({
  per_hire: sv.i128(r.perHire), per_day: sv.i128(r.perDay), ends: sv.u64(r.ends),
  ask_above: sv.i128(r.askAbove), allowed: sv.vec(r.allowed.map(recipientVal)),
});
export const hireVal = ({ recipient, call, reason }: BudgetHire) => sv.struct({
  recipient: recipientVal(recipient), kind: sv.symbol(call.kind), amount: sv.i128(call.amount), args: sv.vec(call.args), reason: sv.string(reason),
});

export class BudgetClient extends BaseClient {
  constructor(chain: Chain, id: string) {
    super(chain, id, "budget");
  }
  status = (): Promise<BudgetStatus> => this.read("status", [], toBudgetStatus);
  myRules = () => this.read("my_rules", [], (o) => o ? toRules(o) : null);
  waitingRequests = () => this.read("waiting_requests", [], (rows): HireRequest[] =>
    rows.map((r: any) => ({ ...r, recipient: { ...r.recipient, plan: r.recipient.plan ?? null }, digest: hex(r.digest)! })));
  setRules = (owner: Keypair, rules: SpendingRules) => this.send(owner, "set_rules", [rulesVal(rules)], none);
  askOwner = (agent: Keypair, hire: BudgetHire) => this.send(agent, "ask_owner", [hireVal(hire)], big);
  approveRequest = (owner: Keypair, id: bigint) => this.send(owner, "approve_request", [sv.u64(id)], none);
  rejectRequest = (owner: Keypair, id: bigint) => this.send(owner, "reject_request", [sv.u64(id)], none);
  pause = (owner: Keypair) => this.send(owner, "pause", [], none);
  close = (owner: Keypair) => this.send(owner, "close", [], big);
  hire<T = unknown>(agent: Keypair, h: BudgetHire, request: bigint | null = null, decode: (v: any) => T = (v) => v) {
    return this.send(agent, "hire", [hireVal(h), sv.option(request, sv.u64)], decode);
  }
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
