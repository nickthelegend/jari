/**
 * The Runner's door: a socket file, not a port, so its container needs no network at all. A program goes in; output, exit
 * code and seconds come out, one JSON object on each line.
 */
import { createServer, type Server } from "node:http";
import { NotRun, RUNS, checkProgram, type Exit, type RunLimits } from "@jari/sdk/runs";
import { ready, run } from "./box.js";

export const AT_ONCE = 2;
/** The files as JSON. A character can take six bytes there. */
const MAX_BODY = RUNS.chars * 6 + 100_000;

export type Line = { out: string } | { exit: Exit };
export interface Health {
  ok: boolean;
  why?: string;
  with?: string[];
  running: number;
}

export function serve(max: RunLimits = RUNS, atOnce = AT_ONCE): Server {
  let running = 0;
  let state: Awaited<ReturnType<typeof ready>> | null = null;
  const look = async () => (state?.ok ? state : (state = await ready()));
  return createServer({ requestTimeout: 20_000 }, async (req, res) => {
    const say = (status: number, x: unknown) => void res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(x));
    try {
      const s = await look();
      if (req.method === "GET" && req.url === "/health") return say(200, { ...s, running } satisfies Health);
      if (req.method !== "POST" || req.url !== "/run") return say(404, { error: "Nothing here." });
      if (!s.ok) return say(503, { error: s.why });
      const parts: Buffer[] = [];
      let size = 0;
      for await (const b of req) {
        size += (b as Buffer).length;
        if (size > MAX_BODY) return say(413, { error: "That is too long." });
        parts.push(b as Buffer);
      }
      const p = checkProgram(JSON.parse(Buffer.concat(parts).toString("utf8")), max);
      if (running >= atOnce) return say(503, { error: "Too many programs are running." });
      running++;
      const gone = new AbortController();
      res.on("close", () => gone.abort());
      try {
        res.writeHead(200, { "content-type": "application/x-ndjson" });
        res.flushHeaders(); // it has begun, also when it has nothing to say yet
        const line = (l: Line) => void (gone.signal.aborted || res.write(`${JSON.stringify(l)}\n`));
        line({ exit: await run(p, (out) => line({ out }), gone.signal, max) });
      } finally {
        running--;
      }
      res.end();
    } catch (e) {
      const known = e instanceof NotRun || e instanceof SyntaxError;
      if (!known) console.error(`${new Date().toISOString()}  ${(e as Error).message}`);
      if (res.headersSent) res.destroy();
      else say(known ? 400 : 500, { error: known ? (e as Error).message : "The Runner failed. Nothing ran." });
    }
  });
}
