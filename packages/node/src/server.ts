/** The owner's HTTP server. Anyone may list agents and ask; only this computer may see the desk or fetch a model. */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { callPath, type AnswerEvent } from "@jari/sdk";
import { Refused, type Signed } from "./channels.js";
import type { Ask, Desk, SeeCalls } from "./desk.js";
import { Gate, visitor } from "./gate.js";
import { PaymentNeeded } from "./sales.js";
import type { SettlementStore } from "./settlements.js";
import type { Weights } from "./weights.js";

const MAX_BODY = 120_000;
/** A program can be many files. Only where strangers' programs run. */
const MAX_PROGRAM = 1_500_000;
const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;

/** A request from this computer: a loopback socket, a loopback Host (so no rebinding), and no foreign page behind it. */
export function fromHere(req: Pick<IncomingMessage, "headers"> & { socket: { remoteAddress?: string } }): boolean {
  const ip = (req.socket.remoteAddress ?? "").replace(/^::ffff:/, "");
  if (ip !== "127.0.0.1" && ip !== "::1") return false;
  if (!LOCAL.test(req.headers.host ?? "")) return false;
  // a proxy or tunnel on this machine passes strangers through a loopback socket
  if (req.headers["x-forwarded-for"] || req.headers.forwarded || req.headers["cf-connecting-ip"]) return false;
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    return LOCAL.test(new URL(origin).host);
  } catch {
    return false;
  }
}

async function body<T>(req: IncomingMessage, max = MAX_BODY): Promise<T> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const b of req) {
    size += (b as Buffer).length;
    if (size > max) throw new Refused("too_long", "That is too long.", 413);
    parts.push(b as Buffer);
  }
  try {
    const x = JSON.parse(Buffer.concat(parts).toString("utf8"));
    if (x && typeof x === "object") return x as T;
  } catch {
    /* below */
  }
  throw new Refused("bad_json", "The request isn't JSON.");
}

