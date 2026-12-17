/**
 * Content-addressed store: every spec, schema, test file, delivered result
 * and verifier report is kept as packages/agent/data/content/<sha256>
 * (gitignored). Recorded runs copy what they used into runs/content/<sha256>
 * (committed) so anyone can re-run the checks.
 */
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { PKG_ROOT, REPO_ROOT } from "./config.js";

export const sha256 = (b: string | Uint8Array) => createHash("sha256").update(b).digest("hex");

export class ContentStore {
  constructor(
    readonly dir: string = process.env.PUMASI_CONTENT_DIR ?? resolve(PKG_ROOT, "data/content"),
    readonly runsDir: string = resolve(REPO_ROOT, "runs/content"),
  ) {
    mkdirSync(dir, { recursive: true });
  }

  put(data: string | Uint8Array): string {
    const buf = typeof data === "string" ? Buffer.from(data, "utf8") : Buffer.from(data);
    const h = sha256(buf);
    const f = resolve(this.dir, h);
    if (!existsSync(f)) writeFileSync(f, buf);
    return h;
  }

  /** Canonical JSON (2-space, trailing newline) so the same object always hashes the same. */
  putJson(o: unknown): string {
    return this.put(canonicalJson(o));
  }

  has(h: string): boolean {
    return existsSync(this.path(h)) || existsSync(resolve(this.runsDir, h));
  }

  path(h: string): string {
    if (!/^[0-9a-f]{64}$/.test(h)) throw new Error(`not a sha256: ${h}`);
    return resolve(this.dir, h);
  }

  get(h: string): Buffer {
    for (const f of [this.path(h), resolve(this.runsDir, h)]) {
      if (existsSync(f)) {
        const b = readFileSync(f);
        if (sha256(b) !== h) throw new Error(`content ${h} on disk does not hash to its name`);
        return b;
      }
    }
    throw new Error(`no content ${h}`);
  }

  getText(h: string): string {
    return this.get(h).toString("utf8");
  }

  getJson<T = any>(h: string): T {
    return JSON.parse(this.getText(h)) as T;
  }

  /** Copy one item into runs/content (committed) for a recorded run. */
  publish(h: string): string {
    mkdirSync(this.runsDir, { recursive: true });
    const dst = resolve(this.runsDir, h);
    if (!existsSync(dst)) copyFileSync(this.path(h), dst);
    return `runs/content/${h}`;
  }
}

export function canonicalJson(o: unknown): string {
  return JSON.stringify(o, (_k, v) => (typeof v === "bigint" ? v.toString() : v), 2) + "\n";
}
