/**
 * Starts one command and stays beside it: the clock, the memory of everything it starts, and how much it writes. Whatever
 * goes over is stopped whole. The sandbox around it is somebody else's work (box.ts on Linux).
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { StringDecoder } from "node:string_decoder";
import { plainText, type Exit, type Killed, type RunLimits } from "@jari/sdk/runs";

export interface Command {
  cmd: string;
  args: string[];
  cwd: string;
  env: NodeJS.ProcessEnv;
}
/** Reading it takes longer on a Mac, where another program has to be asked. */
const LOOK_MS = process.platform === "linux" ? 100 : 300;

/** Memory in bytes of a process and all its children, without what they share with others (files, and the folder in memory). */
export function memoryOf(root: number): number {
  const parent = new Map<number, number>();
  const bytes = new Map<number, number>();
  if (process.platform === "linux") {
    for (const d of readdirSync("/proc")) {
      if (!/^\d+$/.test(d)) continue;
      try {
        // the name is in brackets and can hold anything, so what counts starts after the last one
        parent.set(+d, +readFileSync(`/proc/${d}/stat`, "latin1").replace(/^.*\) /s, "").split(" ")[1]);
        const [, resident, shared] = readFileSync(`/proc/${d}/statm`, "latin1").split(" ").map(Number);
        bytes.set(+d, (resident - shared) * 4096);
      } catch {
        /* it has just ended */
      }
    }
  } else
    for (const l of spawnSync("/bin/ps", ["-axo", "pid=,ppid=,rss="], { encoding: "utf8" }).stdout.split("\n")) {
      const [pid, ppid, kb] = l.trim().split(/\s+/).map(Number);
      if (pid) parent.set(pid, ppid), bytes.set(pid, kb * 1024);
    }
  let sum = 0;
  for (const pid of bytes.keys()) {
    let p: number | undefined = pid;
    for (let i = 0; p && p !== root && i < 200; i++) p = parent.get(p);
    if (p === root) sum += bytes.get(pid)!;
  }
  return sum;
}
/** How often the kernel has ended something in this container because its memory was full. */
const kernelKills = () => {
  try {
    return Number(/^oom_kill (\d+)$/m.exec(readFileSync("/sys/fs/cgroup/memory.events", "utf8"))?.[1] ?? 0);
  } catch {
    return 0;
  }
};
function end(p: ChildProcess) {
  try {
    process.kill(-p.pid!, "SIGKILL");
  } catch {
    /* already gone */
  }
}

/** `out` gets the output as plain text, while it is written and never more than the limit. An abort stops it: then `code` is null. */
export function watch(c: Command, secs: number, max: RunLimits, out: (text: string) => void, signal?: AbortSignal): Promise<Exit> {
  const before = kernelKills();
  return new Promise((ok, no) => {
    const t0 = performance.now();
    // a group of its own, so what it started ends with it
    const p = spawn(c.cmd, c.args, { cwd: c.cwd, env: c.env, stdio: ["ignore", "pipe", "pipe"], detached: true });
    let killed: Killed | undefined;
    let stopped = false;
    let left = max.output;
    const kill = (why?: Killed) => {
      if (stopped) return;
      stopped = true;
      killed = why;
      end(p);
    };
    const quit = () => kill();
    const clock = setTimeout(() => kill("time"), secs * 1000);
    const look = setInterval(() => memoryOf(p.pid!) > max.memoryMb * 2 ** 20 && kill("memory"), LOOK_MS);
    signal?.addEventListener("abort", quit, { once: true });
    if (signal?.aborted) quit();
    const take = () => {
      const chars = new StringDecoder("utf8");
      // a code or a line's end can be cut in two: what could be the start of one waits for the rest
      let held = "";
      const give = (s: string, last: boolean) => {
        s = held + s;
        const cut = last ? s.length : s.length - (/(?:\x1b[^a-zA-Z]{0,64}|\r)$/.exec(s)?.[0].length ?? 0);
        held = s.slice(cut);
        const t = plainText(s.slice(0, cut)).slice(0, left);
        left -= t.length;
        if (t) out(t);
        if (left <= 0) kill("output");
      };
      return { data: (b: Buffer) => !stopped && give(chars.write(b), false), end: () => !stopped && give(chars.end(), true) };
    };
    for (const s of [p.stdout, p.stderr]) {
      const t = take();
      s.on("data", t.data).on("end", t.end);
    }
    const over = () => {
      clearTimeout(clock);
      clearInterval(look);
      signal?.removeEventListener("abort", quit);
    };
    p.once("error", (e) => (over(), no(e)));
    p.once("close", (code, sig) => {
      over();
      end(p); // whatever it left running in its group
      const time = Math.round(performance.now() - t0) / 1000;
      const secs = Math.max(0.001, time);
      if (stopped) return ok({ code: null, secs, ...(killed ? { killed } : {}) });
      // the kernel was faster than the look at its memory
      if ((sig === "SIGKILL" || code === 137) && kernelKills() > before) return ok({ code: null, secs, killed: "memory" });
      ok({ code: code ?? 128, secs });
    });
  });
}
