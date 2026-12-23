/** An account that isn't there, and a connection that isn't: the page must never take one for the other. Real testnet and a port nobody listens on; no Chrome. */
import { Chain } from "@jari/sdk";
import { Keypair } from "@stellar/stellar-sdk";
import { expect, it } from "vitest";
import { P, errText } from "../../src/data/chain";

const why = (job: Promise<unknown>) => job.then(() => "it answered", (e: unknown) => errText(e));

it("reads an account that is there", async () => {
  const me = P.chain.readAccount;
  expect((await P.chain.server.getAccount(me)).accountId()).toBe(me);
}, 30_000);

it("says that a missing account is missing", async () => {
  const nobody = Keypair.random().publicKey();
  expect(await why(P.chain.server.getAccount(nobody))).toBe(`Account not found: ${nobody}`);
}, 30_000);

it("never says it when no answer came", async () => {
  const away = new Chain({ rpcUrl: "http://127.0.0.1:9" });
  expect(await why(away.server.getAccount(away.readAccount))).not.toMatch(/not found|it answered/);
}, 30_000);
