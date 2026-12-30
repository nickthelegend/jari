/**
 * Where a program for the Runner goes. Strangers' programs go through a socket file into a container of their own
 * (deploy/compose.yaml, JARI_RUNNER=1), and nowhere else: never onto the computer that holds the owner's wallet. Without that
 * container the Runner works for this computer itself only, in the same sandbox as the other agents' jobs.
 */
import { request, type IncomingMessage } from "node:http";
import { StringDecoder } from "node:string_decoder";
import { hasBubblewrap, layOut, run as inBubblewrap, watch, type Health, type Line } from "@jari/runner";
import { RUNS, type Exit, type Program, type RunLimits } from "@jari/sdk";
import { Refused } from "./channels.js";
import { Pipe } from "./pipe.js";
import { boxEnv, boxed, maxProcesses, sandbox } from "./sandbox.js";

const DOOR = "/run/jari/runner.sock";
/** 1: the container's socket. A path: that socket. Nothing or 0: strangers' programs don't run here. */
function door(said = process.env.JARI_RUNNER ?? ""): string | null {
  if (said === "" || said === "0") return null;
  if (said === "1") return DOOR;
  if (said.startsWith("/")) return said;
  throw new Error(`JARI_RUNNER is 1, 0 or the path of the Runner's socket. It is "${said.slice(0, 80)}"`);
}
type Step = { begun: true } | { out: string } | { exit: Exit };

export class Runner {
  private health: { ok: boolean; why?: string; with?: string[] } = { ok: false, why: "Its container hasn't answered yet" };
  constructor(
    private readonly socket = door(),
    /** A server for strangers runs no program beside its wallet, whoever asks. */
    private readonly serves = process.env.JARI_BEHIND_PROXY === "1",
    readonly limits: RunLimits = RUNS,
  ) {}
  /** false: a server for strangers on which it isn't switched on. It isn't shown there at all. */
  get possible() {
    return Boolean(this.socket) || !this.serves;
  }
  get with(): string[] {
    return this.socket ? (this.health.with ?? []) : [`Node ${process.versions.node}`];
  }
  /** `here`: the one who asks sits at this computer. */
  state(here: boolean): { state: "online" | "offline"; reason?: string } {
    if (this.socket) return this.health.ok ? { state: "online" } : { state: "offline", reason: this.health.why ?? "Its container is off" };
    if (!this.possible) return { state: "offline", reason: "Its owner hasn't switched it on" };
    if (!here) return { state: "offline", reason: "It runs programs for its own computer only" };
    const { kind, why } = sandbox();
    return kind ? { state: "online" } : { state: "offline", reason: `This computer has no sandbox: ${why}` };
  }
  async look() {
    if (!this.socket) return;
    this.health = await new Promise<Health>((ok, no) => {
      const req = request({ socketPath: this.socket!, path: "/health", timeout: 5000 }, (res) => {
        let s = "";
        res.setEncoding("utf8").on("data", (d) => (s += d)).on("end", () => ok(JSON.parse(s) as Health)).on("error", no);
      });
      req.on("timeout", () => req.destroy(new Error("no answer"))).on("error", no).end();
    }).catch(() => ({ ok: false, why: "Its container is off", running: 0 }));
  }

  async *run(p: Program, signal: AbortSignal): AsyncGenerator<Step> {
    if (this.socket) return yield* this.through(this.socket, p, signal);
    if (!this.possible) throw new Error("Strangers' programs run in a container of their own only.");
    const pipe = new Pipe<Step>();
    const cut = new AbortController();
    const quit = () => cut.abort();
    signal.addEventListener("abort", quit, { once: true });
    if (signal.aborted) quit();
    const out = (t: string) => pipe.push({ out: t });
    const work = hasBubblewrap() ? inBubblewrap(p, out, cut.signal, this.limits) : this.onMac(p, out, cut.signal);
    work.then((exit) => (pipe.push({ exit }), pipe.end()), (e) => pipe.end(e));
    try {
      yield { begun: true };
      yield* pipe;
    } finally {
      signal.removeEventListener("abort", quit);
      cut.abort();
      await work.catch(() => {});
    }
  }
  /** This computer's own programs on a Mac. Its sandbox has no limits of its own, so it isn't enough for strangers. */
  private async onMac(p: Program, out: (t: string) => void, signal: AbortSignal): Promise<Exit> {
    const at = layOut(p);
    try {
      const w = boxed("/bin/bash", ["-c", `ulimit -c 0; ulimit -u ${maxProcesses()}; ulimit -f ${this.limits.diskMb * 1024}; exec /bin/bash -c "$1"`, "job", p.run], { dir: at.files });
      return await watch({ ...w, cwd: at.files, env: boxEnv(at.files) }, p.secs, this.limits, out, signal);
    } finally {
      at.end();
    }
  }
  private async *through(socketPath: string, p: Program, signal: AbortSignal): AsyncGenerator<Step> {
    const req = request({ socketPath, path: "/run", method: "POST" });
    const quit = () => req.destroy(new Error("stopped"));
    signal.addEventListener("abort", quit, { once: true });
    try {
      if (signal.aborted) return;
      const res = await new Promise<IncomingMessage>((ok, no) => req.once("response", ok).on("error", no).end(JSON.stringify(p))).catch(() => null);
      if (signal.aborted) return;
      if (!res) throw new Refused("offline", "The Runner's container is off. Nothing was paid.", 503);
      const chars = new StringDecoder("utf8");
      let buf = "";
      if (res.statusCode === 200) yield { begun: true };
      try {
        for await (const b of res) {
          buf += chars.write(b as Buffer);
          for (let i = buf.indexOf("\n"); res.statusCode === 200 && i >= 0; i = buf.indexOf("\n")) {
            const l = JSON.parse(buf.slice(0, i)) as Line;
            buf = buf.slice(i + 1);
            yield l;
            if ("exit" in l) return;
          }
        }
      } catch (e) {
        if (signal.aborted) return;
        throw e;
      }
      if (signal.aborted) return;
      throw new Error(res.statusCode === 200 ? "The Runner's container stopped in the middle." : ((JSON.parse(buf) as { error?: string }).error ?? `The Runner answered HTTP ${res.statusCode}.`));
    } finally {
      signal.removeEventListener("abort", quit);
      req.destroy();
    }
  }
}
