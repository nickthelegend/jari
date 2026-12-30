/**
 * Live: another AI agent buys one sealed call through the MCP server, from a new owner's server on this computer. The seal, the purse
 * and the payment are real, on Stellar testnet, with throwaway wallets. No model is asked for anything.
 */
import { randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Keypair } from "@stellar/stellar-sdk";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { RECORD, TESTNET, checkCall, connect, ensureFunded, horizonTx, readAgent, sealOf, tokenBalance, trustUsdc } from "@jari/sdk";
import { Buyer, type BoughtCall } from "@jari/cli/buyer";
import { Calls, Desk, Owner, REPO, deployment, findAgents, makeAgent, occupy, serve, type Engines, type Weights } from "@jari/node";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const [here, there] = [mkdtempSync(join(tmpdir(), "jari-seller-")), mkdtempSync(join(tmpdir(), "jari-buyer-"))];
process.env.JARI_LOCAL_DIR = here;
const c = connect(deployment());
const { chain } = c;
const record = c.record!;
const [owner, signer] = [Keypair.random(), Keypair.random()];
const ref = { contract: record.id, owner: owner.publicKey(), n: 0 };
const s = { coin: "ETH", up: true, salt: randomBytes(32).toString("hex") } as const;
const buyer = new Buyer(c, join(there, "buyer"));
let client: Client;
let server: ReturnType<typeof serve>;
let leave: () => void;
const call = async (name: string, args: Record<string, unknown> = {}) => (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: { text: string }[] };
const agent = () => `trend@${owner.publicKey().slice(0, 6)}`;

beforeAll(async () => {
  await Promise.all([owner, signer].map((k) => ensureFunded(chain, k.publicKey())));
  await trustUsdc(chain, owner);
  leave = await occupy(resolve(here, "trader/trend"));
  const calls = new Calls(owner.publicKey(), (m) => checkCall(chain, m));
  const seller = new Owner(c, owner, { name: "A new owner", endpoint: "http://localhost", runByTeam: false, say: () => {} });
  seller.setup = null;
  // a trading agent uses none of the models
  const desk = new Desk(c, seller, findAgents([resolve(REPO, "agents/trend")]).map((f) => makeAgent(f, {} as Engines)), () => {}, undefined, calls);
  server = serve(desk, {} as Weights);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  await record.open(signer, owner, { n: 0, signer: signer.publicKey(), name: "trend" });
  const hash = sealOf({ ...ref, index: 0, ...s });
  const tx = await record.commit(signer, { owner: ref.owner, n: 0, index: 0, seal: hash, size: RECORD.account / 10n, hold: 1800 });
  const on = (await readAgent(chain, ref))!.open[0];
  await calls.take({ v: 1, agent: "trend", record: ref, index: 0, ...s, hash, size: String(on.size), committedAt: Math.floor(Date.now() / 1000), startsAt: on.startsAt, endsAt: on.endsAt, openBy: on.openBy, commitTx: tx.hash, ledger: tx.ledger!, why: "ETH moved most" });
  client = new Client({ name: "jari-mcp-test", version: "0.0.0" });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [resolve(fileURLToPath(new URL("../..", import.meta.url)), "dist/main.js")], env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", JARI_LOCAL_DIR: there, JARI_NODE_PORT: String((server.address() as AddressInfo).port) } }));
}, 240_000);
afterAll(async () => {
  await client?.close();
  leave?.();
  server?.closeAllConnections();
  server?.close();
});

describe("one call, bought by another AI agent", () => {
  it("everybody can read that there is one, what it costs, and that the record is too young to judge", async () => {
    const r = JSON.parse((await call("read_record", { agent: agent() })).content[0].text);
    expect(r).toMatchObject({ calls: 0, usdc_per_call: "0.05", sealed_now: [{ call: 0 }], good_or_lucky: { answer: "Too early to tell. It speaks from 30 calls that don't overlap; so far there are 0." } });
    expect(JSON.stringify(r)).not.toContain(s.salt);
    expect(JSON.stringify(r)).not.toContain("ETH");
  }, 60_000);

  it("nothing is bought with an empty purse, or for more than was allowed", async () => {
    expect(await call("buy_call", { agent: agent(), max_usdc: "0.05" })).toMatchObject({ isError: true, content: [{ text: "The purse holds 0 USDC, and call 0 costs 0.05. Its owner fills it in a terminal: jari purse 0.50" }] });
    await buyer.purse("0.12", () => {});
    expect(await buyer.inPurse()).toBe(1_200_000n);
    expect(await call("buy_call", { agent: agent(), max_usdc: "0.04" })).toMatchObject({ isError: true, content: [{ text: "Trend's call 0 costs 0.05 USDC, and the most you allowed is 0.04. Nothing was paid." }] });
    expect(await buyer.inPurse()).toBe(1_200_000n);
  }, 180_000);

  it("pays, gets the call before it is opened, and checks it against the seal", async () => {
    const got = JSON.parse((await call("buy_call", { agent: agent(), max_usdc: "0.05" })).content[0].text) as BoughtCall;
    console.log(got.link);
    expect(got).toMatchObject({ call: 0, coin: "ETH", direction: "up", reason: "ETH moved most", matches_seal: true, paid_usdc: "0.05", purse_usdc: "0.07" });
    expect((await readAgent(chain, ref))!.open).toHaveLength(1);
    expect(await horizonTx(got.transaction!)).toMatchObject({ successful: true });
    expect(await tokenBalance(chain, TESTNET.usdc.sac, owner.publicKey())).toBe(500_000n);
  }, 120_000);

  it("the same call again costs nothing, and the rest of the purse goes back to its owner", async () => {
    expect(JSON.parse((await call("buy_call", { agent: agent(), max_usdc: "0.05" })).content[0].text)).toMatchObject({ call: 0, direction: "up", paid_usdc: "0", purse_usdc: "0.07" });
    expect(await buyer.purseBack()).toMatchObject({ text: "0.07 USDC is back in your wallet" });
    expect(await buyer.inPurse()).toBe(0n);
  }, 120_000);
});
