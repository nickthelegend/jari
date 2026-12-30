/** What an agent can do besides talk. Each tool takes one string, so what a model asks for is easy to check. */
import { readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { localDir, readJson, sha256, writeJson } from "./files.js";
import type { RunEvent } from "./agents.js";
import { fetchPageFresh } from "./page.js";
import { runInBox, type Box } from "./sandbox.js";

/** One question being worked on. */
export interface Job {
  signal: AbortSignal;
  /** Its folder in the sandbox. Null for an agent that never needs one. */
  box: Box | null;
}
export interface Tool {
  name: string;
  description: string;
  arg: { name: string; description: string };
  /** For a tool that takes more than one string: its fields. `run` gets all of it as JSON, of at most `max` characters. */
  schema?: { max: number; properties: Record<string, unknown> };
  /** What the person sees while it runs. */
  note: (arg: string) => string;
  run: (arg: string, job: Job) => Promise<string | { text: string; denied: string }>;
  /** It can only run inside the sandbox. */
  boxed?: true;
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}\n[cut: ${s.length - n} more characters]` : s);

const PAGES_KEPT = 500;
/** Strangers name the pages, so only the ones asked about last are kept. */
function forgetOld(dir: string) {
  const files = readdirSync(dir).filter((f) => f.endsWith(".json"));
  if (files.length <= PAGES_KEPT) return;
  const byAge = files.map((f) => ({ f, at: statSync(join(dir, f)).mtimeMs })).sort((a, b) => b.at - a.at);
  for (const { f } of byAge.slice(PAGES_KEPT)) rmSync(join(dir, f), { force: true });
}

/** Reads a page and compares it with the copy from the last time anyone asked about it here. */
async function readPage(url: string): Promise<string> {
  const page = await fetchPageFresh(url);
  const file = resolve(localDir(), "node/pages", `${sha256(page.url)}.json`);
  const before = readJson<{ text: string; at: string }>(file);
  const at = new Date().toISOString();
  writeJson(file, { url: page.url, title: page.title, text: page.text.slice(0, 200_000), at });
  forgetOld(dirname(file));
  const lines = (t: string) => t.split("\n").map((l) => l.trim()).filter(Boolean);
  const now = lines(page.text.slice(0, 200_000));
  const old = before ? lines(before.text) : [];
  const had = new Set(old);
  const has = new Set(now);
  const change = before && { since: before.at, added: clip(now.filter((l) => !had.has(l)).join("\n"), 6000), removed: clip(old.filter((l) => !has.has(l)).join("\n"), 6000) };
  return JSON.stringify({ url: page.finalUrl, title: page.title, readAt: at, firstVisit: !before, ...(change ? { change: change.added || change.removed ? change : "nothing changed since " + before!.at } : {}), text: clip(page.text, 14_000) });
}

const GITHUB = /^https?:\/\/(?:www\.)?github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:\/(?:tree|blob)\/([^/]+)(?:\/(.*))?)?\/?(?:[?#].*)?$/;
const numbered = (t: string) => t.split("\n").map((l, i) => `${i + 1}  ${l}`).join("\n");

async function listFiles(url: string, signal: AbortSignal): Promise<string> {
  const m = GITHUB.exec(url.trim());
  if (!m) throw new Error("not a link to a GitHub repository");
  const [, owner, repo, ref = "HEAD", dir = ""] = m;
  const res = await fetch(`https://api.github.com/repos/${owner}/${repo}/git/trees/${encodeURIComponent(ref)}?recursive=1`, {
    headers: { accept: "application/vnd.github+json", "user-agent": "Jari/0.1" },
    signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
  });
  if (res.status === 404) throw new Error("GitHub has no public repository at that link");
  if (!res.ok) throw new Error(`GitHub answered HTTP ${res.status}`);
  const tree = ((await res.json()) as { tree: { path: string; type: string; size?: number }[] }).tree;
  const files = tree.filter((t) => t.type === "blob" && t.path.startsWith(dir) && (t.size ?? 0) < 120_000 && !/(^|\/)(node_modules|dist|build|vendor)\/|\.(lock|min\.js|svg|png|jpe?g|gif|webp|ico|woff2?|pdf|snap)$|-lock\./i.test(t.path));
  return clip(files.map((f) => `${f.path} (${f.size} bytes)`).join("\n"), 12_000) || "no source files there";
}

