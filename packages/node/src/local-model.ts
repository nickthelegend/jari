/** The open model on the owner's computer. It starts with the first question and is let go after five quiet minutes. */
import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { resolve } from "node:path";
import { createInterface } from "node:readline";
import { REPO, localDir } from "./files.js";
import { Pipe } from "./pipe.js";
import type { FromChild, ToChild } from "./model-child.js";
import { boxEnv, boxed, sandbox } from "./sandbox.js";
import type { Weights } from "./weights.js";

/**
 * How many threads the model may use, or 0 to let its library choose. The library never picks fewer than four, and four
 * that wait for each other on two processors take minutes for one paragraph.
 */
export function threads(cpus = availableParallelism(), limit = cpuLimit()): number {
  const may = Math.max(1, Math.floor(Math.min(cpus, limit)));
  return may < 4 ? may : 0;
}
/** What a container is held to, which its count of processors doesn't show. */
function cpuLimit(): number {
  try {
    const [most, per] = readFileSync("/sys/fs/cgroup/cpu.max", "utf8").trim().split(" ").map(Number);
    return most / per || Infinity; // "max 100000": no limit
  } catch {
    return Infinity;
  }
}

/** The model holds about 1 GB of memory, and 1.8 on a Mac. Nobody else on the computer gets that back while it waits. */
const REST_MS = 5 * 60_000;
export interface Said {
  from: "person" | "agent";
  text: string;
}

interface Child {
  p: ChildProcess;
  ready: Promise<void>;
  waiting: Map<number, { onText: (t: string) => void; ok: (t: string) => void; no: (e: Error) => void }>;
}

export class LocalModel {
  private child: Child | null = null;
  private rest: NodeJS.Timeout | null = null;
  private next = 1;
  /** Agents that talk need more room than one that corrects a paragraph at a time. */
  contextSize = 2048;
  /** Is it in memory, or on its way there? */
  get awake() {
    return this.child !== null;
  }
  /** How long it took to get there the last time. */
  wokeMs: number | null = null;
  constructor(readonly weights: Weights) {}

  /** Set when this computer has no sandbox: the model still runs apart, without the owner's environment, but not walled in. */
  get open() {
    return !sandbox().kind;
  }
  private start() {
    if (this.child) return this.child;
    const dir = resolve(localDir(), "node/model");
    mkdirSync(dir, { recursive: true });
    const entry = resolve(REPO, "packages/node/dist/model-child.js");
    const args = [entry, this.weights.file, String(this.contextSize), String(threads())];
    const box = { dir, gpu: true, read: [this.weights.file, resolve(REPO, "node_modules"), resolve(REPO, "packages/node/node_modules"), resolve(REPO, "packages/node/dist"), resolve(REPO, "packages/node/package.json")] };
    const w = this.open ? { cmd: process.execPath, args } : boxed(process.execPath, args, box);
    const p = spawn(w.cmd, w.args, { cwd: dir, env: boxEnv(dir), stdio: ["pipe", "pipe", "pipe"] });
    const waiting: Child["waiting"] = new Map();
    let up = () => {};
    let down = (_: Error) => {};
    const ready = new Promise<void>((ok, no) => ((up = ok), (down = no)));
    ready.catch(() => {});
    const child: Child = { p, ready, waiting };
    this.child = child;
    let last = "";
    p.stderr!.on("data", (b: Buffer) => (last = (last + b.toString("utf8")).slice(-600)));
    p.stdin!.on("error", () => {});
    createInterface({ input: p.stdout! }).on("line", (l) => {
      if (!l.startsWith("{")) return; // the native library may print a line of its own
      const m = JSON.parse(l) as FromChild;
      if ("ready" in m) return up();
      const job = waiting.get(m.id);
      if (!job) return;
      if ("t" in m) return job.onText(m.t);
      waiting.delete(m.id);
      if ("done" in m) job.ok(m.done);
      else job.no(new Error(m.error));
    });
    const over = (why: string) => {
      if (this.child === child) this.child = null;
      const e = new Error(`The model stopped: ${why}`);
      down(e);
      for (const j of waiting.values()) j.no(e);
      waiting.clear();
    };
    p.once("error", (e) => over(e.message));
    p.once("exit", (code, signal) => over(last.trim().split("\n").at(-1) || `exit ${code ?? signal}`));
    return child;
  }

  /** Into memory before the question is put to it, so the person can be told what they wait for. */
  async wake() {
    const t0 = Date.now();
    await this.start().ready;
    this.wokeMs = Date.now() - t0;
    this.restLater();
  }
  private restLater() {
    if (this.rest) clearTimeout(this.rest);
    this.rest = setTimeout(() => (this.child?.waiting.size ? this.restLater() : void this.unload()), REST_MS);
    this.rest.unref();
  }

  async say(q: { system: string; before?: Said[]; text: string; maxTokens: number; onText?: (t: string) => void; signal?: AbortSignal }): Promise<string> {
    if (this.rest) clearTimeout(this.rest);
    const c = this.start();
    await c.ready;
    const id = this.next++;
    const send = (m: ToChild) => c.p.stdin!.write(`${JSON.stringify(m)}\n`);
    const quit = () => send({ stop: id });
    try {
      return await new Promise<string>((ok, no) => {
        if (c.p.exitCode !== null) return no(new Error("The model stopped."));
        c.waiting.set(id, { onText: q.onText ?? (() => {}), ok, no });
        send({ id, system: q.system, before: q.before ?? [], text: q.text, maxTokens: q.maxTokens });
        q.signal?.addEventListener("abort", quit, { once: true });
        if (q.signal?.aborted) quit();
      });
    } finally {
      q.signal?.removeEventListener("abort", quit);
      if (!c.waiting.size) this.restLater();
    }
  }
  /** A talk with an agent that runs on this model. Old turns are let go when they no longer fit. */
  async *talk(system: string, history: Said[], text: string, signal: AbortSignal): AsyncGenerator<{ type: "text"; delta: string }> {
    const before: Said[] = [];
    // about three characters a token, and room for the answer
    let left = (this.contextSize - 1200) * 3 - system.length - text.length;
    for (let i = history.length - 2; i >= 0 && left > 0; i -= 2) {
      left -= history[i].text.length + history[i + 1].text.length;
      if (left > 0) before.unshift(history[i], history[i + 1]);
    }
    const pipe = new Pipe<string>();
    const done = this.say({ system, before, text, maxTokens: 900, onText: (t) => pipe.push(t), signal }).then(
      () => pipe.end(),
      (e) => pipe.end(e),
    );
    let said = "";
    for await (const delta of pipe) {
      said += delta;
      yield { type: "text", delta };
    }
    await done;
    if (said) history.push({ from: "person", text }, { from: "agent", text: said });
  }
  async unload() {
    if (this.rest) clearTimeout(this.rest);
    this.rest = null;
    const c = this.child;
    this.child = null;
    if (!c || c.p.exitCode !== null) return;
    const gone = new Promise((r) => c.p.once("exit", r));
    c.p.stdin!.end();
    const force = setTimeout(() => c.p.kill("SIGKILL"), 3000);
    await gone;
    clearTimeout(force);
  }
}
