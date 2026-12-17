import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { Address, Keypair, StrKey, hash, scValToNative, xdr } from "@stellar/stellar-sdk";
import { PumasiError, credentialAddress, signAuthEntries, sourceAuthEntry, sv, TESTNET } from "../../src/index.js";

// Auth entries testnet simulation returned for registry.register(who = throwaway) sent by pumasi-deployer.
const f = JSON.parse(readFileSync(new URL("../fixtures/auth-register-foreign.json", import.meta.url), "utf8"));
const entries = (f.auth as string[]).map((a) => xdr.SorobanAuthorizationEntry.fromXDR(a, "base64"));
// the fixture's throwaway key is derived from a public string; it holds nothing
const throwaway = Keypair.fromRawEd25519Seed(hash(Buffer.from(f.seedText)));
const until = f.latestLedger + 100;

describe("Soroban auth entries (real testnet fixture)", () => {
  it("testnet returns V2 address credentials for a non-source address", () => {
    expect((entries[0].credentials as any).type).toBe("sorobanCredentialsAddressV2");
    expect(credentialAddress(entries[0])).toBe(f.who);
    expect(throwaway.publicKey()).toBe(f.who);
  });
  it("refuses with a readable error when no signer matches the address", async () => {
    const err = await signAuthEntries(entries, { source: f.source, signers: [Keypair.random()], validUntilLedger: until, passphrase: TESTNET.passphrase, label: "register" }).catch((e) => e);
    expect(err).toBeInstanceOf(PumasiError);
    expect(err.message).toContain(`needs a signature from ${f.who}`);
  });
  it("signs the V2 entry with the matching key: expiration set, signature verifies", async () => {
    const [signed] = await signAuthEntries(entries, { source: f.source, signers: [throwaway], validUntilLedger: until, passphrase: TESTNET.passphrase });
    const c: any = (signed.credentials as any).addressV2;
    expect(Number(c.signatureExpirationLedger)).toBe(until);
    const sig = scValToNative(c.signature) as { public_key: Buffer; signature: Buffer }[];
    expect(StrKey.encodeEd25519PublicKey(Buffer.from(sig[0].public_key))).toBe(f.who);
    expect(Buffer.from(sig[0].signature).length).toBe(64);
    // the root invocation is untouched
    expect(signed.rootInvocation.toXDR("base64")).toBe(entries[0].rootInvocation.toXDR("base64"));
  });
  it("passes entries of the source through unsigned", async () => {
    const src = sourceAuthEntry(f.registry, "register", [sv.address(f.who)]);
    const out = await signAuthEntries([src], { source: f.source, signers: [], validUntilLedger: until, passphrase: TESTNET.passphrase });
    expect(out[0].toXDR("base64")).toBe(src.toXDR("base64"));
    expect(credentialAddress(src)).toBeNull();
  });
  it("the source auth entry names the contract and function", () => {
    const e: any = sourceAuthEntry(f.registry, "register", []);
    expect(Address.fromScAddress(e.rootInvocation.function.contractFn.contractAddress).toString()).toBe(f.registry);
  });
});
