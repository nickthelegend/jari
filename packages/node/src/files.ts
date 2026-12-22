/** The owner's private folder: `.jari/` in the repo, or JARI_LOCAL_DIR. Nothing in it is ever served or logged. */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmdirSync, statSync, writeFileSync } from "node:fs";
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
/** Only the owner's account on this computer can read it. */
export function writeSecret(file: string, data: string | Uint8Array) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, data, { mode: 0o600 });
}
/** Written beside the old file and swapped in, so a crash never leaves half a file. */
export function writeJson(file: string, data: unknown) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(`${file}.new`, JSON.stringify(data, null, 1), { mode: 0o600 });
  renameSync(`${file}.new`, file);
}

const LOCK_MS = 5000;
/**
 * One program at a time: making a folder either works or fails, for every program on the computer at once. It is held for
 * a few milliseconds; one that is older than five seconds was left by a program that died.
 */
export function lock(dir: string): () => void {
  mkdirSync(dirname(dir), { recursive: true });
  for (const t0 = Date.now(); ; ) {
    try {
      mkdirSync(dir);
      return () => rmdirSync(dir);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    }
    try {
      if (Date.now() - statSync(dir).mtimeMs > LOCK_MS) rmdirSync(dir);
    } catch {
      /* let go in the meantime */
    }
    if (Date.now() - t0 > 3 * LOCK_MS) throw new Error(`${dir} is held by another program`);
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 3);
  }
}