async function readCode(url: string, job: Job): Promise<string> {
  const m = GITHUB.exec(url.trim());
  const raw = m && m[4] ? `https://raw.githubusercontent.com/${m[1]}/${m[2]}/${m[3]}/${m[4]}` : url;
  const page = await fetchPageFresh(raw);
  // a copy for `run`, under the file's own name
  const name = basename(new URL(page.finalUrl).pathname).replace(/[^\w.-]/g, "_").replace(/^\.+/, "");
  if (job.box && name) writeFileSync(join(job.box.dir, name), page.text);
  return clip(numbered(page.text), 40_000);
}
function short(u: string) {
  try {
    const x = new URL(u);
    const s = (x.host.replace(/^www\./, "") + x.pathname).replace(/^github\.com\/[^/]+\/[^/]+\/blob\/[^/]+\//, "").replace(/\/$/, "");
    return s.length > 60 ? `…${s.slice(-59)}` : s;
  } catch {
    return u.slice(0, 60);
  }
}

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();
const quote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
async function inBox(command: string, job: Job) {
  if (!job.box) throw new Error("this job has no sandbox");
  const r = await runInBox(command, job.box, job.signal);
  const text = `${r.out || "(no output)"}\n[exit ${r.code ?? "stopped"}, ${(r.ms / 1000).toFixed(1)} s]`;
  return r.denied ? { text, denied: r.denied } : text;
}

const LIST: Tool[] = [
  {
    name: "read_page",
    description: "Reads a public web page now and compares it with the copy from the last visit. Returns its text and what was added and removed since then.",
    arg: { name: "url", description: "The full link, starting with https://" },
    note: (u) => `Reading ${short(u)}`,
    run: readPage,
  },
  {
    name: "list_files",
    description: "Lists the source files of a public GitHub repository, or of one folder in it.",
    arg: { name: "url", description: "A github.com link to the repository or folder" },
    note: (u) => `Listing ${short(u)}`,
    run: (u, job) => listFiles(u, job.signal),
  },
  {
    name: "read_code",
    description: "Reads one source file with line numbers.",
    arg: { name: "url", description: "A github.com link to the file, like https://github.com/owner/repo/blob/main/src/file.ts (HEAD works as the branch), or a direct link to a text file" },
    note: (u) => `Reading ${short(u)}`,
    run: readCode,
  },
  {
    name: "run",
    description: "Runs one shell command in this job's own folder, with sh and node. No network and nothing else of this computer; 30 seconds at most. The person's message is in question.txt. Files you write stay until the answer is done.",
    arg: { name: "command", description: "The command, as you would type it" },
    note: (c) => `Running ${oneLine(c).length > 64 ? `${oneLine(c).slice(0, 63)}…` : oneLine(c)}`,
    run: inBox,
    boxed: true,
  },
  {
    name: "read_file",
    description: "Reads one file from this agent's knowledge folder.",
    arg: { name: "file", description: "Its name, as listed" },
    note: (f) => `Looking in ${oneLine(f).slice(0, 60)}`,
    run: (f, job) => inBox(`cat -- ${quote(join("knowledge", f))}`, job),
    boxed: true,
  },
];
export const TOOLS: Record<string, Tool> = Object.fromEntries(LIST.map((t) => [t.name, t]));

/** Runs one tool call from a model: tells the person what is happening, and gives the model the result as text. */
export async function* useTool(tools: Tool[], c: { id: string; name: string; input: unknown }, job: Job): AsyncGenerator<RunEvent, { text: string; ok: boolean }> {
  const tool = tools.find((t) => t.name === c.name);
  const arg = tool?.schema ? JSON.stringify(c.input ?? {}) : (c.input as Record<string, unknown> | null)?.[tool?.arg.name ?? ""];
  const max = tool?.schema?.max ?? 4000;
  if (!tool || typeof arg !== "string" || !arg.trim() || arg.length > max) return { text: `That call can't run: ${tool ? `${tool.arg.name} has to be ${tool.schema ? "" : "one string "}of at most ${max.toLocaleString("en-US")} characters` : "there is no such tool"}.`, ok: false };
  const note = tool.note(arg);
  yield { type: "tool", id: c.id, name: c.name, note };
  const t0 = performance.now();
  const ms = () => Math.round(performance.now() - t0);
  try {
    const r = await tool.run(arg, job);
    if (typeof r === "string") {
      yield { type: "tool", id: c.id, name: c.name, note, ok: true, ms: ms() };
      return { text: r, ok: true };
    }
    yield { type: "tool", id: c.id, name: c.name, note, ok: false, ms: ms(), denied: r.denied.slice(0, 160) };
    return { text: r.text, ok: true };
  } catch (e) {
    const why = (e as Error).message;
    yield { type: "tool", id: c.id, name: c.name, note: `${note}: ${why.slice(0, 160)}`, ok: false, ms: ms() };
    return { text: why, ok: false };
  }
}
