/**
 * The owner's daily limit, with the real model and real testnet money: many answers at once stay under it, and once it is
 * used up nobody is asked to pay. Needs the owner's API key (ANTHROPIC_API_KEY, or ANTHROPIC_ENV_FILE); costs about a cent.
 */
import { mkdirSync, mkdtempSync } from "node:fs";
import { join, resolve } from "node:path";
import { Keypair } from "@stellar/stellar-sdk";
import { TESTNET, ask, buyUsdc, commitPublicKeyHex, ensureFunded, fromUnits, nodeInfo, toUnits, type Commitment } from "@jari/sdk";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { REPO, readPointedKey } from "../../src/files.js";

try {
  process.loadEnvFile(resolve(REPO, ".env"));
} catch {
  /* no .env: the key may be in the environment */
}
readPointedKey();
const DAILY = 0.012;
const base = resolve(process.env.JARI_TEST_DIR ?? resolve(REPO, ".jari/tests"));
mkdirSync(base, { recursive: true });
process.env.JARI_LOCAL_DIR = mkdtempSync(join(base, "limit-"));
process.env.JARI_DAILY_USD = String(DAILY);
delete process.env.JARI_NODE_URL;

describe.skipIf(!process.env.ANTHROPIC_API_KEY)(`an owner who spends at most $${DAILY} a day`, () => {
  let node: Awaited<ReturnType<typeof import("../../src/start.js").start>>;
  let url: string;
  const me = Keypair.random();
  beforeAll(async () => {
    const { start } = await import("../../src/start.js");
    node = await start({ port: 0, name: "Test owner", listed: false, wordOnly: true, say: (h) => console.log("   ", h.text, h.tx ?? "") });
    url = `http://127.0.0.1:${node.port}`;
    await node.setUp;
    await ensureFunded(node.c.chain, me.publicKey());
    await buyUsdc(node.c.chain, me, toUnits(20));
  }, 240_000);
  afterAll(async () => {
    await node?.stop();
  });

  it("eight answers asked for at once: those that can't fit are refused, and the bill never passes the limit", async () => {
    const watcher = node.agents.find((a) => a.id === "watcher")!;
    const { spend } = node.claude;
    let most = 0;
    const look = setInterval(() => (most = Math.max(most, spend.usd)), 5);
    const one = async () => {
      let said = "";
      for await (const e of watcher.run("https://example.com/", new AbortController().signal, [])) if (e.type === "text") said += e.delta;
      return said;
    };
    const got = await Promise.allSettled(Array.from({ length: 8 }, one));
    clearInterval(look);
    const answered = got.filter((g) => g.status === "fulfilled" && g.value.length > 20).length;
    const refused = got.filter((g) => g.status === "rejected" && /owner's limit for today/.test(String(g.reason))).length;
    console.log(`    ${answered} answered, ${refused} refused, $${spend.usd.toFixed(5)} of $${DAILY} spent, never more than $${most.toFixed(5)}`);
    expect(answered + refused).toBe(8);
    expect([answered > 0, refused > 0]).toEqual([true, true]);
    expect(Math.max(most, spend.usd)).toBeLessThanOrEqual(DAILY);
  }, 120_000);

  it("at the limit the agent is offline and says why, a question on a paid limit is refused, and nothing was signed for", async () => {
    const open = (await nodeInfo(url)).agents.find((a) => a.id === "watcher")!;
    const deposit = toUnits("0.05");
    const commitKey = Keypair.random();
    const tx = await node.c.market.openChannel(me, { payee: node.owner.address, token: TESTNET.usdc.sac, deposit, commitKey: commitPublicKeyHex(commitKey), plan: null, pricePerCall: BigInt(open.unitPrice), refundWait: 3600n });
    node.claude.spend.hold(node.claude.spend.left)!();
    const info = await nodeInfo(url);
    expect(info.agents.find((a) => a.id === "watcher")).toMatchObject({ state: "offline", reason: "It reached its owner's limit for today" });

    const channel = String(tx.returnValue);
    let signed: Commitment | null = null;
    const asking = ask({ url, info, agent: "watcher", text: "https://example.com/", payer: { channel, commitKey, unitPrice: BigInt(open.unitPrice), calls: 0 }, onSigned: (c) => (signed = c) });
    await expect(asking.done).rejects.toThrow("It reached its owner's limit for today");
    expect(signed).toBeNull();

    // the person starts taking it all back alone; the owner has no signature to claim with
    const start = await node.c.market.closeStart(me, BigInt(channel));
    const ch = await node.c.market.channel(BigInt(channel));
    expect([ch.settled, ch.status]).toEqual([0n, "Closing"]);
    console.log(`    limit ${channel} of ${fromUnits(deposit)} USDC ${tx.hash}\n    being taken back ${start.hash}`);
  }, 120_000);
});
