/** Real Stellar calls from two fresh buyer processes. No model, existing
 * identity, external agent or owner server is used. */
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Keypair } from "@stellar/stellar-sdk";
import { TESTNET, commitKeyFromSeed, connect, ensureFunded, signCommitment, toUnits, trustUsdc } from "@jari/sdk";
import { deployment } from "@jari/node";
import { expect, it } from "vitest";
import { Buyer } from "../../src/buyer.js";
import type { OnlineAgent } from "../../src/online.js";
import { TOOLS } from "../../src/tools.js";

it("asks once, survives restart, executes the approved channel and returns the rest", async () => {
  const c = connect(deployment());
  expect(c.chain.net.passphrase).toBe(TESTNET.passphrase);
  const seller = Keypair.random();
  const dir = mkdtempSync(join(tmpdir(), "rules-test-"));
  const owner = new Buyer(c, dir, undefined, true);
  const fresh = () => new Buyer(c, dir);
  const tool = (b: Buyer, name: string, args: object = {}) => TOOLS.find((t) => t.name === name)!.run(b, args);
  try {
    await ensureFunded(c.chain, seller.publicKey());
    await trustUsdc(c.chain, seller);
    await owner.connect("1", () => {});
    await tool(owner, "set_rules", { per_day: "1", per_hire: "0.5", ask_above: "0.1", ends: new Date(Date.now() + 3600000).toISOString(), allowed: [] });
    const agent = { owner: seller.publicKey(), id: "rules-test", card: { id: "rules-test", name: "Rules test", state: "online", unitPrice: "2000000", plans: [] } } as OnlineAgent;
    const amount = toUnits("0.2");
    const ask = () => fresh().newLimit(agent, amount);
    await expect(ask()).rejects.toThrow("request 1");
    await expect(ask()).rejects.toThrow("waiting");
    expect(await owner.waitingRequests()).toMatchObject([{ request: "1", approved: false, usdc: "0.2" }]);
    await expect(tool(fresh(), "approve_request", { request: "1" })).rejects.toThrow("owner");
    await tool(owner, "approve_request", { request: "1" });
    const limit = await ask();
    expect(await owner.waitingRequests()).toEqual([]);
    const ch = BigInt(limit.channel);
    const key = commitKeyFromSeed(Buffer.from(limit.seed, "hex"));
    await c.market.close(seller, ch, amount, 1, signCommitment(key, c.market.id, ch, amount, 1));
    await tool(owner, "pause");
    await expect(ask()).rejects.toThrow("paused");
    expect(await tool(owner, "close")).toMatchObject({ returned_usdc: "0.8" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 240000);
