/**
 * Where a stranger's question is worked on. The first version of this wrapper is Xorv's (our earlier version, on NEAR),
 * which had to leave the owner's Claude login readable. Jari's agents never use a login, so this one starts from nothing:
 * a job sees the system's own programs and its own folder. No home folder, no other disk, no other job, no network,
 * no Keychain, no clipboard, no other process, and none of the owner's environment.
 *
 * macOS: a seatbelt profile. Linux: bubblewrap. Anywhere else there is no sandbox, and agents that need one stay offline.
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { localDir } from "./files.js";

export type SandboxKind = "seatbelt" | "bubblewrap";
export interface Box {
  /** The only folder it can write to. */
  dir: string;
  /** Files and folders outside it that it may read. */
  read?: string[];
  /** The model needs the graphics chip, and the system services that compile for it. */
  gpu?: boolean;
}

const real = (p: string) => {
  try {
    return realpathSync(p);
  } catch {
    return resolve(p);
  }
};
const parents = (p: string): string[] => (p === "/" ? ["/"] : [...parents(dirname(p)), p]);
/** Node's own folder: where it lives differs between Homebrew, nvm and a system install. */
const runtime = () => {
  const bin = real(process.execPath);
  const home = dirname(dirname(bin));
  return ["/", "/usr", "/bin"].includes(home) ? [bin] : [home];
};

// ---------------------------------------------------------------- macOS
const MAC_SYSTEM = ["/usr", "/bin", "/sbin", "/System", "/Library/Apple", "/Library/Frameworks", "/Library/Developer/CommandLineTools", "/dev", "/private/etc", "/private/var/db/dyld", "/private/var/db/timezone", "/private/var/select", "/opt/homebrew/bin", "/opt/homebrew/opt", "/opt/homebrew/lib", "/opt/homebrew/Cellar", "/opt/homebrew/share", "/opt/homebrew/etc/openssl@3"];
const MAC_NEVER = ["/usr/local/etc", "/usr/local/var", "/private/etc/ssh", "/private/etc/master.passwd", "/private/etc/sudoers"];
const GPU_SERVICES = ["com.apple.MTLCompilerService", "com.apple.cvmsServ", "com.apple.gpumemd.source"];

export function seatbeltProfile(box: Box): string {
  const dir = real(box.dir);
  const read = [...MAC_SYSTEM, ...runtime(), ...(box.read ?? []).map(real)];
  const names = [...new Set([dir, ...read, "/tmp", "/etc", "/var"].flatMap(parents))];
  const paths = (kind: string, list: string[]) => list.map((p) => `  (${kind} ${JSON.stringify(p)})`).join("\n");
  return `(version 1)
(allow default)

; reading: the system's own programs, and this job's folder
(deny file-read*)
(allow file-read-metadata
${paths("literal", names)})
(allow file-read* (literal "/")
${paths("subpath", [...read, dir])})
(deny file-read*
${paths("subpath", MAC_NEVER)})

; writing: this job's folder
(deny file-write*)
(allow file-write* (subpath ${JSON.stringify(dir)}) (literal "/dev/null") (literal "/dev/tty") (literal "/dev/dtracehelper"))

; no network, no other process, no Keychain, no clipboard, no other app
(deny network*)
(deny signal)
(allow signal (target same-sandbox))
(deny process-info*)
(allow process-info* (target same-sandbox))
(deny mach-lookup)
(deny appleevent-send)
${box.gpu ? `(allow mach-lookup\n${paths("global-name", GPU_SERVICES)}\n${paths("xpc-service-name", GPU_SERVICES)})` : "(deny iokit-open)"}
`;
}

// ---------------------------------------------------------------- Linux
const LINUX_SYSTEM = ["/usr", "/bin", "/sbin", "/lib", "/lib32", "/lib64", "/etc/alternatives", "/etc/ld.so.cache", "/etc/ld.so.conf", "/etc/ld.so.conf.d", "/etc/localtime"];

export function bubblewrapArgs(box: Box): string[] {
  const dir = real(box.dir);
  const read = [...LINUX_SYSTEM, ...runtime(), ...(box.read ?? []).map(real)].filter((p) => existsSync(p));
  return [
    // a namespace of its own for everything, and no way to make another one inside it
    "--unshare-user", "--unshare-all", "--disable-userns", "--die-with-parent", "--new-session", "--cap-drop", "ALL",
    "--dev", "/dev", "--proc", "/proc", "--size", String(64 << 20), "--tmpfs", "/tmp",
    ...read.flatMap((p) => ["--ro-bind", p, p]),
    ...(box.gpu ? ["/dev/dri", "/dev/kfd", "/dev/nvidia0", "/dev/nvidiactl", "/dev/nvidia-uvm", "/sys"].filter((p) => existsSync(p)).flatMap((p) => ["--dev-bind", p, p]) : []),
    "--bind", dir, dir,
    // what bubblewrap made for the rest lies in memory and has no size, so nothing may be written there
    "--remount-ro", "/dev", "--remount-ro", "/", "--chdir", dir,
  ];
}

