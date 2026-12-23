/**
 * Live on Stellar testnet, with a new wallet that buys its own test USDC and
 * spends 0.001 of it. No mocks: the real @stellar/mpp server and client, a real
 * signed SAC transfer, Horizon for the outcome, and the agent server's health
 * and gateway against the deployed contracts.
 */
import http from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Keypair } from "@stellar/stellar-sdk";
import { buyUsdc, connect, ensureFunded, horizonTx, toUnits } from "@jari/sdk";
import { payingFetch, paywall, readReceipt } from "@jari/pay";
import { readDeployment } from "../../src/config.js";
import { startServer, type Server } from "../../src/server.js";

const d = readDeployment();
const USDC = d.tokens.usdc;
const scout = d.agents.scout.address;
const retiredBudget = d.retired[0].contract;

describe("MPP Charge, paid for real", () => {
  let srv: http.Server;
  let url = "";
  let work = 0;
  const buyer = Keypair.random();
  beforeAll(async () => {
    const { chain } = connect(d);
    await ensureFunded(chain, buyer.publicKey());
    await buyUsdc(chain, buyer, toUnits(1));
    const pw = paywall({ recipient: scout, currency: USDC });
    srv = http.createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const ch of req) chunks.push(ch as Buffer);
      const out = await pw.charge({ url: `${url}${req.url}`, method: req.method!, headers: req.headers, body: Buffer.concat(chunks) }, { amount: "0.001", description: "testnet suite" });
      const r = out.paid ? (work++, out.respond({ ok: true, reference: out.receipt.reference })) : out.response;
      res.writeHead(r.status, Object.fromEntries(r.headers));
      res.end(Buffer.from(await r.arrayBuffer()));
    });
    await new Promise<void>((r) => srv.listen(0, r));
    url = `http://127.0.0.1:${(srv.address() as any).port}`;
  }, 90_000);
  afterAll(() => new Promise<void>((r) => srv.close(() => r())));

  it("402 -> signed USDC SAC transfer -> 200 with a receipt whose tx is successful on Horizon", async () => {
    const steps: string[] = [];
    const f = payingFetch({ secret: buyer.secret(), onProgress: (e) => steps.push(e.type) });
    const res = await f.fetch(`${url}/call`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    expect(res.status).toBe(200);
    const receipt = readReceipt(res)!;
    expect(receipt.method).toBe("stellar");
    expect(receipt.status).toBe("success");
    expect(receipt.reference).toMatch(/^[0-9a-f]{64}$/);
    expect((await res.json()).reference).toBe(receipt.reference);
    expect(steps).toEqual(expect.arrayContaining(["challenge", "signed"]));
    expect(work).toBe(1);
    let h = await horizonTx(receipt.reference);
    for (let i = 0; !h && i < 10; i++) {
      await new Promise((r) => setTimeout(r, 1500));
      h = await horizonTx(receipt.reference);
    }
    expect(h?.successful).toBe(true);
  }, 90_000);
});

describe("agent server against the deployed contracts", () => {
  let s: Server;
  beforeAll(async () => {
    // The last four are refusals, each before a key is used. The server wants the keys to be there first, and whoever
    // cloned this has none: a missing one becomes a new wallet's, or a word that Anthropic would turn away.
    for (const who of ["OWNER", "SCOUT"]) process.env[`JARI_${who}_SECRET`] ||= Keypair.random().secret();
    process.env.ANTHROPIC_API_KEY ||= "not-a-key";
    s = await startServer({ port: 8798, quiet: true });
  }, 30_000);
  afterAll(async () => {
    await s?.close();
  });
  const get = async (path: string) => {
    const r = await fetch(`${s.url}${path}`);
    return { status: r.status, body: (await r.json()) as any };
  };

  it("/api/health names the deployed contracts and the latest ledger", async () => {
    const { status, body } = await get("/api/health");
    expect(status).toBe(200);
    expect(body.contracts.escrow).toBe(d.contracts.escrow.contract);
    expect(body.ledger).toBeGreaterThan(6_300_000);
    expect(body.notLive.join(" ")).toMatch(/OPENAI_API_KEY.*OPENROUTER_API_KEY.*OZ_API_KEY/);
  }, 30_000);

  it("Ava's list of providers has the three team providers from the registry with reputation", async () => {
    const body: any = await s.tools.listProviders();
    const team = body.providers.filter((p: any) => p.runByTeam).map((p: any) => p.name);
    expect(team).toEqual(expect.arrayContaining(["Scout", "Coda", "Hazy"]));
    const hazy = body.providers.find((p: any) => p.name === "Hazy");
    expect(hazy.disclosure).toMatch(/weak prompt/);
    expect(hazy.reputation).toHaveProperty("failed");
  }, 60_000);

  it("what Ava is told about a job matches the escrow contract", async () => {
    const n = Number(await s.ctx.p.escrow.jobCount());
    expect(n).toBeGreaterThan(0);
    const body: any = await s.tools.jobStatus(String(n - 1));
    const j = await s.ctx.p.escrow.job(n - 1);
    expect(body.status).toBe(j.status);
    expect(body.milestones).toHaveLength(j.milestones.length);
  }, 60_000);

  it("the owner revoke route refuses a confirm that is not this server's budget id, before any tx", async () => {
    const r = await fetch(`${s.url}/api/owner/revoke`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ confirm: retiredBudget }) });
    expect(r.status).toBe(400);
    expect((await r.json()).code).toBe("confirm_mismatch");
    expect((await s.ctx.budget.status()).revoked).toBe(false);
    const h = (await get("/api/health")).body;
    expect(h.owner).toMatch(/^(ready|Setup required: JARI_OWNER_SECRET)$/);
  }, 30_000);

  it("a paid call naming a revoked budget is refused before any 402", async () => {
    const r = await fetch(`${s.url}/providers/scout/call`, { method: "POST", headers: { "content-type": "application/json", "x-jari-budget": retiredBudget }, body: JSON.stringify({ url: "https://example.com" }) });
    expect(r.status).toBe(403);
    expect((await r.json()).code).toBe("budget_revoked");
  }, 30_000);

  it("a paid call without payment gets the 402 challenge for the registered price", async () => {
    const r = await fetch(`${s.url}/providers/scout/call`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ url: "https://example.com" }) });
    expect(r.status).toBe(402);
    const h = r.headers.get("www-authenticate") ?? "";
    const req = JSON.parse(Buffer.from(/request="([^"]+)"/.exec(h)![1], "base64url").toString("utf8"));
    expect(req.recipient).toBe(scout);
    expect(req.amount).toBe(String(d.agents.scout.price));
  }, 30_000);

  it("work on a job that names another provider is refused (checked on chain)", async () => {
    const n = Number(await s.ctx.p.escrow.jobCount());
    let id = -1;
    for (let i = n - 1; i >= 0 && id < 0; i--) if ((await s.ctx.p.escrow.job(i)).provider !== scout) id = i;
    const r = await fetch(`${s.url}/providers/scout/work`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ job: String(id), idx: 0 }) });
    expect(r.status).toBe(403);
    expect((await r.json()).code).toBe("not_provider");
  }, 60_000);
});
