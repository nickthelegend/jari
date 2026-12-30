/** A seller who asks for something else than the price of a call is refused before anything is signed. Real purchases are on testnet: packages/mcp/test. */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Keypair } from "@stellar/stellar-sdk";
import { encodePaymentRequiredHeader } from "@x402/core/http";
import type { PaymentRequirements } from "@x402/core/types";
import { TESTNET, X402_NETWORK, type Jari } from "@jari/sdk";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buyCall } from "../../src/one-call.js";
import type { OnlineAgent } from "../../src/online.js";

const [owner, thief] = [Keypair.random().publicKey(), Keypair.random().publicKey()];
const good: PaymentRequirements = { scheme: "exact", network: X402_NETWORK, asset: TESTNET.usdc.sac, amount: "500000", payTo: owner, maxTimeoutSeconds: 60, extra: { areFeesSponsored: true, agent: "trend", call: 3, seal: "ab".repeat(32), size: "1", startsAt: 1, endsAt: 2 } };
let server: Server;
let answer: { status: number; terms?: Partial<PaymentRequirements>; body?: unknown };
let payments = 0;
let seller: OnlineAgent;

beforeAll(async () => {
  server = createServer((req, res) => {
    if (req.headers["payment-signature"] || req.method === "POST") payments++;
    const terms = answer.terms && encodePaymentRequiredHeader({ x402Version: 2, resource: { url: "http://x" }, accepts: [{ ...good, ...answer.terms }] });
    res.writeHead(answer.status, terms ? { "payment-required": terms } : {});
    res.end(JSON.stringify(answer.body ?? {}));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  seller = { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`, owner, card: { id: "trend", name: "Trend", trades: { record: null } } } as unknown as OnlineAgent;
});
afterAll(() => server.close());
// the chain is never asked: an unread one would throw another error
const buy = () => buyCall({} as Jari, seller, Keypair.random(), 10_000_000n);

describe("buying one call", () => {
  it("signs nothing when the money would go elsewhere, in another coin, or for another agent", async () => {
    for (const terms of [{ payTo: thief }, { asset: TESTNET.xlm }, { extra: { ...good.extra, agent: "other" } }, { network: "stellar:pubnet" }, { scheme: "upto" }] as Partial<PaymentRequirements>[]) {
      answer = { status: 402, terms };
      await expect(buy()).rejects.toThrow("Nothing was paid.");
    }
    expect(payments).toBe(0);
  });
  it("signs nothing for a call that isn't in the agent's record", async () => {
    answer = { status: 402, terms: {} };
    await expect(buy()).rejects.toThrow("Call 3 on offer isn't the one that is sealed on Stellar. Nothing was paid.");
    expect(payments).toBe(0);
  });
  it("passes on what the seller says when there is nothing to buy", async () => {
    answer = { status: 409, body: { code: "no_call", error: "Trend has no sealed call to sell now." } };
    await expect(buy()).rejects.toMatchObject({ code: "no_call", message: "Trend has no sealed call to sell now." });
  });
});
