/**
 * Fetching a link a stranger typed, from a computer that has private neighbours. The address is checked when the
 * connection is made, on the very address that is dialled, so a name that answers differently the second time (DNS
 * rebinding) gets nowhere, and every redirect goes through the same check.
 */
import { lookup as lookupAll, type LookupAddress } from "node:dns";
import { request as httpRequest, type IncomingMessage } from "node:http";
import { request as httpsRequest } from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";
import type { Readable } from "node:stream";

const v4 = new BlockList();
// IANA's special-purpose IPv4 blocks: this computer, private, shared, link-local (cloud metadata), test, relay, multicast, reserved
for (const [net, bits] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4]] as const) v4.addSubnet(net, bits, "ipv4");
const global6 = new BlockList();
global6.addSubnet("2000::", 3, "ipv6");
/** Inside 2000::/3, and still not the internet, or another address in disguise (Teredo, 6to4). */
const never6 = new BlockList();
for (const [net, bits] of [["2001::", 23], ["2001:db8::", 32], ["2002::", 16], ["3fff::", 20]] as const) never6.addSubnet(net, bits, "ipv6");

export function isPublic(ip: string): boolean {
  const kind = isIP(ip);
  if (kind === 4) return !v4.check(ip, "ipv4");
  return kind === 6 && global6.check(ip, "ipv6") && !never6.check(ip, "ipv6");
}

const REFUSED = "that link leads to a private address, so it wasn't opened";
/** Resolves a name the way a connection does, and gives back nothing if any of its addresses is private. */
const publicLookup: LookupFunction = (host, options, done) =>
  lookupAll(host, { ...(typeof options === "object" ? options : {}), all: true }, (e, found) => {
    const all = (found ?? []) as LookupAddress[];
    if (e) return done(e, "", 0);
    if (!all.length || !all.every((a) => isPublic(a.address))) return done(new Error(REFUSED) as NodeJS.ErrnoException, "", 0);
    if (typeof options === "object" && options.all) return (done as unknown as (e: null, a: LookupAddress[]) => void)(null, all);
    done(null, all[0].address, all[0].family);
  });

export function checkLink(u: URL) {
  if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error("only http and https links can be opened");
  if (u.port && u.port !== "80" && u.port !== "443") throw new Error("only links on the usual web ports can be opened");
  if (u.username || u.password) throw new Error("a link with a password in it isn't opened");
  const host = u.hostname.replace(/^\[|\]$/g, "");
  // a connection to a bare address never asks publicLookup
  if (isIP(host) ? !isPublic(host) : !host.includes(".") || /\.(localhost|local|internal|lan|home|arpa)\.?$/i.test(host)) throw new Error(REFUSED);
}

export interface Got {
  url: URL;
  status: number;
  type: string;
  body: Buffer;
}
const MAX_HOPS = 5;
/** Reads a public link, at most `maxBytes` of it, in 15 seconds altogether. */
export async function publicGet(start: URL, o: { accept: string; maxBytes: number; signal?: AbortSignal }): Promise<Got> {
  const signal = AbortSignal.any([AbortSignal.timeout(15_000), ...(o.signal ? [o.signal] : [])]);
  let url = start;
  for (let hop = 0; hop <= MAX_HOPS; hop++) {
    checkLink(url);
    const res = await new Promise<IncomingMessage>((ok, no) => {
      const req = (url.protocol === "https:" ? httpsRequest : httpRequest)(url, { lookup: publicLookup, agent: false, signal, headers: { "user-agent": "Jari/0.1", accept: o.accept, "accept-encoding": "gzip, deflate, br" } }, ok);
      req.once("error", (e) => no(signal.aborted ? new Error("the page took too long to answer") : e));
      req.end();
    });
    const status = res.statusCode ?? 0;
    if (status >= 300 && status < 400 && res.headers.location) {
      res.destroy();
      url = new URL(res.headers.location, url);
      continue;
    }
    const how = String(res.headers["content-encoding"] ?? "").toLowerCase();
    const plain: Readable = how === "gzip" ? res.pipe(createGunzip()) : how === "br" ? res.pipe(createBrotliDecompress()) : how === "deflate" ? res.pipe(createInflate()) : res;
    res.once("error", (e) => plain.destroy(e));
    const parts: Buffer[] = [];
    let size = 0;
    try {
      for await (const b of plain) {
        size += (b as Buffer).length;
        parts.push(b as Buffer);
        if (size > o.maxBytes) break; // counted after unpacking, so a small file can't grow into a huge one
      }
    } finally {
      res.destroy();
    }
    return { url, status, type: String(res.headers["content-type"] ?? ""), body: Buffer.concat(parts).subarray(0, o.maxBytes) };
  }
  throw new Error("the link redirects too many times");
}
