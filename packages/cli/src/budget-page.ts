/** An explicit, temporary owner session on loopback. Serve the built page and
 * five narrowly scoped actions. No key, wallet directory or generic signing
 * operation crosses the HTTP boundary. */
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join } from "node:path";
import { REPO } from "@jari/node/files";
import type { Buyer } from "./buyer.js";
import { TOOLS } from "./tools.js";

const mime: Record<string, string> = {
  ".js": "text/javascript",
  ".css": "text/css",
  ".woff": "font/woff",
  ".jpg": "image/jpeg",
  ".webmanifest": "application/manifest+json",
  ".woff2": "font/woff2",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".json": "application/json",
  ".html": "text/html",
};
const actions = new Set(["set_rules", "approve_request", "reject_request", "pause", "close"]);

export async function budgetPage(b: Buyer) {
  const dist = join(REPO, "packages/web/dist");
  if (!existsSync(join(dist, "index.html"))) throw new Error("Build the page with pnpm build:web first.");
  const { budget } = await b.myRules();
  const session = randomBytes(32).toString("hex");
  let host = "";
  const server = createServer(async (req, res) => {
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Cache-Control", "no-store");
    if (!host || req.headers.host !== host) return void res.writeHead(403).end();
    const path = req.url?.split("?")[0] ?? "";
    if (req.method === "GET") {
      const asset = ["/favicon.svg", "/apple-touch-icon.png", "/manifest.webmanifest"].includes(path) || /^\/(assets|art|records)\/[A-Za-z0-9_.-]+$/.test(path);
      const file = join(dist, asset ? path : "index.html");
      if (!existsSync(file) || !mime[extname(file)]) return void res.writeHead(404).end();
      return void res.writeHead(200, { "content-type": mime[extname(file)] }).end(readFileSync(file));
    }
    if (
      path !== "/owner" ||
      req.method !== "POST" ||
      req.headers.origin !== `http://${host}` ||
      req.headers.authorization !== `Bearer ${session}` ||
      req.headers["content-type"] !== "application/json"
    )
      return void res.writeHead(403).end();
    res.setHeader("content-type", "application/json");
    try {
      let body = "";
      for await (const chunk of req.setEncoding("utf8")) {
        body += chunk;
        if (body.length > 16384) throw new Error("This request is too large.");
      }
      const { action, args, confirm } = JSON.parse(body);
      if (confirm !== budget || (await b.myRules()).budget !== budget || !actions.has(action)) throw new Error("Check the budget and action.");
      const tool = TOOLS.find((t) => t.name === action)!;
      res.end(JSON.stringify(await tool.run(b, args)));
    } catch (e) {
      res.writeHead(400).end(JSON.stringify({ error: (e as Error).message }));
    }
  });
  await new Promise<void>((ok, no) => server.once("error", no).listen(0, "127.0.0.1", ok));
  const at = server.address();
  if (!at || typeof at === "string") throw new Error("The budget page could not start.");
  host = `127.0.0.1:${at.port}`;
  return { server, url: `http://${host}/budget?budget=${budget}#owner=${session}` };
}
