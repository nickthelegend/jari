import { randomBytes } from "node:crypto";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { readJson, sha256, writeJson } from "@jari/node/files";
import { JariError, fromUnits, hireVal, hourPlan, type BudgetHire, type BudgetStatus, type SpendCall } from "@jari/sdk";
import type { Spender } from "./court-tools.js";
import type { OnlineAgent } from "./online.js";

export const recipient = (a: OnlineAgent) => ({ owner: a.owner, id: a.card.id, plan: hourPlan(a.card) });

export function checkRules(s: BudgetStatus, a: OnlineAgent, amount: bigint, channel: boolean) {
  const r = s.rules;
  if (s.revoked) throw new Error("Ask your owner to replace this closed budget.");
  if (s.paused) throw new Error("Ask your owner to resume this paused budget.");
  if (!r) return;
  if (r.ends <= BigInt(Math.floor(Date.now() / 1000))) throw new Error("This budget ended, so ask your owner to extend it.");
  if (amount > r.perHire) throw new Error(`Lower this hire to ${fromUnits(r.perHire)} USDC including fees.`);
  if (s.spentToday + amount > r.perDay) throw new Error("Try after midnight UTC when today's limit resets.");
  if (r.allowed.length) {
    const who = recipient(a);
    if (!r.allowed.some((p) => p.id === who.id && p.owner === who.owner && p.plan === who.plan)) throw new Error("Choose an agent on your owner's list.");
    if (channel && who.plan === null) throw new Error("Choose a listed agent with an hourly plan.");
  }
  if (amount > s.balance) throw new Error("Lower this hire to fit the remaining balance.");
}

const actions: Record<string, string> = {
  BadRequest: "Check the request details and expiry with your owner.",
  NoPlan: "Choose a listed agent with an hourly plan.",
  QueueFull: "Ask your owner to decide the waiting requests.",
  AskFirst: "Repeat this hire to ask under the new approval limit.",
  PerHire: "Lower the amount to the latest per-hire limit.",
  NotAllowed: "Choose an agent on your owner's list.",
  CapPerDay: "Try again after the daily reset at midnight UTC.",
  CapPerProvider: "Wait until midnight UTC for this provider's limit to reset.",
  CapPerKind: "Wait until midnight UTC for this kind of spending to reset.",
  Ended: "Ask your owner for a later end date.",
  Paused: "Ask your owner to resume this paused budget.",
  Revoked: "Ask your owner for a new budget.",
  TooManyChannels: "Ask your owner for a new budget after twenty limits.",
};
export function readable(e: unknown): never {
  if (e instanceof JariError && e.detail.kind === "budget" && actions[e.detail.name ?? ""]) throw new JariError(actions[e.detail.name!], e.detail);
  throw e;
}

// Preserve the channel key or court salt and deadlines across processes. The
// contract compares the complete XDR again, even if a local file was altered.
interface Draft {
  nonce: string;
  at: number;
  request?: string;
}
export class Waiting extends Error {
  constructor(
    readonly request: string,
    message: string,
    readonly transaction?: string,
  ) {
    super(message);
  }
}
export async function prepare(b: Spender, a: OnlineAgent, amount: bigint, channel: boolean, context: string, reason: string, make: (d: Draft) => SpendCall, ask = false) {
  if (!reason.trim() || Buffer.byteLength(reason) > 160) throw new Error("Give a public reason of 1 to 160 bytes.");
  const { key, budget } = b.spender;
  const status = await budget.status();
  checkRules(status, a, amount, channel);
  const file = join(b.dir, "requests", sha256(JSON.stringify([budget.id, a.owner, a.card.id, String(amount), channel, context])) + ".json");
  const saved = readJson<Draft>(file);
  const d = saved ?? { nonce: randomBytes(32).toString("hex"), at: Math.floor(Date.now() / 1000) };
  const clear = () => {
    if (saved) rmSync(file, { force: true });
  };
  const call = make(d);
  const h: BudgetHire = { recipient: recipient(a), call, reason };
  const r = status.rules;
  if (ask && !r) throw new Error("Ask your owner for a new budget with rules.");
  if (r && (saved || ask || amount > r.askAbove)) {
    if (!saved) {
      const tx = await budget.askOwner(key, h).catch(readable);
      const request = String(tx.returnValue);
      writeJson(file, { ...d, request });
      throw new Waiting(
        request,
        ask ? `I asked your owner in request ${request}.` : `Above ${fromUnits(r.askAbove)} USDC your owner must agree, so I filed request ${request}.`,
        tx.hash,
      );
    }
    const row = (await budget.waitingRequests()).find((x) => String(x.id) === saved.request);
    if (!row) {
      clear();
      throw new Error(`Check with your owner because request ${saved.request} ended.`);
    }
    if (row.digest !== sha256(hireVal(h).toXDR())) throw new Error("Ask your owner to review the changed hire.");
    if (ask || !row.approved) throw new Waiting(String(row.id), `Request ${row.id} is ${row.approved ? "approved" : "waiting for your owner"}.`);
  }
  return {
    ...d,
    pay: async <T>(decode: (v: any) => T) => {
      const tx = await (r ? budget.hire(key, h, d.request ? BigInt(d.request) : null, decode) : budget.spend(key, call, decode)).catch(readable);
      clear();
      return tx;
    },
  };
}
