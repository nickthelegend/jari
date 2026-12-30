/** Serves the built web app next to the API, so one process (or container) is the whole product. */
import { createReadStream, existsSync, statSync } from "node:fs";
import type { ServerResponse } from "node:http";
import { extname, join, normalize, sep } from "node:path";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".woff2": "font/woff2",
  ".mp4": "video/mp4",
};

/** The file to serve for `pathname`, index.html for app routes, or null when nothing fits. */
export function staticFile(dir: string, pathname: string): string | null {
  let rel: string;
  try {
    rel = normalize(decodeURIComponent(pathname));
  } catch {
    return null;
  }
  const file = join(dir, rel);
  if (file !== dir && !file.startsWith(dir.endsWith(sep) ? dir : dir + sep)) return null;
  if (existsSync(file) && statSync(file).isFile()) return file;
  // a missing asset is a 404; anything else is a route of the single-page app
  return extname(rel) ? null : join(dir, "index.html");
}

export function sendFile(res: ServerResponse, file: string) {
  res.writeHead(200, {
    "content-type": TYPES[extname(file)] ?? "application/octet-stream",
    "cache-control": /[/\\]assets[/\\]/.test(file) ? "public, max-age=31536000, immutable" : "no-cache",
  });
  createReadStream(file).pipe(res);
}