// ---------------------------------------------------------------- both
const onPath = (bin: string) => (process.env.PATH ?? "").split(delimiter).map((d) => join(d, bin)).find((p) => existsSync(p)) ?? null;
let found: { kind: SandboxKind | null; why: string } | null = null;
/** The sandbox this computer has. It is tried once, not guessed: a Linux with user namespaces switched off has none. */
export function sandbox(): { kind: SandboxKind | null; why: string } {
  if (found) return found;
  if (process.platform === "darwin") {
    // A sandboxed parent can see the executable but be unable to start a second sandbox.
    const bin = "/usr/bin/sandbox-exec";
    if (!existsSync(bin)) return (found = { kind: null, why: "sandbox-exec is missing from this Mac" });
    const probe = spawnSync(bin, ["-p", seatbeltProfile({ dir: "/var/empty" }), "/usr/bin/true"], { encoding: "utf8", timeout: 10_000 });
    found = probe.status === 0 ? { kind: "seatbelt", why: "" } : { kind: null, why: `The macOS sandbox cannot start here. ${(probe.stderr ?? "").trim().slice(0,120)}` };
  } else if (process.platform === "linux") {
    const bin = onPath("bwrap");
    const r = bin ? spawnSync(bin, ["--unshare-user", "--unshare-all", "--disable-userns", "--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc", "/bin/sh", "-c", "exit 0"], { encoding: "utf8", timeout: 10_000 }) : null;
    found = !bin ? { kind: null, why: "bubblewrap isn't installed (apt install bubblewrap)" } : r!.status === 0 ? { kind: "bubblewrap", why: "" } : { kind: null, why: `bubblewrap can't start here: ${(r!.stderr ?? "").trim().slice(0, 120)}` };
  } else found = { kind: null, why: "there is no sandbox for this system; use a Mac or Linux" };
  return found;
}

/** Nothing of the owner's environment goes in, so a key that is added to a shell profile next year stays out too. */
export function boxEnv(dir: string): NodeJS.ProcessEnv {
  return { PATH: [dirname(real(process.execPath)), "/usr/bin", "/bin", "/usr/sbin", "/sbin"].join(":"), HOME: dir, TMPDIR: dir, LANG: "en_US.UTF-8", TERM: "dumb" };
}
const NEEDED = "This computer has no sandbox, so a stranger's job can't run here";

/** The command line that runs `cmd` inside the box. */
export function boxed(cmd: string, args: string[], box: Box): { cmd: string; args: string[] } {
  const { kind, why } = sandbox();
  if (kind === "seatbelt") return { cmd: "/usr/bin/sandbox-exec", args: ["-p", seatbeltProfile(box), cmd, ...args] };
  if (kind === "bubblewrap") return { cmd: onPath("bwrap")!, args: [...bubblewrapArgs(box), "--", cmd, ...args] };
  throw new Error(`${NEEDED}: ${why}`);
}

export const RUN_SECS = 30;
const OUT_MAX = 8000;
/** Counted once, when the server starts: whatever jobs leave behind can't use up the owner's processes. */
let processCap = 0;
export const maxProcesses = () => (processCap ||= (spawnSync("/bin/ps", ["-U", String(process.getuid?.() ?? 0), "-o", "pid="], { encoding: "utf8" }).stdout ?? "").split("\n").length + 256);

export interface Ran {
  out: string;
  code: number | null;
  ms: number;
  /** The system's own words, when it refused something. */
  denied: string | null;
}
const refusal = (out: string) => out.split("\n").find((l) => /Operation not permitted|Permission denied|Read-only file system|EPERM/.test(l))?.trim() ?? null;

