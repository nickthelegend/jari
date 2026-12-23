/** What the real ledger says about an account that is there and one that isn't, and that a new one is still funded. */
import { Keypair } from "@stellar/stellar-sdk";
import { expect, it } from "vitest";
import { Chain, ensureFunded, spendable } from "../../src/index.js";

const chain = new Chain();

it("reads one that is there, and says that a missing one is missing", async () => {
  expect((await chain.server.getAccount(chain.readAccount)).accountId()).toBe(chain.readAccount);
  const nobody = Keypair.random().publicKey();
  await expect(chain.server.getAccount(nobody)).rejects.toThrow(`Account not found: ${nobody}`);
  await expect(spendable(chain.server, nobody)).rejects.toThrow(`Account not found: ${nobody}`);
}, 30_000);

it("a missing one is funded once", async () => {
  const me = Keypair.random().publicKey();
  expect(await ensureFunded(chain, me)).toBe(true);
  expect(await ensureFunded(chain, me)).toBe(false);
  expect(await spendable(chain.server, me)).toBeGreaterThan(90_000_000_000n);
}, 90_000);
