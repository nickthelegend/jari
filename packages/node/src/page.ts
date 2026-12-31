// Reads a public web page for an agent (public-net.ts says what counts as public) and turns HTML into plain text + links.
import { createHash } from "node:crypto";
import { publicGet } from "./public-net.js";

const sha256Hex = (s: string) => createHash("sha256").update(s).digest("hex");

export interface Page {
  url: string;
  finalUrl: string;
  title: string;
  text: string;
  links: { text: string; url: string }[];
  bytes: number;
  hash: string;
  fetchedMs: number;
}

const MAX_BYTES = 2_000_000;
const cache = new Map<string, { page: Page; at: number }>();
const CACHE_MS = 10 * 60 * 1000;

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", mdash: "—", ndash: "–", hellip: "…", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", copy: "©", reg: "®", trade: "™" };

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const code = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

// A page comes from a stranger. Every step below walks through it once, so 2 MB of unfinished tags take no longer than 2 MB of text.

/** Lower case for A to Z only: other letters can change their length, and every place in the text has to stay where it is. */
const ascii = (s: string) => s.replace(/[A-Z]+/g, (m) => m.toLowerCase());

/** Without the parts from `<name` to `</name>`. A part that never ends stays. */
function without(html: string, names: string[]): string {
  const low = ascii(html);
  const open = new RegExp(`<(${names.join("|")})\\b`, "g");
  const endless = new Set<string>();
  let out = "";
  let at = 0;
  for (let m = open.exec(low); m; m = open.exec(low)) {
    if (endless.has(m[1])) continue;
    const end = low.indexOf(`</${m[1]}>`, open.lastIndex);
    if (end < 0) {
      endless.add(m[1]);
      continue;
    }
    out += `${html.slice(at, m.index)} `;
    at = open.lastIndex = end + m[1].length + 3;
  }
  return out + html.slice(at);
}
function withoutComments(html: string): string {
  let out = "";
  let at = 0;
  for (let from = html.indexOf("<!--"); from >= 0; from = html.indexOf("<!--", at)) {
    const end = html.indexOf("-->", from + 4);
    if (end < 0) break;
    out += `${html.slice(at, from)} `;
    at = end + 3;
  }
  return out + html.slice(at);
}
/** What stands between the first `open…` and the next `close`, and where both begin and end. */
function first(html: string, open: string, close: string) {
  const low = ascii(html);
  const from = low.indexOf(open);
  const end = from < 0 ? -1 : low.indexOf(close, from + open.length);
  return end < 0 ? null : { from, end, after: end + close.length };
}
/** Replaces tags. Behind the last ">" no tag can end, so nobody looks for one there. */
function tags(html: string, tag: RegExp, by: string): string {
  const last = html.lastIndexOf(">") + 1;
  return html.slice(0, last).replace(tag, by) + html.slice(last);
}
const plain = (html: string) => decodeEntities(tags(html, /<[^>]+>/g, " ").replace(/\s+/g, " ").trim());

/** No real link's tag is longer. */
const LONGEST_TAG = 8_000;
function linksOf(html: string): { text: string; url: string }[] {
  const links: { text: string; url: string }[] = [];
  const low = ascii(html);
  const open = /<a\b/g;
  for (let m = open.exec(low); m; m = open.exec(low)) {
    const end = low.indexOf(">", m.index);
    if (end < 0) break;
    open.lastIndex = end + 1;
    if (end - m.index > LONGEST_TAG) continue;
    const url = /[\s"']href\s{0,20}=\s{0,20}["']([^"']+)["']/i.exec(html.slice(m.index, end))?.[1];
    if (!url) continue;
    const close = low.indexOf("</a>", end);
    if (close < 0) break;
    links.push({ text: plain(html.slice(end + 1, close)), url: decodeEntities(url) });
    open.lastIndex = close + 4;
  }
  return links;
}

export function htmlToText(html: string): { title: string; text: string; links: { text: string; url: string }[] } {
  const t = first(html, "<title", "</title>");
  const named = t ? html.slice(t.from, t.end) : "";
  const title = named.includes(">") ? decodeEntities(named.slice(named.indexOf(">") + 1).replace(/\s+/g, " ").trim()) : "";
  // menus and sidebars are not the page's content
  let cleaned = without(without(withoutComments(html), ["script", "style", "noscript", "svg", "template", "iframe"]), ["nav", "aside"]);
  const head = first(cleaned, "<head", "</head>");
  if (head) cleaned = `${cleaned.slice(0, head.from)} ${cleaned.slice(head.after)}`;
  const lines = tags(cleaned, /<(br|\/p|\/div|\/li|\/h[1-6]|\/tr|\/section|\/article|\/header|\/footer)[^>]*>/gi, "\n");
  const text = decodeEntities(tags(lines, /<[^>]+>/g, " "))
    .replace(/[ \t\f\v\r]+/g, " ")
    .replace(/\n\s*/g, "\n")
    .replace(/\n{2,}/g, "\n")
    .trim();
  return { title, text, links: linksOf(cleaned) };
}

export async function fetchPage(rawUrl: string): Promise<Page> {
  let u: URL;
  try {
    u = new URL(rawUrl);
  } catch {
    throw new Error(`not a valid URL: ${rawUrl}`);
  }
  const key = u.toString();
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.page;
  const t0 = performance.now();
  const res = await publicGet(u, { accept: "text/html,text/plain;q=0.9,*/*;q=0.5", maxBytes: MAX_BYTES });
  if (res.status < 200 || res.status >= 300) throw new Error(`the page answered HTTP ${res.status}`);
  const { type, url: current } = res;
  if (!/text\/html|text\/plain|application\/xhtml/.test(type)) throw new Error(`not a web page (content-type ${type || "unknown"})`);
  const body = res.body.toString("utf8");
  const parsed = /text\/plain/.test(type) ? { title: "", text: body.trim(), links: [] } : htmlToText(body);
  const links = parsed.links
    .map((l) => {
      try {
        return { text: l.text, url: new URL(l.url, current).toString() };
      } catch {
        return null;
      }
    })
    .filter((l): l is { text: string; url: string } => !!l && /^https?:/.test(l.url));
  const page: Page = {
    url: key,
    finalUrl: current.toString(),
    title: parsed.title,
    text: parsed.text,
    links,
    bytes: res.body.length,
    hash: sha256Hex(parsed.text),
    fetchedMs: Math.round(performance.now() - t0),
  };
  cache.set(key, { page, at: Date.now() });
  if (cache.size > 200) cache.delete(cache.keys().next().value!);
  return page;
}

/** Fresh fetch (for subscriptions: no cache). */
export async function fetchPageFresh(rawUrl: string): Promise<Page> {
  cache.delete(new URL(rawUrl).toString());
  return fetchPage(rawUrl);
}

/** Normalization used by both the providers' prompts and the verifier's quote check. */
export function normalizeForMatch(s: string): string {
  return s
    .normalize("NFKC")
    .replace(/[‘’‚‛′]/g, "'")
    .replace(/[“”„‟″]/g, '"')
    .replace(/[‐-―−]/g, "-")
    .replace(/…/g, "...")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}
