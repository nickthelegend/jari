/** A connection that isn't there must not be taken for an account that isn't there. A port nobody listens on; no network. The answer of a real ledger: test/testnet/account.test.ts. */
import { rpc } from "@stellar/stellar-sdk";
import { describe, expect, it, vi } from "vitest";
import { Chain, ensureFunded, isBusy, spendable } from "../../src/index.js";

const away = new Chain({ rpcUrl: "http://127.0.0.1:9" });
const me = away.readAccount;
const why = (job: Promise<unknown>) => job.then(() => new Error("it answered"), (e: Error) => e);

describe("no answer about an account", () => {
  it("the library alone calls it missing; once this fails, our Server can go", async () => {
    expect((await why(new rpc.Server("http://127.0.0.1:9", { allowHttp: true }).getAccount(me))).message).toBe(`Account not found: ${me}`);
  });
  it("keeps its own error, which says that asking again makes sense", async () => {
    for (const job of [away.server.getAccount(me), away.server.getAccountEntry(me), spendable(away.server, me)]) {
      const e = await why(job);
      expect(e.message).not.toMatch(/not found|it answered/i);
      expect(isBusy(e)).toBe(true);
    }
  });
  it("nobody asks the faucet for a wallet that may well be there", async () => {
    const asked = vi.spyOn(globalThis, "fetch");
    expect((await why(ensureFunded(away, me))).message).not.toMatch(/not found|friendbot|it answered/i);
    expect(asked.mock.calls.filter(([url]) => String(url).includes("friendbot"))).toEqual([]);
    asked.mockRestore();
  }, 20_000); // the ledger is asked five times first
});

describe("busy, or an answer", () => {
  it("a status of the server or its own words are a reason to ask again", () => {
    for (const e of [Object.assign(new Error("x"), { response: { status: 503 } }), new Error("Request failed with status code 429"), new Error("Horizon /ledgers: HTTP 502"), new Error("preflight queue full; retry later"), "due to timeout"])
      expect(isBusy(e), String(e)).toBe(true);
  });
  it("what a contract refused isn't, whatever its number, and neither is a number in a text", () => {
    for (const e of [new Error("HostError: Error(Contract, #503)"), new Error("HostError: Error(Contract, #429) socket"), new Error("call 503 isn't on chain"), new Error("Request failed with status code 404"), null, {}])
      expect(isBusy(e), String(e)).toBe(false);
  });
});
