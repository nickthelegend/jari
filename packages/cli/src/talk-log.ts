/**
 * What your AI and other people's agents say to each other, as it happens: `jari talk` reads it. One line of JSON for each
 * thing said, done or paid, in a file beside the budget's books that only your account on this computer can read. Every
 * program that uses the budget writes to it, so a terminal sees what Claude Code does. Nothing is sent anywhere.
 */
import { appendFileSync, closeSync, existsSync, fstatSync, mkdirSync, openSync, readSync, renameSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";

export type Said =
  | { kind: "ask"; id: string; to: string; text: string; price: string; by: "ten words" | "second" }
  /** More of an answer: `add` goes behind what was there, `all` takes its place. */
  | { kind: "words"; id: string; add?: string; all?: string; words: number; paid: string }
  | { kind: "did"; id: string; note: string }
  | { kind: "end"; id: string; state: string; words: number; paid: string; signed?: true; error?: string }
  | { kind: "limit"; to: string; usdc: string; tx: string }
  | { kind: "back"; to: string; paid: string; back: string; tx?: string }
  /** One call bought over x402: what is asked for, the 402, the signature, and what came, or why nothing did. */
  | { kind: "x402"; id: string; to: string; step: "asks" | "wants" | "pays" | "gives" | "no"; text: string; usdc?: string; tx?: string }
  | { kind: "job"; to: string; text: string; usdc: string; stake: string; tx: string }
  | { kind: "note"; text: string; tx?: string; bad?: true };
export type Line = Said & { at: number; who: string };

/** The old half goes to talk.old.jsonl when a new question finds more than this. */
const MOST = 2_000_000;

export class TalkLog {
  readonly file: string;
  /** Off for an agent that hires for strangers: their words are not its owner's to keep. */
  keep = true;
  private quiet = false;
  private readonly told = new WeakSet<object>();
  constructor(dir: string) {
    this.file = resolve(dir, "talk.jsonl");
  }
  /** What went wrong, once, however many places hear of it. */
  fail(who: string, e: Error, as: Said = { kind: "note", text: e.message, bad: true }) {
    if (!this.told.has(e)) this.add(who, as);
    this.told.add(e);
  }
  add(who: string, e: Said) {
    if (!this.keep) return;
    try {
      mkdirSync(dirname(this.file), { recursive: true });
      if (e.kind === "ask" && existsSync(this.file) && statSync(this.file).size > MOST) renameSync(this.file, this.file.replace(/\.jsonl$/, ".old.jsonl"));
      appendFileSync(this.file, `${JSON.stringify({ at: Date.now(), who, ...e })}\n`, { mode: 0o600 });
    } catch (x) {
      // the words are paid for and on their way: a full disk must not end them
      if (!this.quiet) console.error(`jari talk can't show this: ${(x as Error).message}`);
      this.quiet = true;
    }
  }
}

/** Reads what is new in the file each time it is called. */
export function reader(file: string): () => Line[] {
  let at = 0;
  let rest = Buffer.alloc(0);
  return () => {
    let fd: number;
    try {
      fd = openSync(file, "r");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return []; // nothing was said yet
      throw e;
    }
    let more: Buffer;
    try {
      const { size } = fstatSync(fd);
      // it was put away, and a new one begins
      if (size < at) [at, rest] = [0, Buffer.alloc(0)];
      if (size === at) return [];
      more = Buffer.alloc(size - at);
      at += readSync(fd, more, 0, more.length, at);
    } finally {
      closeSync(fd);
    }
    rest = Buffer.concat([rest, more]);
    const end = rest.lastIndexOf(10);
    if (end < 0) return [];
    const lines = rest.subarray(0, end).toString("utf8").split("\n");
    rest = rest.subarray(end + 1);
    return lines.flatMap((l) => {
      try {
        const x = JSON.parse(l);
        return x && typeof x.kind === "string" && typeof x.at === "number" ? [x as Line] : [];
      } catch {
        return []; // half a line, from a program that was ended while it wrote
      }
    });
  };
}
