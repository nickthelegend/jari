/**
 * One wallet runs in one place.
 *
 * Two copies of a server with the same wallet would answer the same limits from two sets of books and collide on the
 * account's sequence number. So the wallet's own Stellar account says which folder runs it: a data entry, "jari-home",
 * holds that folder's id and the id of its latest start. Every start writes it. Every running copy reads it each half
 * minute, and stops when the entry names another. A wallet that was moved (`jari move`, `jari take`) has a new folder id,
 * so its old folder can't start again.
 */
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, readdirSync, rmSync, statSync, utimesSync } from "node:fs";
import { basename, join, resolve, sep } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { Keypair } from "@stellar/stellar-sdk";
import { readNote, writeNote, type Chain, type Submitted } from "@jari/sdk";
import { localDir, readJson, sha256, writeJson, writeSecret } from "./files.js";

const NAME = "jari-home";
const NONE = "0".repeat(32);
const BEAT_MS = 10_000;
/** A running copy looks every 30 seconds; after this it has seen that it isn't the one any more. */
export const HANDOVER_MS = 75_000;

interface Saved {
  /** This folder. */
  id: string;
  /** The folder the wallet came from, until this one has started once. */
  from?: string;
  /** The last start here, and which file held the key then: in a copy of the folder that is another file. */
  start?: string;
  key?: string;
  /** Set when this folder may not start any more, and why. */
  gone?: { why: "moved" | "copied"; at: string };
}
/** This folder isn't the wallet's place: starting again won't help. */
export class GoneError extends Error {}
const hex = () => randomBytes(16).toString("hex");
const keyFile = (dir: string) => {
  const s = statSync(resolve(dir, "node/owner.secret"), { throwIfNoEntry: false });
  return s ? `${s.ino} ${Math.round(s.birthtimeMs)}` : undefined;
};
const file = (dir: string) => resolve(dir, "node/home.json");
const day = (iso: string) => `${iso.slice(0, 10)}, ${iso.slice(11, 16)} UTC`;
const goneText = (g: NonNullable<Saved["gone"]>) =>
  g.why === "moved"
    ? `This wallet was moved to another computer on ${day(g.at)}, and its agents run there now. If the move never arrived: jari move --undo`
    : `Another copy of this folder started with the same wallet on ${day(g.at)}. Only one can run. To make it this one: jari move --undo`;

async function onChain(chain: Chain, address: string) {
  const v = (await readNote(chain, address, NAME))?.toString("hex");
  return v?.length === 64 ? { id: v.slice(0, 32), start: v.slice(32) } : null;
}
/** May a program that uses this folder's wallet go on? For the ones that run beside the server. */
export async function isHome(chain: Chain, address: string, dir = localDir()): Promise<boolean> {
  const s = readJson<Saved>(file(dir));
  if (s?.gone) return false;
  const c = await onChain(chain, address);
  return !c || c.id === s?.id || c.id === s?.from;
}

/** One running program for each folder: it touches a file every ten seconds and removes it at the end. */
export async function occupy(dir = localDir(), beat = BEAT_MS): Promise<() => void> {
  const f = resolve(dir, "node/running");
  const touched = () => (existsSync(f) ? statSync(f).mtimeMs : 0);
  // left behind by a crash, it goes quiet; a program that runs touches it again
  for (const seen = touched(); Date.now() - touched() < 2 * beat; await new Promise((r) => setTimeout(r, beat / 20))) if (touched() !== seen) throw new GoneError(`Jari already runs from ${dir}.`);
  writeSecret(f, "");
  const t = setInterval(() => existsSync(f) && utimesSync(f, new Date(), new Date()), beat);
  t.unref();
  return () => {
    clearInterval(t);
    rmSync(f, { force: true });
  };
}

export class Home {
  private saved: Saved;
  private readonly file: string;
  constructor(
    private readonly chain: Chain,
    private readonly address: string,
    private readonly send: (job: (k: Keypair) => Promise<Submitted<unknown>>) => Promise<Submitted<unknown>>,
    private readonly dir = localDir(),
    private readonly handover = HANDOVER_MS,
  ) {
    this.file = file(dir);
    this.saved = readJson<Saved>(this.file) ?? { id: hex() };
  }
  private save(p: Partial<Saved>) {
    this.saved = { ...this.saved, ...p };
    writeJson(this.file, this.saved);
  }
  private write = (start: string) => this.send((k) => writeNote(this.chain, k, NAME, Buffer.from(this.saved.id + start, "hex")));

