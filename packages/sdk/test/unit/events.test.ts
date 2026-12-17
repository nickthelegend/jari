import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { xdr } from "@stellar/stellar-sdk";
import { decodeContractEvent, toSwapSettled, TOPIC_FIELDS } from "../../src/index.js";

const f = JSON.parse(readFileSync(new URL("../fixtures/hero-settle-events.json", import.meta.url), "utf8"));
const events = (f.events as string[])
  .map((e) => decodeContractEvent(xdr.ContractEvent.fromXDR(e, "base64"), { ledger: f.ledger, txHash: f.tx, id: "", closedAt: "" }))
  .filter((e) => e !== null);

describe("event decoding (hero settle tx, real XDR)", () => {
  it("finds the Pumasi events of the tx and ignores token/pair events", () => {
    const names = events.map((e) => e!.name);
    expect(names).toContain("swap.settled");
    expect(names.filter((n) => n === "registry.record").length).toBe(2);
    for (const n of names) expect(TOPIC_FIELDS[n]).toBeDefined();
  });
  it("swap.settled carries every receipt number", () => {
    const s = toSwapSettled(events.find((e) => e!.name === "swap.settled")!);
    expect(s).toMatchObject({
      id: 0n,
      user: "CCPDAQNUNKUES42MUZQHLQ2IJELQ7XRQDZZ2OGGYFZD3IKFKESMEHSN5",
      solver: "GC7QXAQYGT46YI2E52QFMZS6S6RYMYS52WYNV33JUU3SZVZU4ARQCVUH",
      amountIn: 50_000_000n,
      quote: 84_597_844n,
      signedMin: 452_364_113n,
      reference: 452_364_113n,
      promisedOut: 3_838_545_402n,
      delivered: 3_857_834_575n,
      surplus: 3_405_470_462n,
      userOut: 2_836_193_437n,
      solverOut: 1_021_641_138n,
      solverBps: 3000,
      legs: 1,
      hops: 2,
    });
    expect(s.contract ?? f.intents).toBe(f.intents);
  });
  it("the registry.record events are written by the intents contract for Dul", () => {
    const recs = events.filter((e) => e!.name === "registry.record");
    for (const r of recs) {
      expect(r!.fields.reporter).toBe(f.intents);
      expect(r!.fields.who).toBe("GC7QXAQYGT46YI2E52QFMZS6S6RYMYS52WYNV33JUU3SZVZU4ARQCVUH");
    }
  });
});
