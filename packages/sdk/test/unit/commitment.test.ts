import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { Address } from "@stellar/stellar-sdk";
import { commitKeyFromSeed, commitPublicKeyHex, commitmentMessage, signCommitment, verifyCommitment } from "../../src/index.js";

const tv = JSON.parse(readFileSync(new URL("../../../contracts/market/test-vectors.json", import.meta.url), "utf8"));
const key = commitKeyFromSeed(Buffer.from(tv.secret_key_hex, "hex"));

describe("channel commitments (market/test-vectors.json)", () => {
  it("the market address encodes to the vector's ScVal XDR", () => {
    expect(Buffer.from(new Address(tv.market).toScVal().toXDR()).toString("hex")).toBe(tv.market_scval_xdr_hex);
  });
  it("derives the vector's public key", () => {
    expect(commitPublicKeyHex(key)).toBe(tv.public_key_hex);
  });
  for (const v of tv.vectors) {
    it(`channel ${v.channel}, cumulative ${v.cumulative}, calls ${v.calls}: message and signature byte for byte`, () => {
      const msg = commitmentMessage(tv.market, BigInt(v.channel), BigInt(v.cumulative), v.calls);
      expect(msg.toString("hex")).toBe(v.message_hex);
      const sig = signCommitment(key, tv.market, BigInt(v.channel), BigInt(v.cumulative), v.calls);
      expect(sig.toString("hex")).toBe(v.signature_hex);
      expect(verifyCommitment(tv.public_key_hex, tv.market, BigInt(v.channel), BigInt(v.cumulative), v.calls, sig)).toBe(true);
    });
  }
  it("a signature does not verify for other numbers, another channel or another market", () => {
    const v = tv.vectors[0];
    const sig = Buffer.from(v.signature_hex, "hex");
    const ch = BigInt(v.channel), cum = BigInt(v.cumulative);
    expect(verifyCommitment(tv.public_key_hex, tv.market, ch, cum + 1n, v.calls, sig)).toBe(false);
    expect(verifyCommitment(tv.public_key_hex, tv.market, ch, cum, v.calls + 1, sig)).toBe(false);
    expect(verifyCommitment(tv.public_key_hex, tv.market, ch + 1n, cum, v.calls, sig)).toBe(false);
    expect(verifyCommitment(tv.public_key_hex, "CBFLLBYZFMCBB6ZZJK7ANHLPRGUWZTBJD3MU43MQLEQXNB73DUMZL45F", ch, cum, v.calls, sig)).toBe(false);
  });
  it("refuses out-of-range numbers", () => {
    expect(() => commitmentMessage(tv.market, -1n, 0n, 0)).toThrow(/u64/);
    expect(() => commitmentMessage(tv.market, 0n, 1n << 127n, 0)).toThrow(/cumulative/);
    expect(() => commitmentMessage(tv.market, 0n, 0n, 2 ** 32)).toThrow(/u32/);
  });
});
