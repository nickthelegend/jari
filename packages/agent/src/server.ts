/**
 * The Pumasi agent server: one Node process on :8787.
 *
 *   Provider gateways  POST /providers/:id/call       paid per call with MPP Charge
 *                      POST /providers/:id/work       escrow job milestone (checked on chain)
 *                      POST /providers/:id/wholesale  Relay's wholesale calls (allocation on chain)
 *   Verifiers          POST /verifiers/:id/attest
 *   Reseller           POST /relay/call, POST /relay/settle
 *   Content            POST /content, GET /content/:sha256
 *   Ava                POST /api/chat (SSE)
 *   Owner              POST /api/owner/revoke  {confirm: <budget id>}  (owner token, or this machine only)
 *   Read API           GET /api/{health,providers,jobs,jobs/:id,intents,intents/:id,
 *                          plans,channels,budget,solvers,proof,workers,events(SSE)}
 *   Web app            GET everything else, when a built web app is given (webDir)
 *
 * Every value in the read API comes from chain or from recorded runs.
 */
import http from "node:http";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Keypair } from "@stellar/stellar-sdk";
import { Role, TESTNET, explorer, fromUnits, readEvents, type PumasiEvent } from "@pumasi/sdk";
import { paywall, type Paywall } from "@pumasi/pay";
import { PairGraph } from "@pumasi/solver-sdk";
import { CATALOG, PROVIDERS, SETUP_REQUIRED, VERIFIERS, X402, byId, envName, type ProviderId, type VerifierId } from "./catalog.js";
import { CONFIG, REPO_ROOT, SetupRequired, anthropicReady, hasKey, loadEnv } from "./config.js";
import { Ctx, ctx as getCtx } from "./ctx.js";
import { Refused, Services } from "./services.js";
import { Relay } from "./relay.js";
import { HttpRemote } from "./remote.js";
import { Tools } from "./tools.js";
import { chat, describeError, type ChatEvent } from "./ava.js";
import { sha256 } from "./content.js";
import { Workers } from "./workers.js";
import { HouseSolver } from "./house-solver.js";
import { sendFile, staticFile } from "./static.js";

const json = (res: http.ServerResponse, status: number, body: unknown) => {
  const s = JSON.stringify(body, (_k, v) => (typeof v === "bigint" ? v.toString() : v));
  res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  res.end(s);
};

async function readBody(req: http.IncomingMessage, max = 256 * 1024): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let n = 0;
  for await (const c of req) {
    n += (c as Buffer).length;
    if (n > max) throw new Refused("too_large", `body over ${max} bytes`, 413);
    chunks.push(c as Buffer);
  }
  return Buffer.concat(chunks);
}

const parseJson = (b: Buffer) => {
  try {
    return JSON.parse(b.toString("utf8") || "{}");
  } catch {
    throw new Refused("bad_json", "body is not JSON", 400);
  }
};

class RateLimit {
  private hits = new Map<string, number[]>();
  constructor(
    readonly max: number,
    readonly windowMs: number,
  ) {}
  check(key: string, what: string) {
    const now = Date.now();
    const h = (this.hits.get(key) ?? []).filter((t) => now - t < this.windowMs);
    if (h.length >= this.max) throw new Refused("rate_limited", `${what}: at most ${this.max} per ${Math.round(this.windowMs / 60000)} min from one address`, 429);
    h.push(now);
    this.hits.set(key, h);
  }
}

const ipOf = (req: http.IncomingMessage) => (process.env.PUMASI_TRUST_PROXY ? String(req.headers["x-forwarded-for"] ?? "").split(",")[0].trim() : "") || req.socket.remoteAddress || "?";
const isLocal = (req: http.IncomingMessage) => ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress ?? "") && !req.headers["x-forwarded-for"];

export interface Server {
  url: string;
  ctx: Ctx;
  services: Services;
  relay: Relay;
  tools: Tools;
  workers: Workers | null;
  close(): Promise<void>;
}