export function serve(desk: Desk, weights: Weights, gate = new Gate(), settlements?: SettlementStore): Server {
  const { calls } = desk;
  const json = (res: ServerResponse, status: number, data: unknown) => {
    res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
    res.end(JSON.stringify(data));
  };
  const server = createServer({ requestTimeout: 20_000, headersTimeout: 10_000, connectionsCheckingInterval: 5_000 }, async (req, res) => {
    res.setHeader("access-control-allow-origin", "*");
    res.setHeader("access-control-expose-headers", "payment-required, payment-response");
    const { pathname: path, searchParams } = new URL(req.url ?? "/", "http://x");
    try {
      if (req.method === "OPTIONS") {
        res.writeHead(204, { "access-control-allow-methods": "GET, POST", "access-control-allow-headers": "content-type, payment-signature", "access-control-allow-private-network": "true", "access-control-max-age": "600" });
        return void res.end();
      }
      const what = `${req.method} ${path}`;
      if (what === "GET /health") return json(res, 200, { ok: true, owner: desk.owner.address });
      const who = fromHere(req) ? null : visitor(req);
      if (who) gate.call(who);
      if (what === "GET /agents") return json(res, 200, await desk.info(!who));
      if (what === "GET /settlements" && settlements?.archive) {
        res.writeHead(200, { "content-type": "application/json", "cache-control": "public, max-age=300" });
        return void res.end(JSON.stringify(settlements.archive));
      }
      if (what === "POST /pay") return json(res, 200, desk.pay(await body<Signed>(req)));
      if (what === "POST /stop") {
        const b = await body<{ job: string; units?: number }>(req);
        return json(res, 200, { stopped: desk.stop(String(b.job), b.units) });
      }
      if (what === "POST /close") {
        const s = await body<Signed>(req);
        if (who) gate.close(who);
        return json(res, 200, await desk.close(s));
      }
      if (what === "POST /ask") {
        const runner = desk.agents.find((a) => a.runs && desk.state(a, !who).state === "online");
        const q = await body<Ask>(req, runner ? MAX_PROGRAM : MAX_BODY);
        if (who && runner && q.agent === runner.id) gate.run(who);
        const out = who ? gate.ask(who) : () => {};
        const gone = new AbortController();
        res.on("close", () => gone.abort());
        const emit = (e: AnswerEvent) => {
          if (gone.signal.aborted) return;
          if (!res.headersSent) res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", "x-accel-buffering": "no" });
          res.write(`data: ${JSON.stringify(e)}\n\n`);
        };
        try {
          await desk.ask(q, emit, gone.signal, !who);
        } finally {
          out();
        }
        return void res.end();
      }
      // whom the agents here have hired, and what those were paid
      if (what === "GET /hires") return json(res, 200, { trees: desk.agents.flatMap((a) => a.trees ?? []) });
      // a receipt for every job, signed by the owner, and by the one who paid if it is right
      if (what === "POST /jobs/seen") {
        desk.seen(await body(req));
        return json(res, 200, { ok: true });
      }
      if (req.method === "GET" && path.startsWith("/jobs/")) {
        const a = desk.agents.find((x) => !x.trades && path === `/jobs/${x.id}`);
        if (!a) throw new Refused("no_agent", "There is no such agent here.", 404);
        return json(res, 200, desk.receipts.page(a.id, Math.max(0, Math.floor(Number(searchParams.get("from")) || 0))));
      }
      // a trading agent: its record for everyone, its sealed calls for the people who rent it
      if (req.method === "GET" && path.startsWith("/record/")) {
        const a = desk.agents.find((x) => x.trades && x.here() && path === `/record/${x.id}`);
        if (!a || !calls) throw new Refused("no_agent", "There is no such trading agent here.", 404);
        return json(res, 200, calls.saved(a.id));
      }
      // one sealed call for whoever pays, over x402: the 402 says what it costs, the same request with a payment gets it
      if (req.method === "GET" && path.startsWith("/calls/next/")) {
        const a = desk.agents.find((x) => x.trades && x.here() && path === callPath(x.id));
        if (!a || !desk.sales) throw new Refused("no_agent", "There is no such trading agent here.", 404);
        const payment = req.headers["payment-signature"];
        if (payment && who) gate.buy(who);
        const { sold, header, got } = await desk.sales.next(a, payment === undefined ? undefined : String(payment));
        res.on("finish", got);
        res.setHeader("payment-response", header);
        return json(res, 200, sold);
      }
      if (what === "POST /calls/open") return json(res, 200, await desk.seeCalls(await body<SeeCalls>(req)));
      if (what === "POST /calls/new") return json(res, 200, await desk.newCalls(String((await body<{ key: string }>(req)).key)));
      if (what === "POST /calls" && calls) {
        // only the owner's own trading agents: they run on this computer and can read its private folder
        if (who || !calls.allowed(req.headers.authorization)) throw new Refused("owner_only", "Only this owner's trading agents can do that, on this computer.", 403);
        return json(res, 200, { stored: await calls.take(await body(req)) });
      }
      if (what === "GET /desk" || what === "POST /desk/switch" || what === "POST /desk/claim" || what === "POST /model") {
        if (who) throw new Refused("owner_only", "Only the agent's owner can do that, on their own computer.", 403);
        if (what === "GET /desk") return json(res, 200, await desk.view());
        if (what === "POST /desk/switch") {
          const b = await body<{ agent: string; on: boolean }>(req);
          desk.switch(String(b.agent), b.on === true);
          return json(res, 200, { agent: b.agent, on: b.on === true });
        }
        if (what === "POST /desk/claim") return json(res, 200, { left: await desk.claim(true) });
        void weights.get();
        return json(res, 202, { state: weights.state, got: weights.got, bytes: weights.source.bytes });
      }
      throw new Refused("not_found", "Nothing here.", 404);
    } catch (e) {
      const r = e instanceof Refused ? e : new Refused("failed", (e as Error).message || "Something went wrong.", 502);
      if (!(e instanceof Refused)) desk.say({ kind: "trouble", text: `${req.method} ${path} failed: ${r.message}` });
      if (res.headersSent) {
        res.write(`data: ${JSON.stringify({ type: "error", code: r.code, message: r.message })}\n\n`);
        res.end();
      } else {
        if (r instanceof PaymentNeeded) res.setHeader("payment-required", r.header);
        json(res, r.status, { error: r.message, code: r.code });
      }
    }
  });
  if (settlements) server.once("listening", () => {
    void settlements.refresh();
    const timer = setInterval(() => void settlements.refresh(), 30 * 60_000).unref();
    server.once("close", () => clearInterval(timer));
  });
  server.maxConnections = 500;
  // the proxy in front of a public server keeps a connection for 90 s. If ours were the shorter one, it would sometimes send a question down one that is just closing: a 502
  server.keepAliveTimeout = 120_000;
  return server;
}
