/**
 * The Proofreader's model file. It is 1.28 GB, so nothing fetches it until the owner says so, and nothing uses it until
 * its sha256 matches.
 */
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, statfsSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { localDir } from "./files.js";

export const WEIGHTS = {
  id: "Qwen3.5-2B-Q4_K_M",
  name: "Qwen3.5-2B",
  license: "Apache-2.0",
  bytes: 1_280_835_840,
  sha256: "aaf42c8b7c3cab2bf3d69c355048d4a0ee9973d48f16c731c0520ee914699223",
  url: "https://huggingface.co/unsloth/Qwen3.5-2B-GGUF/resolve/f6d5376be1edb4d416d56da11e5397a961aca8ae/Qwen3.5-2B-Q4_K_M.gguf",
} as const;
export const SIZE_LINE = "1.28 GB, once";

export type WeightsState = "missing" | "getting" | "checking" | "ready";

export interface Source {
  bytes: number;
  sha256: string;
  url: string;
  /** How long nothing may arrive, and how long to wait before the next try. */
  quietMs?: number;
  retryMs?: number;
}
class Dropped extends Error {}

export class Weights {
  state: WeightsState = "missing";
  got = 0;
  error: string | null = null;
  private job: Promise<void> | null = null;
  readonly file: string;
  constructor(
    readonly source: Source = WEIGHTS,
    file = process.env.JARI_MODEL_FILE ?? resolve(localDir(), "models", `${WEIGHTS.id}.gguf`),
  ) {
    this.file = file;
    if (this.sizeOf(file) === source.bytes) {
      if (existsSync(this.mark) && readFileSync(this.mark, "utf8") === source.sha256) {
        this.state = "ready";
        this.got = source.bytes;
      } else this.job = this.check(file).catch((e) => this.fail(e));
    }
  }
  private get mark() {
    return `${this.file}.sha256`;
  }
  private sizeOf(f: string) {
    return existsSync(f) ? statSync(f).size : -1;
  }
  private fail(e: unknown) {
    this.state = "missing";
    this.error = (e as Error).message;
  }
  /** Reads the whole file once and compares it with the published hash. */
  private async check(f: string) {
    this.state = "checking";
    this.got = this.source.bytes;
    const h = createHash("sha256");
    for await (const b of createReadStream(f, { highWaterMark: 1 << 20 })) h.update(b as Buffer);
    const got = h.digest("hex");
    if (got !== this.source.sha256) {
      rmSync(f, { force: true });
      this.got = 0;
      throw new Error("The file that arrived is not the published one, so it was deleted. Try again.");
    }
    if (f !== this.file) renameSync(f, this.file);
    writeFileSync(this.mark, got);
    this.state = "ready";
    this.error = null;
  }
  settled = () => this.job ?? Promise.resolve();

  /** Starts the download, or joins the one that is running. A broken one carries on where it stopped. */
  get(): Promise<void> {
    if (this.state !== "missing") return this.settled();
    this.error = null;
    this.state = "getting";
    this.job = this.tries().catch((e) => this.fail(e));
    return this.job;
  }
  /** A line that drops or goes quiet is picked up again by itself, as long as something still arrives. */
  private async tries() {
    for (let quiet = 0; ; ) {
      const had = this.got;
      try {
        return await this.download();
      } catch (e) {
        if (!(e instanceof Dropped)) throw e;
        quiet = this.got > had ? 0 : quiet + 1;
        if (quiet >= 5) throw e;
        this.state = "getting";
        await new Promise((r) => setTimeout(r, this.source.retryMs ?? 3000));
      }
    }
  }
  private async download() {
    mkdirSync(dirname(this.file), { recursive: true });
    const part = `${this.file}.part`;
    let from = Math.max(0, this.sizeOf(part));
    if (from > this.source.bytes) {
      rmSync(part);
      from = 0;
    }
    const disk = statfsSync(dirname(this.file));
    const free = disk.bavail * disk.bsize;
    const need = this.source.bytes - from + 200_000_000;
    if (this.source.bytes > 100_000_000 && free < need) throw new Error(`Not enough disk space: ${(need / 1e9).toFixed(1)} GB needed, ${(free / 1e9).toFixed(1)} GB free.`);
    this.got = from;
    if (from < this.source.bytes) {
      const cut = new AbortController();
      // a connection that stays open but sends nothing would wait for ever
      const waitMs = this.source.quietMs ?? 30_000;
      let quiet = setTimeout(() => cut.abort(), waitMs);
      try {
        const res = await fetch(this.source.url, { headers: from ? { range: `bytes=${from}-` } : {}, signal: cut.signal });
        if (res.status >= 500 || res.status === 429) throw new Dropped(`The model's host answered HTTP ${res.status}. Try again in a minute.`);
        if (!res.ok || !res.body) throw new Error(`The model's host answered HTTP ${res.status}. Try again in a minute.`);
        if (from && res.status !== 206) this.got = from = 0;
        const count = async function* (this: Weights, src: AsyncIterable<Uint8Array>) {
          for await (const b of src) {
            clearTimeout(quiet);
            quiet = setTimeout(() => cut.abort(), waitMs);
            this.got += b.byteLength;
            yield b;
          }
        }.bind(this);
        await pipeline(Readable.fromWeb(res.body as any), count, createWriteStream(part, { flags: from ? "a" : "w" }), { signal: cut.signal });
      } catch (e) {
        if (e instanceof Dropped || (e as Error).message.startsWith("The model's host") || (e as NodeJS.ErrnoException).code === "ENOSPC") throw e;
        throw new Dropped(cut.signal.aborted ? "The download went quiet. Try again: it carries on where it stopped." : "The connection to the model's host broke. Try again: it carries on where it stopped.");
      } finally {
        clearTimeout(quiet);
      }
    }
    if (this.sizeOf(part) !== this.source.bytes) throw new Dropped("The download stopped early. Try again: it carries on where it stopped.");
    await this.check(part);
  }
}