export async function startServer(o: { port?: number; budget?: string; quiet?: boolean; workers?: boolean; webDir?: string } = {}): Promise<Server> {
  loadEnv();
  const c = o.budget ? new Ctx({ budget: o.budget }) : getCtx();
  const port = o.port ?? CONFIG.port;
  const base = `http://localhost:${port}`;
  const services = new Services(c);
  const remote = new HttpRemote(base);
  const relaySigner = () => c.key("relay");
  const relay = new Relay(c, c.d.resalePlan ? BigInt(c.d.resalePlan) : null, async (input) => {
    // Relay -> Scout over Scout's wholesale endpoint, signed by Relay's key
    const plan = relay.scoutPlan;
    if (plan === null) throw new Refused("no_plan", "Relay has no Scout plan configured");
    const body = Buffer.from(JSON.stringify(input));
    const ts = Date.now();
    const kp = relaySigner();
    const sig = Buffer.from(kp.sign(Buffer.concat([Buffer.from(sha256(body), "hex"), Buffer.from(String(ts))]))).toString("hex");
    const res = await fetch(`${base}/providers/scout/wholesale`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-pumasi-reseller": kp.publicKey(), "x-pumasi-plan": plan.toString(), "x-pumasi-ts": String(ts), "x-pumasi-sig": sig },
      body,
    });
    const out: any = await res.json().catch(() => ({}));
    if (!res.ok) throw new Refused(out.code ?? "scout_failed", `Scout refused Relay's wholesale call: ${out.error ?? res.status}`, res.status);
    return out;
  });
  let house: HouseSolver | null = null;
  const tools = new Tools(c, remote, { buyer: () => c.key("ava"), owner: () => c.key("owner"), onSwap: (id) => house?.fill(id) });
  if (hasKey("hana") && process.env.PUMASI_SOLVER !== "off") house = new HouseSolver(c, (tools.graph ??= new PairGraph(c.p.chain.server, c.d.external.soroswapFactory, 180_000)), o.quiet);
  const paywalls = new Map<ProviderId, Paywall>();
  const paywallFor = (id: ProviderId) => {
    let p = paywalls.get(id);
    if (!p) {
      p = paywall({ recipient: c.address(id), currency: TESTNET.usdc.sac });
      paywalls.set(id, p);
    }
    return p;
  };
  const chatLimit = new RateLimit(CONFIG.rate.messages, CONFIG.rate.windowMs);
  const paidLimit = new RateLimit(60, 3600_000);
  const workLimit = new RateLimit(120, 3600_000);
  const contentLimit = new RateLimit(400, 3600_000);

  // ------------------------------------------------------------ events SSE
  const sseClients = new Set<http.ServerResponse>();
  const recent: PumasiEvent[] = [];
  let cursorLedger = 0;
  const contracts = [c.p.registry.id, c.p.escrow.id, c.p.intents.id, c.p.market.id, c.budgetId];
  const refereeId = c.p.referee.id;
  const pollEvents = async () => {
    try {
      if (!cursorLedger) cursorLedger = Math.max(1, (await c.p.chain.server.getLatestLedger()).sequence - 200);
      const evs = (await Promise.all([contracts, [refereeId]].map((ids) => readEvents(c.p.chain, ids, cursorLedger, { limit: 500 })))).flat().sort((a, b) => a.ledger - b.ledger);
      const seen = new Set(recent.map((e) => e.id));
      for (const e of evs) {
        if (seen.has(e.id)) continue;
        recent.push(e);
        for (const cl of sseClients) cl.write(`event: chain\ndata: ${JSON.stringify(e, (_k, v) => (typeof v === "bigint" ? v.toString() : v))}\n\n`);
        cursorLedger = Math.max(cursorLedger, e.ledger);
      }
      while (recent.length > 200) recent.shift();
    } catch {
      /* RPC hiccup: try again next tick */
    }
  };
  const evTimer = setInterval(pollEvents, 6000);
  evTimer.unref();
  const onTx = (t: unknown) => {
    for (const cl of sseClients) cl.write(`event: tx\ndata: ${JSON.stringify(t)}\n\n`);
  };
  c.bus.on("tx", onTx);

  const workers = o.workers ? new Workers(c, o.quiet) : null;

  // ------------------------------------------------------------ reads
  const readApi: Record<string, (params: string[], url: URL) => Promise<unknown>> = {
    health: async () => {
      const latest = await c.p.chain.server.getLatestLedger();
      return {
        ok: true,
        network: "stellar:testnet",
        ledger: latest.sequence,
        contracts: { registry: c.p.registry.id, escrow: c.p.escrow.id, intents: c.p.intents.id, market: c.p.market.id, referee: c.p.referee.id, budget: c.budgetId },
        anthropic: anthropicReady() ? "ready" : "Setup required: ANTHROPIC_API_KEY",
        owner: hasKey("owner") ? "ready" : `Setup required: ${envName("owner")}`,
        ownerRoute: process.env.PUMASI_OWNER_TOKEN ? "owner token" : "this machine only",
        keys: Object.fromEntries(CATALOG.map((x) => [x.id, hasKey(x.id) ? "ready" : `Setup required: ${envName(x.id)}`])),
        minted: Boolean(c.d.minted),
        // who this server speaks for, so the web app can name them (public keys only)
        agents: Object.fromEntries(CATALOG.map((x) => [x.id, { address: c.d.agents?.[x.id]?.address, name: c.d.minted ? c.d.agents?.[x.id]?.name : x.name }])),
        people: { [c.address("owner")]: "Owner", [c.address("ava")]: "Ava", [c.address("hana")]: "Hana" },
        solver: house ? "ready" : `Setup required: ${envName("hana")}`,
        notLive: [...SETUP_REQUIRED.map((x) => `${x.name}: Setup required (${x.env})`), `x402 rail: Setup required (${X402.env})`],
      };
    },
    providers: async () => tools.listProviders(),
    solvers: async () => {
      const list = await c.p.registry.list(Role.Solver);
      return {
        solvers: await Promise.all(
          list.map(async (a) => {
            const [info, rep] = await Promise.all([c.p.registry.get(a, Role.Solver), c.p.registry.rep(a)]);
            return { address: a, name: info?.name, endpoint: info?.endpoint, model: info?.model, runByTeam: info?.runByTeam, reputation: { wins: rep.wins, defaults: rep.defaults, surplusPaid: `${fromUnits(rep.surplusPaid)} XLM` }, explorer: explorer.account(a) };
          }),
        ),
      };
    },
    jobs: async (p) => {
      if (p[0]) return tools.jobStatus(p[0]);
      const n = Number(await c.p.escrow.jobCount());
      const ids = Array.from({ length: Math.min(n, 50) }, (_, i) => n - 1 - i);
      return { count: n, jobs: await Promise.all(ids.map((i) => tools.jobStatus(String(i)))) };
    },
    intents: async (p) => {
      if (p[0]) {
        const id = BigInt(p[0]);
        const [i, bids, rc] = await Promise.all([c.p.intents.intent(id), c.p.intents.bids(id), c.p.intents.receipt(id)]);
        return { intent: i, bids, receipt: rc };
      }
      const [n, ny] = await Promise.all([c.p.intents.count(), c.p.intents.yieldCount()]);
      const swaps = await Promise.all(Array.from({ length: Math.min(Number(n), 30) }, (_, k) => c.p.intents.intent(Number(n) - 1 - k)));
      const yields = await Promise.all(Array.from({ length: Math.min(Number(ny), 10) }, (_, k) => c.p.intents.yieldIntent(Number(ny) - 1 - k)));
      return { swapCount: Number(n), yieldCount: Number(ny), swaps, yields };
    },
    plans: async () => tools.listPlans(),
    channels: async () => {
      const n = Number(await c.p.market.channelCount());
      const chs = await Promise.all(Array.from({ length: Math.min(n, 30) }, (_, k) => c.p.market.channel(n - 1 - k)));
      return { count: n, channels: chs.map((ch) => ({ ...ch, payerName: c.nameOf(ch.payer), payeeName: c.nameOf(ch.payee), relay: ch.payee === c.d.agents?.relay?.address ? relay.state(ch.id.toString()) : undefined })) };
    },
    budget: async () => tools.budgetStatus(),
    proof: async () => proof(c),
    workers: async () => ({ referee: c.p.referee.id, workers: workers?.list ?? [] }),
  };

  const server = http.createServer(async (req, res) => {
    res.setHeader("access-control-allow-origin", "*");
    res.setHeader("access-control-allow-headers", "content-type, authorization, x-pumasi-budget, x-pumasi-role, x-pumasi-owner-token, x-pumasi-reseller, x-pumasi-plan, x-pumasi-ts, x-pumasi-sig");
    res.setHeader("access-control-expose-headers", "www-authenticate, payment-receipt");
    res.setHeader("access-control-allow-methods", "GET, POST, OPTIONS");
    if (req.method === "OPTIONS") return void res.writeHead(204).end();
    const url = new URL(req.url ?? "/", base);
    const parts = url.pathname.split("/").filter(Boolean);
    try {
      // -------------------------------------------------- read API
      if (req.method === "GET" && parts[0] === "api") {
        if (parts[1] === "events") {
          res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
          for (const e of recent.slice(-30)) res.write(`event: chain\ndata: ${JSON.stringify(e, (_k, v) => (typeof v === "bigint" ? v.toString() : v))}\n\n`);
          sseClients.add(res);
          const ping = setInterval(() => res.write(`: ping\n\n`), 20_000);
          req.on("close", () => {
            clearInterval(ping);
            sseClients.delete(res);
          });
          if (!cursorLedger) void pollEvents();
          return;
        }
        const h = readApi[parts[1] ?? ""];
        if (!h) throw new Refused("not_found", `no route ${url.pathname}`, 404);
        return json(res, 200, await h(parts.slice(2), url));
      }
      if (req.method === "GET" && parts[0] === "content" && parts[1]) {
        const b = c.content.get(parts[1]);
        res.writeHead(200, { "content-type": "text/plain; charset=utf-8", "x-sha256": parts[1] });
        return void res.end(b);
      }
      if (req.method === "GET" && o.webDir) {
        const file = staticFile(o.webDir, url.pathname);
        if (file) return sendFile(res, file);
      }
      if (req.method !== "POST") throw new Refused("not_found", `no route ${req.method} ${url.pathname}`, 404);

      // -------------------------------------------------- content
      if (parts[0] === "content" && parts.length === 1) {
        contentLimit.check(ipOf(req), "content uploads");
        const b = await readBody(req);
        return json(res, 200, { hash: c.content.put(b) });
      }

      // -------------------------------------------------- owner
      const ownerOk = () => {
        const tok = process.env.PUMASI_OWNER_TOKEN;
        const ok = tok ? req.headers["x-pumasi-owner-token"] === tok : isLocal(req);
        if (!ok) throw new Refused("owner_only", tok ? "the owner role needs the owner token" : "the owner role is only accepted from this machine (set PUMASI_OWNER_TOKEN to allow it remotely)", 403);
      };
      if (parts[0] === "api" && parts[1] === "owner" && parts[2] === "revoke") {
        ownerOk();
        if (!hasKey("owner")) throw new SetupRequired(envName("owner"), "the owner key");
        const body = parseJson(await readBody(req, 4 * 1024));
        if (body.confirm !== c.budgetId) throw new Refused("confirm_mismatch", `confirm must be this server's budget id (${c.budgetId})`, 400);
        return json(res, 200, await tools.run("revoke_budget", {}, "owner"));
      }

      // -------------------------------------------------- Ava
      if (parts[0] === "api" && parts[1] === "chat") {
        const body = parseJson(await readBody(req, 16 * 1024));
        if (typeof body.message !== "string" || !body.message.trim()) throw new Refused("bad_input", "message is required", 400);
        let role: "agent" | "owner" = "agent";
        if (body.role === "owner" || req.headers["x-pumasi-role"] === "owner") {
          ownerOk();
          role = "owner";
        }
        if (!anthropicReady()) throw new SetupRequired("ANTHROPIC_API_KEY", "Ava (Claude Haiku)");
        chatLimit.check(ipOf(req), "chat messages");
        res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
        const emit = (ev: ChatEvent) => res.write(`event: ${ev.type}\ndata: ${JSON.stringify(ev.data, (_k, v) => (typeof v === "bigint" ? v.toString() : v))}\n\n`);
        await chat(tools, body.message, typeof body.sessionId === "string" ? body.sessionId : undefined, emit, role);
        return void res.end();
      }

      // -------------------------------------------------- providers
      if (parts[0] === "providers" && PROVIDERS.includes(parts[1] as ProviderId)) {
        const id = parts[1] as ProviderId;
        if (!hasKey(id)) throw new SetupRequired(envName(id), byId(id).name);
        if (!anthropicReady()) throw new SetupRequired("ANTHROPIC_API_KEY", byId(id).name);
        if (parts[2] === "work") {
          workLimit.check(ipOf(req), "provider work");
          const b = parseJson(await readBody(req));
          return json(res, 200, await services.work(id, String(b.job), Number(b.idx)));
        }
        if (parts[2] === "wholesale") {
          const body = await readBody(req, 16 * 1024);
          const h = req.headers;
          return json(res, 200, await services.wholesale(id, { reseller: String(h["x-pumasi-reseller"] ?? ""), plan: BigInt(String(h["x-pumasi-plan"] ?? "0")), ts: Number(h["x-pumasi-ts"] ?? 0), sig: String(h["x-pumasi-sig"] ?? ""), body }));
        }
        if (parts[2] === "call") {
          paidLimit.check(ipOf(req), "paid calls");
          const body = await readBody(req, 16 * 1024);
          const input = parseJson(body);
          // 1. a request that names a budget is refused before any payment if that budget is revoked
          await services.checkBudget(typeof req.headers["x-pumasi-budget"] === "string" ? req.headers["x-pumasi-budget"] : undefined);
          // 2. MPP Charge: 402 challenge, then the payer's signed SAC transfer, verified and broadcast here
          const info = await c.p.registry.get(c.address(id), Role.Provider);
          if (!info) throw new Refused("not_registered", `${byId(id).name} is not registered on chain`, 503);
          const pay = await paywallFor(id).charge({ url: `${base}${url.pathname}`, method: "POST", headers: req.headers, body }, { amount: fromUnits(info.price), description: `${info.name}: one ${id === "coda" ? "code" : "research"} call` });
          if (!pay.paid) {
            res.writeHead(pay.response.status, Object.fromEntries(pay.response.headers));
            return void res.end(Buffer.from(await pay.response.arrayBuffer()));
          }
          let ledger = 0;
          try {
            const t = await c.p.chain.server.getTransaction(pay.receipt.reference);
            ledger = (t as any).ledger ?? 0;
          } catch {
            /* the receipt stands; the ledger is filled in by verify */
          }
          const payment = { ...pay.receipt, ledger, amount: `${fromUnits(info.price)} USDC`, payee: info.name, explorer: explorer.tx(pay.receipt.reference) };
          let out: unknown;
          try {
            out = await services.directWork(id, input);
          } catch (e) {
            const d = describeError(e);
            const r = pay.respond({ error: `paid, but the work failed: ${d.error}`, code: d.code, payment }, 502);
            res.writeHead(r.status, Object.fromEntries(r.headers));
            return void res.end(Buffer.from(await r.arrayBuffer()));
          }
          const r = pay.respond(JSON.parse(JSON.stringify({ ...(out as object), payment }, (_k, v) => (typeof v === "bigint" ? v.toString() : v))));
          res.writeHead(r.status, Object.fromEntries(r.headers));
          return void res.end(Buffer.from(await r.arrayBuffer()));
        }
      }

      // -------------------------------------------------- verifiers
      if (parts[0] === "verifiers" && VERIFIERS.includes(parts[1] as VerifierId) && parts[2] === "attest") {
        const id = parts[1] as VerifierId;
        if (!hasKey(id)) throw new SetupRequired(envName(id), byId(id).name);
        workLimit.check(ipOf(req), "verifier runs");
        const b = parseJson(await readBody(req));
        return json(res, 200, await services.attest(id, String(b.job), Number(b.idx)));
      }

      // -------------------------------------------------- Relay
      if (parts[0] === "relay") {
        if (!hasKey("relay")) throw new SetupRequired(envName("relay"), "Relay");
        const b = parseJson(await readBody(req));
        if (parts[1] === "call") {
          workLimit.check(ipOf(req), "relay calls");
          if (!b.commitment || !b.input?.url) throw new Refused("bad_input", "commitment and input.url are required", 400);
          return json(res, 200, await relay.call(b.commitment, b.input));
        }
        if (parts[1] === "settle") return json(res, 200, { settle: await relay.settle(String(b.channel), String(b.why ?? "on request"), Boolean(b.close)) });
      }
      throw new Refused("not_found", `no route ${req.method} ${url.pathname}`, 404);
    } catch (e) {
      if (res.headersSent) {
        res.write(`event: error\ndata: ${JSON.stringify(describeError(e))}\n\n`);
        return void res.end();
      }
      if (e instanceof SetupRequired) return json(res, 503, { error: `Setup required: ${e.env}`, code: "setup_required", env: e.env });
      const d = describeError(e);
      const status = e instanceof Refused ? e.status : (e as any)?.detail ? 409 : 500;
      if (!o.quiet && status >= 500) console.error(`[agent] ${req.method} ${url.pathname}: ${d.error}`);
      return json(res, status, d);
    }
  });

  await new Promise<void>((r, j) => {
    server.once("error", j);
    server.listen(port, () => r());
  });
  if (!o.quiet) console.log(`[agent] Pumasi agent server on ${base} (budget ${c.budgetId})`);
  return {
    url: base,
    ctx: c,
    services,
    relay,
    tools,
    workers,
    close: async () => {
      await workers?.close();
      await new Promise<void>((r) => {
        clearInterval(evTimer);
        c.bus.off("tx", onTx);
        for (const cl of sseClients) cl.end();
        server.close(() => r());
        server.closeAllConnections?.();
      });
    },
  };
}