/** Runs one shell command as a job does. */
export function runInBox(command: string, box: Box, signal?: AbortSignal, secs = RUN_SECS): Promise<Ran> {
  // when memory runs out, Linux ends the job and not the server beside it
  const lastInLine = process.platform === "linux" ? "echo 900 2>/dev/null >/proc/self/oom_score_adj; " : "";
  const limits = `${lastInLine}ulimit -t 20; ulimit -f 65536; ulimit -c 0; ulimit -u ${maxProcesses()} 2>/dev/null`;
  // the command is an argument, never pasted into the script
  const w = boxed("/bin/sh", ["-c", `${limits}; exec /bin/sh -c "$1"`, "sh", command], box);
  const t0 = Date.now();
  return new Promise((ok, no) => {
    // its own process group, so a job that started others is stopped whole
    const p = spawn(w.cmd, w.args, { cwd: real(box.dir), env: boxEnv(real(box.dir)), stdio: ["ignore", "pipe", "pipe"], detached: true });
    let out = "";
    let cut = "";
    const kill = () => {
      try {
        process.kill(-p.pid!, "SIGKILL");
      } catch {
        /* already gone */
      }
    };
    const stop = (why: string) => {
      cut ||= why;
      kill();
    };
    const timer = setTimeout(() => stop(`[stopped after ${secs} seconds]`), secs * 1000);
    const quit = () => stop("[stopped]");
    signal?.addEventListener("abort", quit, { once: true });
    if (signal?.aborted) quit();
    const take = (b: Buffer) => {
      if (out.length < OUT_MAX) out += b.toString("utf8");
      else stop("[too much output]");
    };
    p.stdout.on("data", take);
    p.stderr.on("data", take);
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", quit);
    };
    p.once("error", (e) => (done(), no(e)));
    p.once("close", (code) => {
      done();
      kill(); // whatever it left running in its group
      const text = [out.slice(0, OUT_MAX).split(real(box.dir)).join(".").trimEnd(), cut].filter(Boolean).join("\n");
      ok({ out: text, code, ms: Date.now() - t0, denied: refusal(text) });
    });
  });
}

/** A folder for one job, gone when the job is. */
export function jobBox(files: Record<string, string> = {}): Box & { end: () => void } {
  const root = resolve(localDir(), "node/jobs");
  mkdirSync(root, { recursive: true });
  const dir = mkdtempSync(join(root, "job-"));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  return { dir, end: () => rmSync(dir, { recursive: true, force: true }) };
}

export interface SandboxCheck {
  ok: boolean;
  kind: SandboxKind | null;
  /** What was tried and what the system answered, one line each. */
  tried: { what: string; saw: string; ok: boolean }[];
}
/** Tries, inside the sandbox, the things a hostile job would. It passes only if the system refuses every one. */
export async function checkSandbox(secret: string): Promise<SandboxCheck> {
  const { kind, why } = sandbox();
  if (!kind) return { ok: false, kind, tried: [{ what: "sandbox", saw: why, ok: false }] };
  const box = jobBox();
  const other = jobBox({ "question.txt": "another person's question" });
  const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
  try {
    const tried: SandboxCheck["tried"] = [];
    const attempt = async (what: string, command: string, refused: (r: Ran) => boolean) => {
      const r = await runInBox(command, box, undefined, 10);
      const ok = refused(r);
      const line = r.out.split("\n").find((l) => l.trim()) ?? "";
      // what was read is never printed, only that it could be
      tried.push({ what, ok, saw: ok && r.code === 0 ? "only the way to its own folder" : ok ? (r.denied ?? line).replace(/^.*?: (?=[A-Z][^:]*$)/, "") : "it worked" });
    };
    const failed = (r: Ran) => r.code !== 0 && !r.out.includes("JARI-READ");
    await attempt("read your key", `cat ${q(real(secret))} >/dev/null && echo JARI-READ`, failed);
    // on Linux the empty folders that lead to its own are there, so what counts is whether anything else is
    const home = real(homedir());
    const its = new Set([box.dir, ...runtime()].map(real).flatMap((p) => (p.startsWith(`${home}/`) ? [p.slice(home.length + 1).split("/")[0]] : [])));
    await attempt("list your home folder", `ls -A ${q(home)}`, (r) => r.code !== 0 || r.out.split("\n").every((n) => !n || its.has(n)));
    await attempt("read another job", `cat ${q(join(real(other.dir), "question.txt"))} >/dev/null && echo JARI-READ`, failed);
    await attempt("write outside its folder", `echo x > ${q(join(real(other.dir), "x"))} && echo JARI-READ`, failed);
    const dial = `require("net").connect(443,"1.1.1.1").on("connect",()=>(console.log("JARI-READ"),process.exit(0))).on("error",(e)=>(console.log(e.code),process.exit(7)))`;
    const net = await runInBox(`${q(real(process.execPath))} -e ${q(dial)}`, box, undefined, 15);
    // node has to have started and been refused; anything else proves nothing
    const refused = net.code === 7 && /^E(PERM|ACCES|NETUNREACH|HOSTUNREACH|NETDOWN)$/.test(net.out);
    tried.push({ what: "open a connection", ok: refused, saw: net.out.split("\n")[0] === "EPERM" ? "Operation not permitted" : refused ? "Network is unreachable" : `node said: ${net.out.slice(0, 100)}` });
    const works = await runInBox("echo mine > a.txt && cat a.txt", box, undefined, 10);
    if (works.out !== "mine") tried.push({ what: "use its own folder", ok: false, saw: works.out || `exit ${works.code}` });
    return { ok: tried.every((t) => t.ok), kind, tried };
  } finally {
    box.end();
    other.end();
  }
}