  /** Throws a GoneError when the wallet lives somewhere else. Nothing is written. */
  async look() {
    if (this.saved.gone) throw new GoneError(goneText(this.saved.gone));
    const c = await onChain(this.chain, this.address);
    if (c && c.id !== this.saved.id && c.id !== this.saved.from) {
      this.save({ gone: { why: "moved", at: new Date().toISOString() } });
      throw new GoneError(goneText(this.saved.gone!));
    }
    return c;
  }
  /** Makes this the place where the wallet runs. When another copy may still be running, it waits until that has stopped. */
  async enter(onWait: () => void = () => {}) {
    const c = await this.look();
    const quiet = !c || c.start === NONE || (c.id === this.saved.id && c.start === this.saved.start && this.saved.key === keyFile(this.dir));
    const start = hex();
    await this.write(start);
    this.save({ start, key: keyFile(this.dir) });
    if (!quiet) {
      onWait();
      await new Promise((r) => setTimeout(r, this.handover));
      if (!(await this.still())) throw new GoneError(goneText(this.saved.gone!));
    }
    this.save({ from: undefined });
  }
  /** false once another copy has taken over; this one must stop at once. */
  async still(): Promise<boolean> {
    if (this.saved.gone) return false;
    const c = await onChain(this.chain, this.address);
    if (!c || (c.id === this.saved.id && c.start === this.saved.start)) return true;
    this.save({ gone: { why: c.id === this.saved.id ? "copied" : "moved", at: new Date().toISOString() } });
    return false;
  }
  /** A clean end: the next start doesn't have to wait for this one. */
  async leave() {
    if (this.saved.gone || !this.saved.start || !(await this.still())) return;
    await this.write(NONE);
  }
  /** The move never arrived, or a copy took over: this folder gets a new id, and any other copy stops or can't start. */
  async undo() {
    if (!this.saved.gone) throw new Error("This folder hasn't been moved.");
    const c = await onChain(this.chain, this.address);
    if (c && c.id !== this.saved.id) throw new GoneError("The wallet has already started on the other computer. Move it back from there: jari move");
    this.save({ id: hex(), from: this.saved.id, gone: undefined, start: undefined });
    await this.enter();
    await this.leave();
  }
}

// ---------------------------------------------------------------- moving
const MARK = "JARI-MOVE-1";
/** Beside the wallet itself: the books, the pages the watcher compares with, and what the trading agents keep. */
const LEFT = new Set(["home.json", "running", "calls.token", "jobs"]);
function gather(dir: string, at: string, out: Record<string, string>) {
  if (!existsSync(join(dir, at))) return;
  for (const e of readdirSync(join(dir, at), { withFileTypes: true })) {
    if ((at === "node" && LEFT.has(e.name)) || e.name.endsWith(".new") || e.name.endsWith(".lock")) continue;
    const p = `${at}/${e.name}`;
    if (e.isDirectory()) gather(dir, p, out);
    else if (e.isFile()) out[p] = readFileSync(join(dir, p)).toString("base64");
  }
}
/** Packs the wallet and its books, and marks this folder as left, before anything is handed over. */
export function pack(dir = localDir()): string {
  const key = resolve(dir, "node/owner.secret");
  if (!existsSync(key)) throw new Error(`There is no wallet in ${dir}.`);
  const saved = readJson<Saved>(file(dir)) ?? { id: hex() };
  if (saved.gone) throw new GoneError(goneText(saved.gone));
  const files: Record<string, string> = {};
  for (const d of ["node", "trader"]) gather(dir, d, files);
  const body = gzipSync(JSON.stringify({ address: Keypair.fromSecret(readFileSync(key, "utf8").trim()).publicKey(), from: saved.id, files })).toString("base64");
  writeJson(file(dir), { ...saved, gone: { why: "moved", at: new Date().toISOString() } } satisfies Saved);
  return `${MARK} ${sha256(body)} ${body}\n`;
}
/** Puts a packed wallet in this folder. It starts there; the folder it came from can't. */
export function unpack(text: string, dir = localDir()): string {
  const m = new RegExp(`^${MARK} ([0-9a-f]{64}) ([A-Za-z0-9+/=]+)$`, "m").exec(text);
  if (!m) throw new Error("That isn't a moved wallet. On the old computer: jari move");
  if (sha256(m[2]) !== m[1]) throw new Error("The wallet arrived damaged, so nothing was written. On the old computer: jari move --undo, then move it again.");
  if (existsSync(resolve(dir, "node/owner.secret"))) throw new Error(`There is already a wallet in ${dir}. Nothing was written.`);
  const { address, from, files } = JSON.parse(gunzipSync(Buffer.from(m[2], "base64")).toString("utf8")) as { address: string; from: string; files: Record<string, string> };
  for (const p of Object.keys(files)) if (!resolve(dir, p).startsWith(resolve(dir) + sep) || !/^(node|trader)\//.test(p)) throw new Error(`${basename(p)} doesn't belong in a moved wallet. Nothing was written.`);
  if (Keypair.fromSecret(Buffer.from(files["node/owner.secret"] ?? "", "base64").toString("utf8").trim()).publicKey() !== address) throw new Error("The key isn't the one of that wallet. Nothing was written.");
  writeJson(file(dir), { id: hex(), from } satisfies Saved);
  // the key last: a folder without one is still free
  for (const [p, b] of Object.entries(files).sort(([a], [b]) => Number(a === "node/owner.secret") - Number(b === "node/owner.secret"))) writeSecret(resolve(dir, p), Buffer.from(b, "base64"));
  return address;
}
