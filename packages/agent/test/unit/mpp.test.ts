/**
 * MPP Charge 402 round trip against a local server built with the real
 * @stellar/mpp + mppx packages (through @pumasi/pay). Without a payment the
 * server answers 402 with a Stellar charge challenge for the exact amount,
 * recipient and currency. The paid leg (signed SAC transfer, broadcast,
 * receipt) runs in the testnet suite.
 */
import http from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Keypair } from "@stellar/stellar-sdk";
import { paywall } from "@pumasi/pay";

const USDC = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";
const recipient = Keypair.random().publicKey();
let srv: http.Server;
let url = "";
let served = 0;

beforeAll(async () => {
  const pw = paywall({ recipient, currency: USDC });
  srv = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const ch of req) chunks.push(ch as Buffer);
    const out = await pw.charge({ url: `${url}${req.url}`, method: req.method!, headers: req.headers, body: Buffer.concat(chunks) }, { amount: "0.01", description: "unit test call" });
    const r = out.paid ? (served++, out.respond({ ok: true })) : out.response;
    res.writeHead(r.status, Object.fromEntries(r.headers));
    res.end(Buffer.from(await r.arrayBuffer()));
  });
  await new Promise<void>((r) => srv.listen(0, r));
  url = `http://127.0.0.1:${(srv.address() as any).port}`;
});
afterAll(() => new Promise<void>((r) => srv.close(() => r())));

const challengeOf = (h: string) => {
  const req = /request="([^"]+)"/.exec(h)?.[1];
  return req ? JSON.parse(Buffer.from(req, "base64url").toString("utf8")) : null;
};

describe("MPP Charge paywall", () => {
  it("answers 402 with a stellar charge challenge and does no work", async () => {
    const res = await fetch(`${url}/providers/scout/call`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    expect(res.status).toBe(402);
    const h = res.headers.get("www-authenticate") ?? "";
    expect(h).toMatch(/^Payment /);
    expect(h).toContain('method="stellar"');
    expect(h).toContain('intent="charge"');
    const req = challengeOf(h);
    expect(req.recipient).toBe(recipient);
    expect(req.currency).toBe(USDC);
    expect(req.amount).toBe("100000");
    expect(served).toBe(0);
  });

  it("refuses a made-up credential", async () => {
    const res = await fetch(`${url}/x`, { method: "POST", headers: { authorization: 'Payment eyJmb28iOiJiYXIifQ' }, body: "{}" });
    expect([400, 401, 402]).toContain(res.status);
    expect(served).toBe(0);
  });
});
