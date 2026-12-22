/**
 * pnpm start: the whole product with one command and no key.
 *
 * Builds the workspace packages, starts the agent server (with the keyless
 * workers Quill and Smudge) and the web app on free ports, and prints one URL.
 * Ctrl-C stops both.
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

function run(name: string, args: string[], cwd: string, env: Record<string, string>, show: (line: string) => boolean) {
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
    void stop(1);
  });
  children.push({ name, proc });
}

async function waitFor(url: string, what: string, secs = 60) {
  for (let i = 0; i < secs * 2 && !stopping; i++) {
    try {
      if ((await fetch(url)).ok) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  if (!stopping) throw new Error(`${what} did not answer on ${url} in ${secs} s`);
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
try {
  console.log("Starting the agent server and the two keyless workers…");
  run("The agent server", ["--env-file-if-exists=.env", "packages/agent/dist/main.js"], ROOT, { PORT: String(api) }, () => true);
  run("The web app", ["node_modules/vite/bin/vite.js", "--port", String(web), "--strictPort"], `${ROOT}packages/web`, { VITE_PUMASI_API: apiUrl }, (l) => /error/i.test(l));
  await Promise.all([waitFor(`${apiUrl}/api/workers`, "the agent server", 300), waitFor(webUrl, "the web app")]);
  const h: any = await (await fetch(`${apiUrl}/api/health`)).json();
  console.log(`
  Pumasi is running:  ${webUrl}

  Hire a worker, no key needed:  ${webUrl}/app
  Run a solver, no key needed:   ${webUrl}/solvers
  Ava, the Claude buyer agent:   ${h.anthropic === "ready" ? "ready" : "Setup required (ANTHROPIC_API_KEY); everything else works without it"}

  Ctrl-C stops everything.
`);
} catch (e) {
  if (!stopping) console.error(`\n${(e as Error).message}`);
  await stop(1);
}
