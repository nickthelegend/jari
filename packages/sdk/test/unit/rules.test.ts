import { describe, expect, it } from "vitest";
import { Keypair } from "@stellar/stellar-sdk";
import { hireVal, native, rulesVal, sv, toBudgetStatus, toRules } from "../../src/index.js";

describe("hiring budget ABI", () => {
  const recipient = {owner:Keypair.random().publicKey(),id:"reviewer",plan:0n};
  const rules = {perHire:10000001n,perDay:40000000n,askAbove:0n,ends:0xffffffffffffffffn,allowed:[recipient,{ ...recipient,plan:null }]};
  it("keeps exact amounts, zero plan ids and empty plans distinct", () => {
    expect(toRules(native(rulesVal(rules)))).toEqual(rules);
  });
  it("reads the original status without calling new entry points", () => {
    const row = { owner:"o", agent:"a",token:"t",balance:10n,revoked:false,day:1n,spent_today:2n,caps:{per_day:20n,per_provider_day:10n,per_kind:{}},channels:[] };
    expect(toBudgetStatus(row).rules).toBeUndefined();
    expect(toBudgetStatus({...row,paused:true,rules:[native(rulesVal(rules))]})).toMatchObject({paused:true,rules});
  });
  it("encodes the full invocation and the public reason", () => {
    const args = [sv.address(recipient.owner),sv.u64(0n)];
    const call = {kind:"channel" as const,provider:recipient.owner,target:"",func:"open_channel",amount:2n,args};
    expect(native(hireVal({recipient,call,reason:"Check"}))).toEqual({kind:"channel",recipient,reason:"Check",amount:2n,args:[recipient.owner,0n]});
  });
});
