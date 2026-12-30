/**
 * `fetch` over a connection of its own, for the answer that streams while it is paid. Node 26 speaks HTTP/2 and keeps a
 * second POST to the same server waiting until the first one is over. The first is the answer, the second is the payment for
 * its words: so the agent would stop, unpaid. Node 22 and 24 open a second connection by themselves, and browsers mix them.
 */
import { request as http } from "node:http";
import { request as https } from "node:https";
import { Readable } from "node:stream";

export const ownLine: typeof fetch = (input, init = {}) =>
  new Promise((ok, no) => {
    const url = new URL(String(input));
    const req = (url.protocol === "https:" ? https : http)(url, { method: init.method ?? "GET", headers: init.headers as Record<string, string>, signal: init.signal ?? undefined, agent: false }, (res) => {
      const headers = new Headers(Object.entries(res.headers).flatMap(([k, v]) => (v === undefined ? [] : [[k, String(v)] as [string, string]])));
      ok(new Response(Readable.toWeb(res) as ReadableStream<Uint8Array>, { status: res.statusCode, headers }));
    });
    req.once("error", no);
    req.end(init.body as string | undefined);
  });
