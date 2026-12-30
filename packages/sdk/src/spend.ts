/**
 * Exact `args: Vec<Val>` for every target the budget can pay, with the budget
 * contract as the buyer / user / owner / payer / subscriber, and the exact
 * amount the target will pull (the budget refuses with NotPulled otherwise).
 */
import type { xdr } from "@stellar/stellar-sdk";
import type { SpendCall } from "./contracts/budget.js";
import type { EscrowClient, OpenJobArgs, PostTaskArgs, LockPurchaseArgs } from "./contracts/escrow.js";
import type { IntentsClient, PostSwapArgs } from "./contracts/intents.js";
import type { MarketClient, OpenChannelArgs } from "./contracts/market.js";
import { courtTerms, type CourtClient, type HireArgs } from "./court.js";
import type { MilestoneIn } from "./types.js";

/** What open_job pulls: every milestone amount plus fee x verifier count. */
export function jobTotal(ms: MilestoneIn[]): bigint {
  return ms.reduce((t, m) => t + m.amount + m.fee * BigInt(m.verifiers.length), 0n);
}

export const spendCalls = {
  openJob(budget: string, escrow: EscrowClient, a: Omit<OpenJobArgs, "buyer">): SpendCall {
    return { kind: "job", provider: a.provider, amount: jobTotal(a.milestones), target: escrow.id, func: "open_job", args: escrow.openJobArgs({ ...a, buyer: budget }) };
  },
  /** A job with the agent's stake behind it. `person` is the key that spends: it accepts the work or objects, and what comes back goes to the budget. */
  hireWithStake(budget: string, court: CourtClient, a: Omit<HireArgs, "payer"> & { person: string }): SpendCall {
    return { kind: "job", provider: a.owner, amount: courtTerms(a.price).total, target: court.id, func: "hire", args: court.hireArgs({ ...a, payer: budget }) };
  },
  /** `provider` for a swap is the intents contract (the cap is per counterparty). */
  postSwap(budget: string, intents: IntentsClient, a: Omit<PostSwapArgs, "user">): SpendCall {
    return { kind: "swap", provider: intents.id, amount: a.amountIn, target: intents.id, func: "post_swap", args: intents.postSwapArgs({ ...a, user: budget }) };
  },
  openChannel(budget: string, market: MarketClient, a: Omit<OpenChannelArgs, "payer">): SpendCall {
    return { kind: "channel", provider: a.payee, amount: a.deposit, target: market.id, func: "open_channel", args: market.openChannelArgs({ ...a, payer: budget }) };
  },
  /** `provider` must be the plan's provider; `cost` = price_per_period x periods. */
  subscribe(budget: string, market: MarketClient, a: { plan: bigint; periods: number; provider: string; pricePerPeriod: bigint }): SpendCall {
    return {
      kind: "sub",
      provider: a.provider,
      amount: a.pricePerPeriod * BigInt(a.periods),
      target: market.id,
      func: "subscribe",
      args: market.subscribeArgs(budget, a.plan, a.periods),
    };
  },
  /** Tasks have no single provider; the arbiter is used as the cap key. */
  postTask(budget: string, escrow: EscrowClient, a: Omit<PostTaskArgs, "owner">): SpendCall {
    return { kind: "task", provider: a.arbiter, amount: a.reward, target: escrow.id, func: "post_task", args: escrow.postTaskArgs({ ...a, owner: budget }) };
  },
  lockPurchase(budget: string, escrow: EscrowClient, a: Omit<LockPurchaseArgs, "buyer">): SpendCall {
    return { kind: "buy", provider: a.provider, amount: a.amount, target: escrow.id, func: "lock_purchase", args: escrow.lockPurchaseArgs({ ...a, buyer: budget }) };
  },
};

