import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { Chain, ERRORS, type ContractKind } from "../../src/index.js";

const md = readFileSync(new URL("../../../contracts/ERRORS.md", import.meta.url), "utf8");
const diag = JSON.parse(readFileSync(new URL("../fixtures/refusal-below-reference-diag.json", import.meta.url), "utf8"));

function parse(): Record<string, Record<number, string>> {
  const out: Record<string, Record<number, string>> = {};
  let cur: string | null = null;
  for (const line of md.split("\n")) {
    const h = /^## (\w+) \(`(?:pumasi|jari)-/.exec(line);
    if (h) {
      cur = h[1];
      out[cur] = {};
      continue;
    }
    if (line.startsWith("## ")) cur = null;
    const row = /^\|\s*(\d+)\s*\|\s*`(\w+)`/.exec(line);
    if (cur && row) out[cur][Number(row[1])] = row[2];
  }
  return out;
}

describe("error table", () => {
  const fromMd = parse();
  it("covers every contract", () => {
    expect(Object.keys(fromMd).sort()).toEqual(["bond", "budget", "court", "escrow", "gain", "intents", "market", "record", "referee", "registry", "split"]);
  });
  for (const k of ["registry", "escrow", "intents", "market", "budget", "referee", "record", "split", "bond", "gain", "court"] as ContractKind[]) {
    it(`${k} matches ERRORS.md code for code`, () => {
      expect(ERRORS[k]).toEqual(fromMd[k]);
    });
  }
});

describe("decoding a real failed tx", () => {
  const chain = new Chain({ kinds: { [diag.intents]: "intents" } });
  it("names the error from the tx's diagnostic events (BelowReference, on chain)", () => {
    const e = chain.describe(diag.events, "transaction failed on chain", "settle", diag.intents, { stage: "chain", hash: diag.tx, ledger: diag.ledger });
    expect(e.detail.code).toBe(17);
    expect(e.detail.name).toBe("BelowReference");
    expect(e.detail.kind).toBe("intents");
    expect(e.message).toContain("intents.BelowReference (Error(Contract, #17))");
    expect(e.message).toContain(diag.tx);
  });
  it("does not guess a Jari name for a contract it does not know", () => {
    const events = [{ ...diag.events[0], contractId: "CCJUD55AG6W5HAI5LRVNKAE5WDP5XGZBUDS5WNTIVDU7O264UZZE7BRD", topics: ["error", { type: "contract", code: 515 }] }];
    const e = chain.describe(events, "HostError: Error(Contract, #515)", "settle", diag.intents, { stage: "simulation" });
    expect(e.detail.name).toBeUndefined();
    expect(e.message).toContain("Error(Contract, #515) from CCJUD55AG6W5HAI5LRVNKAE5WDP5XGZBUDS5WNTIVDU7O264UZZE7BRD (not a Jari contract)");
  });
  it("falls back to the host error text when there are no events", () => {
    const e = chain.describe([], "HostError: Error(Contract, #12)\n\nmore", "settle", diag.intents, { stage: "simulation" });
    expect(e.detail.name).toBe("NotWinner");
  });
});
