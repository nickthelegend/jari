/**
 * The inner wall on Linux: bubblewrap. A program gets namespaces of its own for everything, the system's own programs to
 * read, an empty folder in memory to write to, and nothing else: no network, no other process, no environment, no way to
 * gain a right. The outer wall is the container this runs in (deploy/compose.yaml).
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { RUNS, type Exit, type Program, type RunLimits } from "@jari/sdk/runs";
import { watch, type Command } from "./watch.js";

const onPath = (bin: string) => (process.env.PATH ?? "").split(delimiter).map((d) => join(d, bin)).find((p) => existsSync(p)) ?? null;
const SYSTEM = ["/usr", "/bin", "/sbin", "/lib", "/lib32", "/lib64", "/etc/alternatives", "/etc/ld.so.cache", "/etc/ld.so.conf", "/etc/ld.so.conf.d"];
const node = () => realpathSync(process.execPath);
/** Node may live outside the system's folders, as it does with nvm. */
const runtime = () => {
  const home = dirname(dirname(node()));
  return ["/", "/usr", "/bin"].includes(home) || home.startsWith("/usr/") ? [] : [home];
};
const MB = 2 ** 20;

/** `files` is a folder with the program's files, `passwd` a file that gives its user a name. Both are only read. */
export function boxArgs(files: string, passwd: string, run: string, max: RunLimits): string[] {
  const read = [...SYSTEM, ...runtime()].filter((p) => existsSync(p));
  const memory = (at: string, mb: number) => ["--size", String(mb * MB), "--tmpfs", at];
  const limits = [
    "ulimit -c 0", // no core files
    `ulimit -u ${max.processes}`,
    "ulimit -n 256",
    `ulimit -f ${max.diskMb * 1024}`,
    // For one process, and wide: Node sets 512 MB aside for its code before it begins, and uses little of it. What is really
    // used by all of them together is watched (watch.ts), and the container has a limit of its own
    `ulimit -d ${(max.memoryMb * 2 + 1024) * 1024}`,
  ].join(" && ");
  // when memory runs out, the kernel ends the program and not what is beside it. The command is an argument, never part of the script
  const start = `${limits} && echo 1000 >/proc/self/oom_score_adj && cp -R /in/. /work/ && exec /bin/bash -c "$1"`;
  return [
    "--unshare-user", "--unshare-all", "--disable-userns", "--die-with-parent", "--new-session", "--cap-drop", "ALL", "--hostname", "job", "--clearenv",
    "--setenv", "PATH", `${dirname(node())}:/usr/local/bin:/usr/bin:/bin`, "--setenv", "HOME", "/work", "--setenv", "LANG", "C.UTF-8",
    ...read.flatMap((p) => ["--ro-bind", p, p]),
    "--ro-bind", passwd, "/etc/passwd", "--ro-bind", files, "/in",
    "--proc", "/proc", "--dev", "/dev", ...memory("/dev/shm", 8), ...memory("/tmp", 16), ...memory("/work", max.diskMb),
    // what bubblewrap made for the rest lies in memory too, and has no size: nothing can be written there
    "--remount-ro", "/dev", "--remount-ro", "/",
    "--chdir", "/work", "--", "/bin/bash", "-c", start, "job", run,
  ];
}

/** Lays the files out for one run. `end` takes them away. */
export function layOut(p: Program): { files: string; passwd: string; end: () => void } {
  const dir = mkdtempSync(join(tmpdir(), "jari-run-"));
  const files = join(dir, "in");
  mkdirSync(files);
  for (const [name, text] of Object.entries(p.files)) {
    // names were checked (runs.ts), and every folder on the way is made here, so there is no link to follow
    mkdirSync(dirname(join(files, name)), { recursive: true });
    writeFileSync(join(files, name), text, { flag: "wx" });
  }
  const passwd = join(dir, "passwd");
  writeFileSync(passwd, `job:x:${process.getuid?.() ?? 1000}:${process.getgid?.() ?? 1000}::/work:/bin/bash\n`);
  return { files, passwd, end: () => rmSync(dir, { recursive: true, force: true }) };
}

export async function run(p: Program, out: (text: string) => void, signal?: AbortSignal, max: RunLimits = RUNS): Promise<Exit> {
  const bin = onPath("bwrap");
  if (!bin) throw new Error("bubblewrap isn't installed");
  const at = layOut(p);
  const c: Command = { cmd: bin, args: boxArgs(at.files, at.passwd, p.run, max), cwd: "/", env: {} };
  try {
    return await watch(c, p.secs, max, out, signal);
  } finally {
    at.end();
  }
}

/** Whether programs can run here. Tried with a real one, not guessed: a Linux with user namespaces switched off can't. */
export async function ready(): Promise<{ ok: true; with: string[] } | { ok: false; why: string }> {
  if (process.platform !== "linux") return { ok: false, why: "strangers' programs run on Linux only" };
  if (!onPath("bwrap")) return { ok: false, why: "bubblewrap isn't installed" };
  if (process.getuid?.() === 0) return { ok: false, why: "it runs as root, and must not" };
  let said = "";
  const e = await run({ files: {}, run: "echo Node $(node -v); command -v python3 >/dev/null && python3 --version; true", secs: 20 }, (t) => (said += t));
  return e.code === 0 && /^Node v\d/.test(said) ? { ok: true, with: said.trim().split("\n").map((l) => l.replace("Node v", "Node ")) } : { ok: false, why: `the sandbox can't start here: ${said.trim().slice(0, 200)}` };
}
export const hasBubblewrap = () => process.platform === "linux" && Boolean(onPath("bwrap")) && spawnSync(onPath("bwrap")!, ["--unshare-user", "--unshare-all", "--disable-userns", "--ro-bind", "/", "/", "true"]).status === 0;
