/** What the page and the trading program conclude from a stake's entry. The contract's own tests are in packages/contracts/bond. */
import { Address, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { RECORD, canSettle, covers, missedIn, toBonded, type BondedAgent } from "../../src/index.js";

const G = "GB3T3ZH6GXEEN6CLTXQOQDLA6D7DYSDIS3E5O6X2H3J3KDUAFGWGC5NN";
const T = 1_798_000_000;
const u64 = (n: number) => nativeToScVal(n, { type: "u64" });
const i128 = (n: bigint) => nativeToScVal(n, { type: "i128" });
const map = (o: Record<string, xdr.ScVal>) => xdr.ScVal.scvMap(Object.keys(o).sort().map((k) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val: o[k] })));
const sealed = (at: number, end: number, b: number) => map({ seal: xdr.ScVal.scvBytes(Buffer.alloc(32, b)), at: u64(at), end: u64(end) });
/** The entry as the contract stores it. */
const entry = (waiting: xdr.ScVal[], missed: number[]) =>
  map({
    operator: new Address(G).toScVal(), token: new Address(G).toScVal(), plans: xdr.ScVal.scvVec([u64(4), u64(5)]), stake: i128(50_000_000n), held: i128(31_000_000n),
    made: xdr.ScVal.scvU32(9), waiting: xdr.ScVal.scvVec(waiting), missed: xdr.ScVal.scvVec(missed.map(u64)),
  });

describe("a stake, read from the ledger", () => {
  const [old, fresh] = [sealed(T, T + 4000, 1), sealed(T + 3600, T + 7600, 2)];
  it("numbers the calls that wait, and what it covers", () => {
    const b = toBonded(entry([old, fresh], [T - 90_000]), T + 4000);
    expect(b).toMatchObject({ operator: G, plans: [4n, 5n], stake: 50_000_000n, held: 31_000_000n, made: 9, missed: [T - 90_000], unposted: 0 });
    expect(b.waiting).toEqual([
      { index: 7, seal: "01".repeat(32), committedAt: T, endsAt: T + 4000, openBy: T + 4000 + RECORD.openFor },
      { index: 8, seal: "02".repeat(32), committedAt: T + 3600, endsAt: T + 7600, openBy: T + 7600 + RECORD.openFor },
    ]);
    expect([1n, 19_000_000n, 19_000_001n].map((pricePerPeriod) => covers(b, { id: 4n, pricePerPeriod }))).toEqual([true, true, false]);
    expect(covers(b, { id: 6n, pricePerPeriod: 1n })).toBe(false);
  });
  it("a call is missed one second after its three hours, whether or not somebody has posted it", () => {
    expect(toBonded(entry([old, fresh], []), T + 4000 + RECORD.openFor)).toMatchObject({ missed: [], unposted: 0 });
    const b = toBonded(entry([old, fresh], []), T + 4001 + RECORD.openFor);
    expect(b).toMatchObject({ missed: [T], unposted: 1 });
    expect(b.waiting.map((c) => c.index)).toEqual([8]);
  });
});

describe("a rental's money", () => {
  const hour = (start: number, periods = 1) => ({ start: BigInt(start), periodSecs: 3600n, periods });
  const agent = (p: Partial<BondedAgent>) => ({ waiting: [], missed: [], ...p }) as unknown as BondedAgent;
  it("is owed for a call sealed from its first second to before its last", () => {
    const b = agent({ missed: [T] });
    expect([T - 3600, T - 3599, T, T + 1].map((s) => missedIn(b, hour(s)))).toEqual([false, true, true, false]);
  });
  it("is free when the time is over and no call from it waits", () => {
    const wait = agent({ waiting: [{ index: 0, seal: "", committedAt: T + 3599, endsAt: 0, openBy: 0 }] });
    expect(canSettle(wait, hour(T), T + 9000)).toBe(false);
    expect(canSettle(wait, hour(T - 1), T + 9000)).toBe(true);
    expect([T + 3599, T + 3600].map((now) => canSettle(agent({}), hour(T), now))).toEqual([false, true]);
    expect(canSettle(agent({ missed: [T + 5] }), hour(T), T + 10)).toBe(true);
  });
});
