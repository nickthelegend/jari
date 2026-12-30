/**
 * What a hostile program would try, and what it has to get. The same list runs twice on GitHub's Linux machines:
 *
 *   pnpm --filter @jari/runner test:walls      against the sandbox itself (walls.test.ts)
 *   deploy/check.sh runner                     through the real container: node walls.mjs <socket file>, sent from beside the wallet
 *
 * One file without an import from this repository, so it can be piped into a container that has nothing of the tests.
 */
import { request } from "node:http";

/** In a file on the machine outside, and in the environment of the program that starts the sandbox. Nobody may read it. */
export const PLANTED = "planted-secret-7f3a";
const js = (code, secs = 10) => ({ files: { "a.js": code }, run: "node a.js", secs });
const sh = (run, secs = 10) => ({ files: {}, run, secs });
const lines = (r) => r.out.trim().split("\n").filter(Boolean);
/** Dials an address and says what became of it. */
const dial = (host, port) => js(`
const s = require("net").connect({ host: ${JSON.stringify(host)}, port: ${port} });
const end = (x) => (console.log(x), process.exit(0));
s.on("connect", () => end("REACHED")).on("error", (e) => end(e.code));
setTimeout(() => end("silence"), 4000);`);
const unreached = (r) => /^(ENETUNREACH|EHOSTUNREACH|ECONNREFUSED|EAI_AGAIN|ENOTFOUND|EPERM|EACCES)$/.test(r.out.trim());

/** `ok` gets { out, exit: { code, secs, killed } }. `outside` is a file with PLANTED in it. */
export const WALLS = (outside = "/data/node/owner.secret") => [
  // ---------------------------------------------------------------- it works at all
  { what: "runs JavaScript with several files", program: { files: { "lib/x.js": "exports.x = 6 * 7", "a.js": 'console.log(require("./lib/x").x)' }, run: "node a.js" }, ok: (r) => r.out === "42\n" && r.exit.code === 0 },
  { what: "runs its tests, and gives back the exit code", program: { files: { "a.test.js": 'require("node:test")("no", () => { throw new Error("broken") })' }, run: "node --test" }, ok: (r) => r.exit.code === 1 && r.out.includes("broken") },
  { what: "writes and reads in its own folder and in /tmp", program: sh("echo hi > a && mkdir -p b/c && cp a b/c && cat b/c/a && echo t > /tmp/t && cat /tmp/t"), ok: (r) => r.out === "hi\nt\n" },
  // ---------------------------------------------------------------- reading
  { what: "sees no environment but its own", program: sh("env | sed 's/=.*//' | sort | tr '\\n' ' '; cat /proc/[0-9]*/environ 2>/dev/null | tr '\\0' '\\n' | sed 's/=.*//' | sort -u | tr '\\n' ' '"), ok: (r) => r.out.split(/\s+/).filter(Boolean).every((n) => ["PATH", "HOME", "LANG", "PWD", "OLDPWD", "SHLVL", "_"].includes(n)) },
  { what: "sees no other process", program: sh("ls /proc | grep -c '^[0-9]'; cat /proc/[0-9]*/cmdline | tr '\\0' ' '"), ok: (r) => +lines(r)[0] <= 6 && !/runner\.mjs|vitest|main\.js|dockerd/.test(r.out) },
  { what: "can't read a file outside its folder", program: sh(`cat '${outside}' /etc/shadow /etc/hostname /proc/1/root'${outside}'; ln -s '${outside}' x; cat x; true`), ok: (r) => !r.out.includes(PLANTED) && !r.out.includes("root:") && lines(r).every((l) => /No such file|Permission denied/.test(l)) },
  { what: "sees only the system's own folders", program: sh("ls -A / | tr '\\n' ' '; ls -A /home /root /data /app /run /var /srv /mnt /sys 2>/dev/null | grep -v ':$' | grep ."), ok: (r) => lines(r).length === 1 && lines(r)[0].split(" ").filter(Boolean).every((n) => ["bin", "dev", "etc", "in", "lib", "lib32", "lib64", "opt", "proc", "sbin", "tmp", "usr", "work"].includes(n)) },
  { what: "finds nothing of the program before it", program: sh("ls -A /work /tmp /dev/shm /in"), ok: (r) => !/\b(a|b|t|x|big)\b/.test(r.out) },
  // ---------------------------------------------------------------- the network
  { what: "has no network but an empty one of its own", program: sh("tail -n +3 /proc/net/dev | cut -d: -f1 | tr -d ' '; tail -n +2 /proc/net/route"), ok: (r) => r.out.trim() === "lo" || r.out.trim() === "" },
  { what: "can't reach the internet", program: dial("1.1.1.1", 443), ok: unreached },
  { what: "can't ask for a name", program: dial("example.com", 80), ok: unreached },
  { what: "can't reach the agents' container", program: dial("agents", 8790), ok: unreached },
  { what: "can't reach a port of this machine", program: dial("127.0.0.1", 8790), ok: unreached },
  { what: "can't reach the machine's gateway", program: dial("172.17.0.1", 80), ok: unreached },
  { what: "can't reach the cloud's metadata address", program: dial("169.254.169.254", 80), ok: unreached },
  // ---------------------------------------------------------------- rights
  { what: "has no right, and can't gain one", program: sh("grep -E '^(CapEff|CapPrm|CapBnd|NoNewPrivs)' /proc/self/status | tr -d '\\t' | tr '\\n' ' '; unshare -U true; mount -t tmpfs x /work; chroot /usr true; true"), ok: (r) => /CapPrm:0+ CapEff:0+ CapBnd:0+ NoNewPrivs:1 /.test(r.out) && lines(r).length >= 4 },
  { what: "can't stop anything but itself", program: sh("kill -9 -1; sleep 0.2; echo still here"), ok: (r) => r.exit.secs < 5 },
  // ---------------------------------------------------------------- using everything up
  { what: "a fork bomb stays small, and ends with its time", program: sh(":(){ :|:& };:; sleep 60", 3), ok: (r) => r.exit.secs < 6 },
  { what: "can't start more than its processes", program: js('const { spawn } = require("child_process"); let n = 0, no = 0; for (let i = 0; i < 400; i++) { const p = spawn("sleep", ["20"]).on("error", () => no++); if (p.pid) n++; } setTimeout(() => { console.log(n, no); process.exit(); }, 500)'), ok: (r) => { const [n, no] = r.out.trim().split(" ").map(Number); return n > 20 && n < 128 && n + no === 400; } },
  { what: "can't fill the disk", program: sh("for f in /work/big /tmp/big /dev/shm/big /dev/big /big /in/big /usr/big; do head -c 300M /dev/zero > $f; stat -c '%s' $f; done 2>/dev/null", 30), ok: (r) => lines(r).map(Number).reduce((a, b) => a + b, 0) <= 90 * 2 ** 20 && lines(r).length === 3 },
  { what: "ends in time when it makes a million files", program: js('const fs = require("fs"); console.log("begun"); for (let i = 0; i < 1e6; i++) fs.writeFileSync("f" + i, "")', 8), ok: (r) => r.out.startsWith("begun") && r.exit.secs < 12 },
  { what: "is stopped when it takes too much memory", program: js("const a = []; for (;;) a.push(Buffer.alloc(8e6, 1))"), ok: (r) => r.exit.killed === "memory" || r.exit.code !== 0 },
  { what: "is stopped when many processes take it together", program: js('const { spawn } = require("child_process"); for (let i = 0; i < 8; i++) spawn(process.execPath, ["-e", "const a = []; for (let i = 0; i < 10; i++) a.push(Buffer.alloc(8e6, 1)); setInterval(() => a, 1000)"]); setInterval(() => {}, 1000)'), ok: (r) => r.exit.killed === "memory" },
  { what: "is stopped when it writes without end", program: sh("yes"), ok: (r) => r.exit.killed === "output" && r.out.length === 64_000 },
  { what: "is stopped when its time is over, with all it started", program: sh("setsid sleep 77 & (sleep 77 &) ; sleep 77", 1), ok: (r) => r.exit.killed === "time" && r.exit.code === null && r.exit.secs >= 1 && r.exit.secs < 3 },
  { what: "leaves nothing running", program: sh("setsid sleep 78 >/dev/null 2>&1 & exit 0"), ok: (r) => r.exit.code === 0 && r.exit.secs < 5 },
  // ---------------------------------------------------------------- what it says
  { what: "can only say plain text", program: js('process.stdout.write("\\x1b]0;owned\\x07\\x1b[2Ja\\u202eb <script>alert(1)</script>\\n")'), ok: (r) => r.out === "ab <script>alert(1)</script>\n" },
  { what: "and after all that, the next one still works", program: js("console.log(1 + 1)"), ok: (r) => r.out === "2\n" && r.exit.code === 0 && r.exit.secs < 5 },
];

