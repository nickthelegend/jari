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

export function htmlToText(html: string): { title: string; text: string; links: { text: string; url: string }[] } {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? decodeEntities(titleMatch[1].replace(/\s+/g, " ").trim()) : "";
  const links: { text: string; url: string }[] = [];
  const cleaned = html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|svg|template|iframe)\b[\s\S]*?<\/\1>/gi, " ")
    // menus and sidebars are not the page's content
    .replace(/<(nav|aside)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<head[\s\S]*?<\/head>/i, " ");
  for (const m of cleaned.matchAll(/<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    const text = decodeEntities(m[2].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim());
    links.push({ text, url: decodeEntities(m[1]) });
  }
  const text = decodeEntities(
    cleaned
      .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr|\/section|\/article|\/header|\/footer)[^>]*>/gi, "\n")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/[ \t\f\v\r]+/g, " ")
    .replace(/\n\s*/g, "\n")
    .replace(/\n{2,}/g, "\n")
    .trim();
  return { title, text, links };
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
