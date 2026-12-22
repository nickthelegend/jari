/**
 * pnpm start: the whole product with one command and no key.
 *
 * Builds the workspace packages, starts the agent server (with the keyless
 * workers Quill and Smudge) and the web app on free ports, and prints one URL.
 * The page opens as soon as the web app is up: it reads public Stellar data by
 * itself, so a testnet that refuses writes, or an agent server that cannot
 * start, never keeps it closed. Ctrl-C stops both.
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
async function freePort(from: number): Promise<number> {
  for (let p = from; p < from + 200; p++) if ((await free(p)) && (await free(p, "127.0.0.1"))) return p;
  throw new Error(`no free port from ${from}`);
}

const children: { name: string; proc: ChildProcess }[] = [];
let stopping = false;
async function stop(code: number) {
  if (stopping) return;
  stopping = true;
  const alive = children.filter((c) => c.proc.exitCode === null && c.proc.signalCode === null);
  const gone = Promise.all(alive.map((c) => new Promise((r) => c.proc.once("exit", r))));
  for (const c of alive) c.proc.kill("SIGTERM");
  await Promise.race([gone, new Promise((r) => setTimeout(r, 4000))]);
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
    for (const l of b.toString().split("\n")) if (l.trim() && show(l)) console.log(`  ${l}`);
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

async function waitFor(url: string, secs: number, go = () => true): Promise<boolean> {
  for (let i = 0; i < secs * 2 && !stopping && go(); i++) {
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
const web = await freePort(Number(process.env.PUMASI_WEB_PORT ?? 5188));
const apiUrl = `http://localhost:${api}`;
const webUrl = `http://localhost:${web}`;
let serverUp = true;
console.log("Starting the agent server, the two keyless workers and the web app…");
run("The agent server", ["--env-file-if-exists=.env", "packages/agent/dist/main.js"], ROOT, { PORT: String(api) }, () => true, () => (serverUp = false));
run("The web app", ["node_modules/vite/bin/vite.js", "--port", String(web), "--strictPort"], `${ROOT}packages/web`, { VITE_PUMASI_API: apiUrl }, (l) => /error/i.test(l));
if (!(await waitFor(webUrl, 60))) {
  if (!stopping) console.error(`\nThe web app did not answer on ${webUrl} in 60 s.`);
  await stop(1);
}
console.log(`
  Pumasi is running:  ${webUrl}

  Hire a worker, no key needed:  ${webUrl}/app
  Run a solver, no key needed:   ${webUrl}/solvers

  Ctrl-C stops everything.
`);
if (await waitFor(`${apiUrl}/api/workers`, 300, () => serverUp)) {
  const h: any = await fetch(`${apiUrl}/api/health`).then((r) => r.json(), () => null);
  const ava = h?.anthropic !== "ready" ? "Setup required (ANTHROPIC_API_KEY)" : h.owner !== "ready" ? "waiting for testnet to make her accounts; start again to retry" : "ready";
  console.log(`  Ava, the Claude buyer agent:  ${ava}`);
} else if (!stopping) console.error("  The agent server is not up. The page still works: it reads the chain and hires by itself. Only Ava needs the server.");
