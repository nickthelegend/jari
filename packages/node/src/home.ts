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
  /** Kept before it is sent, so a start that was cut off is still known as this folder's. */
  next?: string;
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

/** Does a program run from this folder? */
export const running = (folder: string, beat = BEAT_MS) => Date.now() - (statSync(resolve(folder, "running"), { throwIfNoEntry: false })?.mtimeMs ?? 0) < 3 * beat;
/** One running program for each folder (`node/`, `trader/<name>/`): it touches a file every ten seconds and removes it at the end. */
export async function occupy(folder = resolve(localDir(), "node"), beat = BEAT_MS): Promise<() => void> {
  const f = resolve(folder, "running");
  const touched = () => (existsSync(f) ? statSync(f).mtimeMs : 0);
  // left behind by a crash, it goes quiet; a program that runs touches it again
  for (const seen = touched(); Date.now() - touched() < 2 * beat; await new Promise((r) => setTimeout(r, beat / 20))) if (touched() !== seen) throw new GoneError(`Jari already runs from ${folder}.`);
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
    const quiet = !c || c.start === NONE || (c.id === this.saved.id && [this.saved.start, this.saved.next].includes(c.start) && this.saved.key === keyFile(this.dir));
    const start = hex();
    this.save({ next: start, key: keyFile(this.dir) });
    await this.write(start);
    this.save({ start, next: undefined });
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
/** What moves: the wallet and its books, the purse of an agent that hires, and whatever the trading agents keep. */
const TAKES = (name: string) => name === "node" || name === "hirer" || name.startsWith("trader");
/** What the new place makes again: the open model, and the server's own markers. */
const MADE_AGAIN = new Set(["models", "node/home.json", "node/running", "node/calls.token", "node/port", "node/jobs"]);
function gather(dir: string, at: string, out: Record<string, string>) {
  for (const e of readdirSync(join(dir, at), { withFileTypes: true })) {
    const p = `${at}/${e.name}`;
    if (MADE_AGAIN.has(p)) continue;
    if (e.name === "running") {
      if (Date.now() - statSync(join(dir, p)).mtimeMs < 2 * BEAT_MS) throw new Error(`Something still runs from ${join(dir, at)}. Stop it, wait half a minute, and try again. Nothing was moved.`);
    } else if (e.isDirectory()) gather(dir, p, out);
    else if (e.isFile()) out[p] = readFileSync(join(dir, p)).toString("base64");
    else throw new Error(`${join(dir, p)} isn't a plain file, so it can't be moved. Nothing was moved.`);
  }
}
/** A trading call nobody can see yet. Not opened by `openBy` (unix seconds), it counts as a missed call, for good. */
export interface Sealed {
  agent: string;
  index: number;
  endsAt: number;
  openBy: number;
}
/**
 * Each trading agent keeps its sealed calls in trader/<name>/sealed.json, [] when there are none. One that was stopped before
 * its first look has no such file yet: nothing was sealed there, as long as calls.json, written before any commit, and
 * events.json are missing too.
 */
export function sealedCalls(dir = localDir()): Sealed[] {
  const out: Sealed[] = [];
  for (const top of readdirSync(dir).filter((n) => n.startsWith("trader")))
    for (const e of readdirSync(join(dir, top), { withFileTypes: true })) {
      if (!e.isDirectory()) continue;
      const f = join(dir, top, e.name, "sealed.json");
      if (!["sealed.json", "calls.json", "events.json"].some((x) => existsSync(join(dir, top, e.name, x)))) continue;
      const got = readJson<Omit<Sealed, "agent">[]>(f);
      if (!Array.isArray(got) || got.some((c) => !Number.isInteger(c.openBy) || !Number.isInteger(c.index))) throw new Error(`${f} doesn't say which calls are still sealed, so a move could miss one. Nothing was moved.`);
      out.push(...got.map((c) => ({ agent: e.name, index: c.index, endsAt: c.endsAt, openBy: c.openBy })));
    }
  return out.sort((a, b) => a.openBy - b.openBy);
}
/** The least time a move needs before a sealed call has to be opened, in seconds. */
export const MOVE_NEEDS = 3600;
const span = (secs: number) => (secs < 0 ? "no time" : secs < 3600 ? `${Math.floor(secs / 60)} min` : `${Math.floor(secs / 3600)} h ${Math.floor((secs % 3600) / 60)} min`);
export function sealedLine(calls: Sealed[], now = Math.floor(Date.now() / 1000)): string | null {
  if (!calls.length) return null;
  const c = calls[0];
  return `${calls.length} trading call${calls.length === 1 ? " is" : "s are"} sealed. The first, ${c.agent} ${c.index}, has to be opened by ${new Date(c.openBy * 1000).toISOString().slice(11, 16)} UTC: ${span(c.openBy - now)} left`;
}
/**
 * Packs the wallet and its books, and marks this folder as left, before anything is handed over. Anything else in the
 * folder is named and stops the move, until the owner says to leave it.
 */
export function pack(dir = localDir(), leave: string[] = [], anyway = false): string {
  const key = resolve(dir, "node/owner.secret");
  if (!existsSync(key)) throw new Error(`There is no wallet in ${dir}.`);
  const saved = readJson<Saved>(file(dir)) ?? { id: hex() };
  if (saved.gone) throw new GoneError(goneText(saved.gone));
  const here = readdirSync(dir);
  const strange = here.filter((n) => !TAKES(n) && !MADE_AGAIN.has(n) && !leave.includes(n) && n !== ".DS_Store");
  if (strange.length) throw new Error(`This would stay behind in ${dir}: ${strange.join(", ")}. Nothing was moved. If the new place doesn't need it, add --leave ${strange.join(",")}`);
  const sealed = sealedCalls(dir);
  if (!anyway && sealed.length && sealed[0].openBy - Date.now() / 1000 < MOVE_NEEDS) throw new Error(`${sealedLine(sealed)}. Not opened in time, it counts as a missed call for good, and a move can take an hour. Nothing was moved. Wait until it is open, or add --anyway`);
  const files: Record<string, string> = {};
  const mark = (s: Saved) => writeJson(file(dir), s);
  // first, so a program that asks whether it may go on hears no from here on
  mark({ ...saved, gone: { why: "moved", at: new Date().toISOString() } });
  try {
    for (const n of here.filter(TAKES)) gather(dir, n, files);
  } catch (e) {
    mark(saved);
    throw e;
  }
  const body = gzipSync(JSON.stringify({ address: Keypair.fromSecret(readFileSync(key, "utf8").trim()).publicKey(), from: saved.id, files })).toString("base64");
  return `${MARK} ${sha256(body)} ${body}\n`;
}
/** Puts a packed wallet in this folder. It starts there; the folder it came from can't. */
export function unpack(text: string, dir = localDir()): string {
  const m = new RegExp(`^${MARK} ([0-9a-f]{64}) ([A-Za-z0-9+/=]+)$`, "m").exec(text);
  if (!m) throw new Error("That isn't a moved wallet. On the old computer: jari move");
  if (sha256(m[2]) !== m[1]) throw new Error("The wallet arrived damaged, so nothing was written. On the old computer: jari move --undo, then move it again.");
  if (existsSync(resolve(dir, "node/owner.secret"))) throw new Error(`There is already a wallet in ${dir}. Nothing was written.`);
  const { address, from, files } = JSON.parse(gunzipSync(Buffer.from(m[2], "base64")).toString("utf8")) as { address: string; from: string; files: Record<string, string> };
  for (const p of Object.keys(files)) if (!resolve(dir, p).startsWith(resolve(dir) + sep) || !TAKES(p.split("/")[0])) throw new Error(`${basename(p)} doesn't belong in a moved wallet. Nothing was written.`);
  if (Keypair.fromSecret(Buffer.from(files["node/owner.secret"] ?? "", "base64").toString("utf8").trim()).publicKey() !== address) throw new Error("The key isn't the one of that wallet. Nothing was written.");
  writeJson(file(dir), { id: hex(), from } satisfies Saved);
  // the key last: a folder without one is still free
  for (const [p, b] of Object.entries(files).sort(([a], [b]) => Number(a === "node/owner.secret") - Number(b === "node/owner.secret"))) writeSecret(resolve(dir, p), Buffer.from(b, "base64"));
  return address;
}
