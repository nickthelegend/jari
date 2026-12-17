/** Relay's acceptance of signed cumulative commitments (pure, no chain). */
import { randomBytes } from "node:crypto";
import { Keypair } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { commitKeyFromSeed, commitPublicKeyHex, signCommitment, type Channel } from "@pumasi/sdk";
import { acceptCommitment, type Commitment } from "../../src/relay.js";

const MARKET = "CC4OZF6IZJTKIKI3UYONLKA72VISWXPFVXU4BFREJAZDNUMS2JCTF7F5";
const relay = Keypair.random().publicKey();
const ck = commitKeyFromSeed(randomBytes(32));
const ch: Channel = {
  id: 7n,
  payer: "CCKWC36KJJ2EGIATN6XVT5YOBEHRPY66XMKZ7HLD5Q2B3KSZTWQIF4TT",
  payee: relay,
  token: "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA",
  deposit: 100_000n,
  commitKey: commitPublicKeyHex(ck),
  plan: 0n,
  pricePerCall: 20_000n,
  refundWait: 120n,
  settled: 0n,
  calls: 0,
  status: "Open",
  closingAt: 0n,
  resale: true,
  provider: Keypair.random().publicKey(),
  royaltyBps: 1000,
  royaltiesPaid: 0n,
  refunded: 0n,
  createdAt: 0n,
};
const sign = (cum: bigint, calls: number, key = ck): Commitment => ({ channel: "7", cumulative: cum.toString(), calls, sig: signCommitment(key, MARKET, 7n, cum, calls).toString("hex") });

describe("Relay commitment acceptance", () => {
  it("accepts exactly one more call at the channel price", () => {
    const c1 = sign(20_000n, 1);
    expect(acceptCommitment(ch, MARKET, null, c1, relay, 0n)).toEqual({ cumulative: 20_000n, calls: 1 });
    expect(acceptCommitment(ch, MARKET, c1, sign(40_000n, 2), relay, 0n).calls).toBe(2);
  });

  it("continues from what is settled on chain when it has no local state", () => {
    const settled = { ...ch, settled: 120_000n, calls: 6, deposit: 300_000n };
    expect(acceptCommitment(settled, MARKET, null, sign(140_000n, 7), relay, 0n).calls).toBe(7);
  });

  it("refuses skipped or repeated calls, wrong amounts and overdrafts", () => {
    const c1 = sign(20_000n, 1);
    expect(() => acceptCommitment(ch, MARKET, c1, sign(60_000n, 3), relay, 0n)).toThrow(/exactly one more call/);
    expect(() => acceptCommitment(ch, MARKET, c1, sign(20_000n, 1), relay, 0n)).toThrow(/exactly one more call/);
    expect(() => acceptCommitment(ch, MARKET, c1, sign(30_000n, 2), relay, 0n)).toThrow(/exactly 20000 units/);
    const last = sign(100_000n, 5);
    expect(() => acceptCommitment(ch, MARKET, last, sign(120_000n, 6), relay, 0n)).toThrow(/over the deposit/);
  });

  it("refuses a signature from another key or for another channel", () => {
    const other = commitKeyFromSeed(randomBytes(32));
    expect(() => acceptCommitment(ch, MARKET, null, sign(20_000n, 1, other), relay, 0n)).toThrow(/does not verify/);
    const wrongCh = { ...sign(20_000n, 1), sig: signCommitment(ck, MARKET, 8n, 20_000n, 1).toString("hex") };
    expect(() => acceptCommitment(ch, MARKET, null, wrongCh, relay, 0n)).toThrow(/does not verify/);
  });

  it("refuses channels that are not Relay's, not open, or not for Scout's resale plan", () => {
    expect(() => acceptCommitment({ ...ch, payee: Keypair.random().publicKey() }, MARKET, null, sign(20_000n, 1), relay, 0n)).toThrow(/not Relay/);
    expect(() => acceptCommitment({ ...ch, status: "Closing" }, MARKET, null, sign(20_000n, 1), relay, 0n)).toThrow(/Closing/);
    expect(() => acceptCommitment({ ...ch, plan: 3n }, MARKET, null, sign(20_000n, 1), relay, 0n)).toThrow(/resale channel/);
    expect(() => acceptCommitment({ ...ch, resale: false }, MARKET, null, sign(20_000n, 1), relay, 0n)).toThrow(/resale channel/);
  });
});
