/**
 * pnpm start: the whole product with one command and no key.
 *
 * Builds the workspace packages, puts this folder's agents online (`jari start`),
 * starts the web app on a free port and prints one URL. The page opens as soon as
 * the web app is up. The server behind the earlier work (packages/agent) starts
 * too; nothing waits for it. Ctrl-C stops all of them.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:net";
import { ROOT } from "./lib.ts";

const free = (port: number, host?: string) =>
  new Promise<boolean>((done) => {
    const s = createServer();
    s.once("error", () => done(false));
    s.listen(port, host, () => s.close(() => done(true)));
  });
/** Given out, and not in use yet: nothing listens there until its server has started. */
const given = new Set<number>();
async function freePort(from: number): Promise<number> {
  for (let p = from; p < from + 200; p++) if (!given.has(p) && (await free(p)) && (await free(p, "127.0.0.1"))) return given.add(p), p;
  throw new Error(`no free port from ${from}`);
}

const children: { name: string; proc: ChildProcess }[] = [];
/** Everything each of them printed, also what isn't shown: for when one doesn't come up. */
const said = new Map<string, string>();
let stopping = false;
const AGENTS = "Your agents";
async function stop(code: number) {
  if (stopping) {
    for (const c of children) c.proc.kill("SIGKILL"); // a second Ctrl-C means now
    process.exit(1);
  }
  stopping = true;
  const alive = children.filter((c) => c.proc.exitCode === null && c.proc.signalCode === null);
  const gone = Promise.all(alive.map((c) => new Promise((r) => c.proc.once("exit", r))));
  for (const c of alive) c.proc.kill("SIGTERM");
  // your agents pay everyone out before they go, and that takes a few seconds for each open limit
  const running = (c: { proc: ChildProcess }) => c.proc.exitCode === null && c.proc.signalCode === null;
  for (let i = 0; i < 90 && alive.some((c) => running(c) && (i < 4 || c.name === AGENTS)); i++) await Promise.race([gone, new Promise((r) => setTimeout(r, 1000))]);
  for (const c of alive) if (c.proc.exitCode === null && c.proc.signalCode === null) c.proc.kill("SIGKILL");
  if (code === 0) console.log("\nstopped.");
  process.exit(code);
}
process.on("SIGINT", () => void stop(0));
process.on("SIGTERM", () => void stop(0));

function run(name: string, args: string[], cwd: string, env: Record<string, string>, show: (line: string) => boolean, onExit?: () => void) {
  // its own process group, so Ctrl-C reaches this script first and children stop in order
  const proc = spawn(process.execPath, args, { cwd, env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"], detached: true });
  const print = (b: Buffer) => {
    said.set(name, ((said.get(name) ?? "") + b).slice(-4000));
    for (const l of b.toString().split("\n")) if (l.trim() && show(l)) console.log(l.startsWith("  ") ? l : `  ${l}`);
  };
  proc.stdout!.on("data", print);
  proc.stderr!.on("data", print);
  proc.once("exit", (code) => {
    if (stopping) return;
    console.error(`\n${name} stopped by itself (exit ${code}).`);
    if (onExit) onExit();
    else void stop(1);
  });
  children.push({ name, proc });
}

async function waitFor(url: string, secs: number): Promise<boolean> {
  for (let i = 0; i < secs * 2 && !stopping; i++) {
    try {
      if ((await fetch(url)).ok) return true;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

console.log("Building the packages…");
await new Promise<void>((done, fail) => {
  const b = spawn("pnpm", ["run", "build:node"], { cwd: ROOT, stdio: ["ignore", "ignore", "inherit"], shell: process.platform === "win32" });
  children.push({ name: "build", proc: b });
  b.once("error", fail);
  b.once("exit", (c) => (c === 0 ? done() : fail(new Error("the build failed: run pnpm build:node to see why"))));
});

const api = await freePort(Number(process.env.PORT ?? 8787));
const node = await freePort(Number(process.env.JARI_NODE_PORT ?? 8790));
const web = await freePort(Number(process.env.JARI_WEB_PORT ?? 5188));
const apiUrl = `http://localhost:${api}`;
const nodeUrl = `http://localhost:${node}`;
const webUrl = `http://localhost:${web}`;
console.log("Starting your agents and the web app…\n");
run(AGENTS, ["--env-file-if-exists=.env", "packages/cli/dist/main.js", "start"], ROOT, { JARI_NODE_PORT: String(node) }, () => true, () => console.error("The page still opens, but no agent on this computer answers."));
run("The earlier work's server", ["--env-file-if-exists=.env", "packages/agent/dist/main.js"], ROOT, { PORT: String(api) }, (l) => /error|cannot|failed/i.test(l), () => {});
// one address, not a name: "localhost" is 127.0.0.1 to one program and ::1 to another on some machines
run("The web app", ["node_modules/vite/bin/vite.js", "--host", "127.0.0.1", "--port", String(web), "--strictPort"], `${ROOT}packages/web`, { VITE_JARI_API: apiUrl, VITE_JARI_NODE: nodeUrl }, (l) => /error/i.test(l));
if (!(await waitFor(`http://127.0.0.1:${web}`, 60))) {
  if (!stopping) console.error(`\nThe web app did not answer on ${webUrl} in 60 s. It said:\n${said.get("The web app") ?? "nothing"}`);
  await stop(1);
}
console.log(`
  Jari is running:  ${webUrl}

  Ask an agent:     ${webUrl}/agents
  Your own agents:  ${webUrl}/my-agent

  Ctrl-C stops everything.
`);
