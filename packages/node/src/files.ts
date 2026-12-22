/** The owner's private folder: `.jari/` in the repo, or JARI_LOCAL_DIR. Nothing in it is ever served or logged. */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
export const localDir = () => process.env.JARI_LOCAL_DIR ?? resolve(REPO, ".jari");
export const sha256 = (b: string | Uint8Array) => createHash("sha256").update(b).digest("hex");

/** ANTHROPIC_ENV_FILE may point at a file outside the repo that holds the key. Only that one line is read from it. */
export function readPointedKey() {
  const f = process.env.ANTHROPIC_ENV_FILE?.replace(/^~/, process.env.HOME ?? "~");
  if (process.env.ANTHROPIC_API_KEY || !f || !existsSync(f)) return;
  const m = /^\s*(?:export\s+)?ANTHROPIC_API_KEY\s*=\s*["']?([^"'\s]+)/m.exec(readFileSync(f, "utf8"));
  if (m) process.env.ANTHROPIC_API_KEY = m[1];
}

export function readJson<T>(file: string): T | null {
  if (!existsSync(file)) return null;
  return JSON.parse(readFileSync(file, "utf8")) as T;
}
/** Written beside the old file and swapped in, so a crash never leaves half a file. */
export function writeJson(file: string, data: unknown) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(`${file}.new`, JSON.stringify(data, null, 1), { mode: 0o600 });
  renameSync(`${file}.new`, file);
}