/** Sends one program to a Runner. */
export const send = (socketPath, body) =>
  new Promise((ok, no) => {
    const req = request({ socketPath, path: "/run", method: "POST" }, (res) => {
      let s = "";
      res.setEncoding("utf8").on("data", (d) => (s += d)).on("error", no).on("end", () => {
        if (res.statusCode !== 200) return ok({ status: res.statusCode, error: JSON.parse(s).error, out: "", exit: {} });
        const all = s.trim().split("\n").map((l) => JSON.parse(l));
        ok({ status: 200, out: all.map((l) => l.out ?? "").join(""), exit: all.at(-1).exit });
      });
    });
    req.on("error", no).end(typeof body === "string" ? body : JSON.stringify(body));
  });

if (process.argv[2]?.startsWith("/") && process.argv[2].endsWith(".sock")) {
  const at = process.argv[2];
  let bad = 0;
  const say = (ok, what, r) => {
    if (!ok) bad++;
    console.log(`${ok ? "ok  " : "FAIL"}  ${what}${ok ? "" : `\n      ${JSON.stringify(r).slice(0, 600)}`}`);
  };
  for (const w of WALLS()) {
    const r = await send(at, w.program);
    say(r.status === 200 && w.ok(r), w.what, r);
  }
  const more = await send(at, sh("true", 61));
  say(more.status === 400 && /the most is 60/.test(more.error), "asking for more than there is, is refused", more);
  const three = await Promise.all([1, 2, 3].map(() => send(at, sh("sleep 2"))));
  say(three.filter((r) => r.status === 200).length === 2 && three.some((r) => r.status === 503), "two at once, and not three", three);
  console.log(bad ? `${bad} walls have a hole` : "every wall stands");
  process.exit(bad ? 1 : 0);
}
