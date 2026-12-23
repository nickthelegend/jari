/** An account that isn't there, and a connection that isn't: the page must never take one for the other. Real testnet and a port nobody listens on; no Chrome. */
import { Keypair, rpc } from "@stellar/stellar-sdk";
import { expect, it } from "vitest";
import { P, errText, tellApart } from "../../src/data/chain";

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
  const away = new rpc.Server("http://127.0.0.1:9", { allowHttp: true });
  const me = P.chain.readAccount;
  expect(await why(away.getAccount(me))).toBe(`Account not found: ${me}`); // the library on its own: once this fails, tellApart can go
  tellApart(away);
  expect(await why(away.getAccount(me))).not.toMatch(/not found|it answered/);
}, 30_000);
