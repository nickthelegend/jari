import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Keypair } from "@stellar/stellar-sdk";
import { type BudgetStatus, type Jari } from "@jari/sdk";
import { Buyer } from "../../src/buyer.js";
import { pick, type OnlineAgent } from "../../src/online.js";
import { checkRules, recipient } from "../../src/rules.js";
import { plan } from "../../src/work.js";
import { TOOLS } from "../../src/tools.js";

const owner = Keypair.random().publicKey();
const a = { id: "reviewer", owner, card: { id: "reviewer", name: "Code reviewer", state: "online", plans: [{ every: "hour", id: "7" }] } } as OnlineAgent;
const b = { ...a, owner: Keypair.random().publicKey() };
const rules = { perHire: 10n, perDay: 15n, ends: 0xffffffffffffffffn, allowed: [recipient(a)], askAbove: 5n };
const status = { rules, balance: 20n, spentToday: 5n } as BudgetStatus;

describe("agent names and spending rules before submission", () => {
  it("recognizes names and ids without guessing between two owners", () => {
    expect(pick([a], " CODE reviewer ")).toBe(a);
    expect(pick([a], "REVIEWER")).toBe(a);
    expect(pick([a, b], owner + "/reviewer")).toBe(a);
    for (const who of [a, b]) expect(() => pick([a, b], "Code reviewer")).toThrow(who.owner + "/reviewer");
  });
  it("binds the owner, id and plan and checks both ceilings including the edge", () => {
    expect(() => checkRules(status, a, 10n, true)).not.toThrow();
    expect(() => checkRules(status, b, 10n, true)).toThrow("owner's list");
    expect(() => checkRules({ ...status, spentToday: 6n }, a, 10n, true)).toThrow("midnight UTC");
    expect(() => checkRules(status, a, 11n, true)).toThrow("including fees");
    expect(() => checkRules({ ...status, paused: true }, a, 1n, true)).toThrow("paused");
    expect(() => checkRules({ ...status, rules: { ...rules, ends: 0n } }, a, 1n, true)).toThrow("ended");
  });
  it("keeps an old budget usable and recognizes a revoke", () => {
    expect(() => checkRules({ ...status, rules: undefined }, b, 1n, true)).not.toThrow();
    expect(() => checkRules({ ...status, rules: undefined, revoked: true }, b, 1n, true)).toThrow("closed");
  });
  it("checks a group's combined daily limit before asking about or paying any part", async () => {
    const seller = { ...a, card: { ...a.card, unitPrice: "1" } };
    const buyer = {
      list: async () => [seller],
      spender: { budget: { status: async () => status } },
    } as unknown as Buyer;
    const part = { agent: "code Reviewer", task: "Read this", usdc: "0.0000006" };
    await expect(plan(buyer, { parts: [part, part], usdc: "0.0000012" })).rejects.toThrow("combined limits");
  });
  it("never enables owner signing through tool arguments", async () => {
    const buyer = new Buyer({} as Jari, mkdtempSync(join(tmpdir(), "buyer-tools-")));
    for (const name of ["approve_request", "reject_request", "pause", "close", "set_rules"]) {
      const tool = TOOLS.find((t) => t.name === name)!;
      await expect(tool.run(buyer, { owner: true, request: "1", per_day: "2", per_hire: "1", ends: new Date(Date.now() + 3600000).toISOString(), allowed: [], ask_above: "0" })).rejects.toThrow("owner");
    }
  });
});
