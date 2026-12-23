/**
 * The whole money path on Stellar testnet: a new owner, a new person, the real model, real USDC. Nothing is stubbed.
 * Needs the Proofreader's model (`pnpm model`, 1.28 GB once); without it these tests are skipped.
 */
import { existsSync, mkdirSync, mkdtempSync } from "node:fs";
import { join, resolve } from "node:path";
import { Keypair } from "@stellar/stellar-sdk";
import { TESTNET, ask, buyUsdc, closeChannel, commitPublicKeyHex, ensureFunded, fromUnits, nodeInfo, splitParts, toUnits, type AnswerEvent, type Payer } from "@jari/sdk";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { REPO } from "../../src/files.js";

const base = resolve(process.env.JARI_TEST_DIR ?? resolve(REPO, ".jari/tests"));
mkdirSync(base, { recursive: true });
process.env.JARI_MODEL_FILE ??= resolve(REPO, ".jari/models/Qwen3.5-2B-Q4_K_M.gguf");
process.env.JARI_LOCAL_DIR = mkdtempSync(join(base, "desk-"));
delete process.env.ANTHROPIC_API_KEY;

const LONG = `last year me and my brother has open a small bakery near to the station. in the beginning nobody come, honestly we was thinking to close it before the winter. then one morning a lady buy twelve croissant for her office and the next day she come back with her boss.

now we are sell out before 9 every day and i still not believe it. my brother wake up at 3 and i am there at 4, its hard but we is happy. the only problem are the oven, it is very old and it make a strange noise since monday.

if you comes to the station please say hello to us. we has coffee too, and on friday there is always some cinnamon rolls who my mother make at home. she dont want to tell us the recipe.`;

describe.skipIf(!existsSync(process.env.JARI_MODEL_FILE))("asking an agent, with the Proofreader's model (pnpm model)", () => {
  const me = Keypair.random();
  const commitKey = Keypair.random();
  let node: Awaited<ReturnType<typeof import("../../src/start.js").start>>;
  let url: string;
  let payer: Extract<Payer, { channel: string }>;
  const log: string[] = [];

  beforeAll(async () => {
    const { start } = await import("../../src/start.js");
    node = await start({ port: 0, name: "Test owner", listed: false, say: (h) => (log.push(h.text), console.log("   ", h.text, h.tx ?? "")) });
    await node.weights.settled();
    if (node.weights.state !== "ready") throw new Error("This test needs the Proofreader's model. Run: pnpm model");
    url = `http://127.0.0.1:${node.port}`;
    while (node.owner.setup) await new Promise((r) => setTimeout(r, 500));
    const chain = node.c.chain;
    await ensureFunded(chain, me.publicKey());
    const buy = await buyUsdc(chain, me, toUnits(20));
    console.log("    bought USDC", buy.hash);
  }, 240_000);
  afterAll(async () => {
    await node?.stop();
  });

  it("opens a limit on chain", async () => {
    const info = await nodeInfo(url);
    const card = info.agents[0];
    expect(info.owner).toBe(node.owner.address);
    expect(card.state).toBe("online");
    const tx = await node.c.market.openChannel(me, { payee: info.owner, token: TESTNET.usdc.sac, deposit: toUnits("0.05"), commitKey: commitPublicKeyHex(commitKey), plan: null, pricePerCall: BigInt(card.unitPrice), refundWait: 3600n });
    payer = { channel: String(tx.returnValue), commitKey, unitPrice: BigInt(card.unitPrice), calls: 0 };
    console.log("    opened channel", payer.channel, tx.hash);
  }, 90_000);

  it("fixes a text, and the person has signed for exactly the words that came", async () => {
    const info = await nodeInfo(url);
    const text = "She dont like coffee, and her brother dont neither. We was waiting for a hour.";
    const { receipt, signed, text: got } = await ask({ url, info, agent: "proofreader", text, payer }).done;
    console.log("   ", got, "|", receipt.words, "words", fromUnits(receipt.cost), "USDC", receipt.secs, "s");
    expect(got).toMatch(/doesn't like coffee/);
    expect(receipt.ending).toBe("finished");
    expect(receipt.units).toBe(Math.ceil(receipt.words / 10));
    expect(signed!.calls).toBe(receipt.units);
    payer.calls = signed!.calls;
  }, 90_000);

  it("stops halfway: no word after Stop is paid for", async () => {
    const info = await nodeInfo(url);
    const before = payer.calls;
    let seen = "";
    const a = ask({
      url,
      info,
      agent: "proofreader",
      text: LONG,
      payer,
      onEvent: (e: AnswerEvent) => {
        if (e.type !== "text") return;
        seen += e.delta;
        if (seen.split(/\s+/).length > 45) a.stop();
      },
    });
    const { receipt, signed } = await a.done;
    console.log("    stopped at", receipt.words, "words sent,", seen.split(/\s+/).length, "seen,", receipt.units, "units", fromUnits(receipt.cost), "USDC");
    expect(receipt.ending).toBe("stopped");
    expect(receipt.units).toBeGreaterThanOrEqual(3);
    expect(receipt.units).toBeLessThanOrEqual(5);
    expect(signed!.calls - before).toBe(receipt.units);
    expect(seen.length).toBeLessThan(LONG.length);
    payer.calls = signed!.calls;
  }, 90_000);

  it("gives no more than thirty words to someone who doesn't sign", async () => {
    const info = await nodeInfo(url);
    const broken: Payer = { ...payer };
    // this payer's key signs nothing after the question
    const events: AnswerEvent[] = [];
    const real = globalThis.fetch;
    globalThis.fetch = ((u: any, i: any) => (String(u).endsWith("/pay") ? new Promise(() => {}) : real(u, i))) as typeof fetch;
    try {
      const { receipt } = await ask({ url, info, agent: "proofreader", text: LONG, payer: broken, onEvent: (e) => events.push(e) }).done;
      console.log("    unpaid after", receipt.words, "words");
      expect(receipt.ending).toBe("unpaid");
      expect(receipt.units).toBe(0);
      expect(receipt.words).toBeLessThanOrEqual(31);
    } finally {
      globalThis.fetch = real;
    }
  }, 90_000);

  it("stops at the limit, and never over it", async () => {
    // 0.05 USDC buys 500 words; this text is over 700
    const info = await nodeInfo(url);
    const { receipt, signed } = await ask({ url, info, agent: "proofreader", text: Array(5).fill(LONG).join("\n\n"), payer }).done;
    console.log("    limit reached after", receipt.words, "words, total", fromUnits(receipt.total));
    expect(receipt.ending).toBe("limit");
    expect(BigInt(signed!.cumulative)).toBeLessThanOrEqual(toUnits("0.05"));
    payer.calls = signed!.calls;
    await expect(ask({ url, info, agent: "proofreader", text: "One more.", payer }).done).rejects.toThrow(/limit is used up/);
  }, 120_000);

  it("pays the owner what was signed and sends the rest back in one transaction", async () => {
    const { commit } = await import("@jari/sdk");
    const info = await nodeInfo(url);
    const got = await closeChannel(url, commit(payer, info.market, payer.calls));
    console.log("    closed", got.hash, fromUnits(got.paid), "paid,", fromUnits(got.back), "back");
    const ch = await node.c.market.channel(BigInt(payer.channel));
    expect(ch.status).toBe("Closed");
    expect(ch.settled).toBe(BigInt(payer.calls) * payer.unitPrice);
    expect(ch.settled + ch.refunded).toBe(ch.deposit);
    expect(splitParts(LONG).length).toBe(3);
  }, 120_000);
});
