/**
 * Channel commitments, byte for byte as the market contract builds them:
 *   msg = "pumasi-ch1" || ScVal(Address(market)).toXDR() || u64be(channel)
 *         || i128be(cumulative) || u32be(calls)
 *   sig = ed25519(payer commit key, msg)
 * The unit tests check this against packages/contracts/market/test-vectors.json.
 */
import { Address, Keypair, StrKey } from "@stellar/stellar-sdk";

export const COMMIT_DOMAIN = Buffer.from("pumasi-ch1");

export function commitmentMessage(market: string, channel: bigint | number, cumulative: bigint, calls: number): Buffer {
  const ch = BigInt(channel);
  if (ch < 0n || ch > 0xffffffffffffffffn) throw new Error(`channel id out of u64 range: ${ch}`);
  if (cumulative < 0n || cumulative > (1n << 127n) - 1n) throw new Error(`cumulative out of range: ${cumulative}`);
  if (!Number.isInteger(calls) || calls < 0 || calls > 0xffffffff) throw new Error(`calls out of u32 range: ${calls}`);
  const addr = Buffer.from(new Address(market).toScVal().toXDR());
  const b = Buffer.alloc(8 + 16 + 4);
  b.writeBigUInt64BE(ch, 0);
  b.writeBigUInt64BE(cumulative >> 64n, 8);
  b.writeBigUInt64BE(cumulative & 0xffffffffffffffffn, 16);
  b.writeUInt32BE(calls, 24);
  return Buffer.concat([COMMIT_DOMAIN, addr, b]);
}

/** A commit key: an ed25519 keypair separate from the payer's account key. */
export function commitKeyFromSeed(seed: Uint8Array): Keypair {
  if (seed.length !== 32) throw new Error("commit key seed must be 32 bytes");
  return Keypair.fromRawEd25519Seed(Buffer.from(seed));
}

export function commitPublicKeyHex(kp: Keypair): string {
  return Buffer.from(kp.rawPublicKey()).toString("hex");
}

export function signCommitment(kp: Keypair, market: string, channel: bigint | number, cumulative: bigint, calls: number): Buffer {
  return Buffer.from(kp.sign(commitmentMessage(market, channel, cumulative, calls)));
}

export function verifyCommitment(publicKeyHex: string, market: string, channel: bigint | number, cumulative: bigint, calls: number, sig: Uint8Array): boolean {
  const kp = Keypair.fromPublicKey(StrKey.encodeEd25519PublicKey(Buffer.from(publicKeyHex, "hex")));
  return kp.verify(commitmentMessage(market, channel, cumulative, calls), Buffer.from(sig));
}