/** Every recorded tx: deployments (uploads, deploys, setup, retired budgets, agent registrations) and runs/*.json. */
export function proof(c: Ctx) {
  const d: any = c.d;
  const rows: any[] = [];
  const add = (source: string, label: string, hash: string | undefined, ledger: number | undefined, expect = "success", reason?: string) => {
    if (hash) rows.push({ source, label, hash, ledger, expect, ...(reason ? { reason } : {}), explorer: explorer.tx(hash) });
  };
  for (const k of ["registry", "escrow", "intents", "market", "referee"]) {
    const x = d.contracts[k];
    add("deployments", `${k}: wasm upload`, x.uploadTx, x.uploadLedger);
    add("deployments", `${k}: deploy ${x.contract}`, x.deployTx, x.deployLedger);
  }
  for (const [n, b] of Object.entries<any>(d.contracts.budgets)) {
    add("deployments", `budget:${n}: wasm upload`, b.uploadTx, b.uploadLedger);
    add("deployments", `budget:${n}: deploy ${b.contract}`, b.deployTx, b.deployLedger);
    add("deployments", `budget:${n}: fund`, b.fundTx?.hash ?? b.fundTx, b.fundTx?.ledger ?? b.fundLedger);
  }
  for (const r of d.retired ?? []) {
    add("deployments", `${r.name}: wasm upload`, r.uploadTx, r.uploadLedger);
    add("deployments", `${r.name}: deploy ${r.contract}`, r.deployTx, r.deployLedger);
    if (r.revoke) add("deployments", r.revoke.label, r.revoke.hash, r.revoke.ledger);
  }
  for (const s of d.setup ?? []) add("deployments", s.label, s.hash, s.ledger);
  for (const [, a] of Object.entries<any>(d.agents ?? {})) if (a.register) add("deployments", a.register.label, a.register.hash, a.register.ledger);
  let files: string[] = [];
  try {
    files = readdirSync(resolve(REPO_ROOT, "runs")).filter((f) => f.endsWith(".json")).sort();
  } catch {
    files = [];
  }
  for (const f of files) {
    try {
      const r = JSON.parse(readFileSync(resolve(REPO_ROOT, "runs", f), "utf8"));
      for (const t of r.txs ?? []) add(`runs/${f}`, t.label, t.hash, t.ledger, t.expect ?? "success", t.reason);
    } catch {
      /* skip unreadable */
    }
  }
  const seen = new Set<string>();
  const unique = rows.filter((r) => (seen.has(r.hash) ? false : (seen.add(r.hash), true)));
  return { count: unique.length, refusals: unique.filter((r) => r.expect !== "success").length, txs: unique };
}

export { Keypair };
