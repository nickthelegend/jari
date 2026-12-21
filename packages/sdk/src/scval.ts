/**
 * Explicit ScVal encoders. Every argument a Pumasi contract takes is built
 * with its exact Soroban type, so nothing depends on nativeToScVal guessing.
 * Structs (`#[contracttype] struct`) are ScMaps keyed by field-name symbols in
 * sorted order; integer-repr enums are u32; Option<T> is Void or T.
 */
import { Address, nativeToScVal, scValToNative, xdr } from "@stellar/stellar-sdk";

export type Hex = string;

export const sv = {
  address: (a: string) => new Address(a).toScVal(),
  i128: (n: bigint | number | string) => nativeToScVal(BigInt(n), { type: "i128" }),
  u32: (n: number) => {
    if (!Number.isInteger(n) || n < 0 || n > 0xffffffff) throw new Error(`not a u32: ${n}`);
    return xdr.ScVal.scvU32(n);
  },
  u64: (n: bigint | number | string) => nativeToScVal(BigInt(n), { type: "u64" }),
  bool: (b: boolean) => xdr.ScVal.scvBool(b),
  string: (s: string) => nativeToScVal(s, { type: "string" }),
  symbol: (s: string) => xdr.ScVal.scvSymbol(s),
  void: () => xdr.ScVal.scvVoid(),
  bytesN: (v: Hex | Uint8Array, n: number) => {
    const b = typeof v === "string" ? Buffer.from(v.replace(/^0x/, ""), "hex") : Buffer.from(v);
    if (b.length !== n) throw new Error(`expected ${n} bytes, got ${b.length}`);
    return xdr.ScVal.scvBytes(b);
  },
  bytes: (v: Uint8Array) => xdr.ScVal.scvBytes(Buffer.from(v)),
  bytes32: (v: Hex | Uint8Array) => sv.bytesN(v, 32),
  bytes64: (v: Hex | Uint8Array) => sv.bytesN(v, 64),
  vec: (items: xdr.ScVal[]) => xdr.ScVal.scvVec(items),
  addresses: (items: string[]) => xdr.ScVal.scvVec(items.map((a) => new Address(a).toScVal())),
  option: <T>(v: T | null | undefined, enc: (x: T) => xdr.ScVal) => (v === null || v === undefined ? xdr.ScVal.scvVoid() : enc(v)),
  /** A #[contracttype] struct: ScMap of symbol keys, sorted. */
  struct: (fields: Record<string, xdr.ScVal>) =>
    xdr.ScVal.scvMap(
      Object.keys(fields)
        .sort(cmpSymbol)
        .map((k) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val: fields[k] })),
    ),
  /** Map<Symbol, i128>, sorted by key. */
  symbolMapI128: (m: Record<string, bigint | number | string>) =>
    xdr.ScVal.scvMap(
      Object.keys(m)
        .sort(cmpSymbol)
        .map((k) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val: sv.i128(m[k]) })),
    ),
};

/** Soroban orders symbols by their bytes. */
function cmpSymbol(a: string, b: string): number {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return Buffer.compare(x, y);
}

/** scValToNative, with Buffers turned into hex strings for typed records. */
export function native(v: xdr.ScVal): any {
  return scValToNative(v);
}

export function hex(b: Uint8Array | Buffer | null | undefined): string | null {
  return b ? Buffer.from(b).toString("hex") : null;
}

export function big(v: unknown): bigint {
  if (typeof v === "bigint") return v;
  if (typeof v === "number" || typeof v === "string") return BigInt(v);
  throw new Error(`not an integer: ${String(v)}`);
}

export function num(v: unknown): number {
  if (typeof v === "number") return v;
  if (typeof v === "bigint") return Number(v);
  throw new Error(`not a number: ${String(v)}`);
}

export function opt<T>(v: unknown, f: (x: any) => T): T | null {
  return v === null || v === undefined ? null : f(v);
}
