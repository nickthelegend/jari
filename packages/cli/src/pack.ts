/**
 * A folder of this computer, as files for the Runner. They go to a stranger's computer, so only what git tracks is taken (or,
 * without git, what isn't hidden), nothing outside the folder, and nothing at all if one of them looks like it holds a key.
 */
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { basename, join, relative, resolve, sep } from "node:path";
import { NotRun, RUNS, type RunLimits } from "@jari/sdk";

const SKIP = new Set(["node_modules", "dist", "build", "target", "__pycache__", "venv"]);
const LOCKS = /^(package-lock\.json|pnpm-lock\.yaml|yarn\.lock|Cargo\.lock|poetry\.lock)$/;
const SECRET_NAME = /(^|\.)(pem|key|p12|pfx|jks|keystore|secret|secrets)$|^(id_(rsa|dsa|ecdsa|ed25519)|credentials(\.json)?|secrets?\.\w+)$/i;
const SECRET_TEXT: [RegExp, string][] = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, "a private key"],
  [/\bS[A-Z2-7]{55}\b/, "a Stellar secret key"],
  [/\b(sk-[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{30,}|github_pat_\w{30,}|xox[abprs]-[A-Za-z0-9-]{20,}|AKIA[A-Z0-9]{16}|AIza[A-Za-z0-9_-]{35})/, "an API key"],
];

export interface Packed {
  files: Record<string, string>;
  /** Names that stayed here, and why. */
  left: string[];
}
/** What in a file looks like a key, if anything does. The key itself is never said. */
export const secretIn = (name: string, text: string) => (SECRET_NAME.test(basename(name)) ? "a file for keys" : (SECRET_TEXT.find(([r]) => r.test(text))?.[1] ?? null));

function names(dir: string): string[] {
  try {
    const out = execFileSync("git", ["-C", dir, "ls-files", "-z", "--cached"], { encoding: "utf8", maxBuffer: 1 << 26, stdio: ["ignore", "pipe", "ignore"] });
    const all = out.split("\0").filter(Boolean);
    if (all.length) return all;
  } catch {
    /* no git here */
  }
  const all: string[] = [];
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (e.name.startsWith(".") || SKIP.has(e.name)) continue;
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else all.push(relative(dir, p).split(sep).join("/"));
      if (all.length > 20_000) throw new NotRun(`There are more than 20,000 files in ${dir}. Name a smaller folder.`);
    }
  };
  walk(dir);
  return all;
}

/** `only`: names of files or folders inside it. */
export function pack(folder: string, only?: string[], max: RunLimits = RUNS): Packed {
  const dir = resolve(folder);
  if (!existsSync(dir) || !statSync(dir).isDirectory()) throw new NotRun(`There is no folder ${dir}.`);
  const root = realpathSync(dir);
  const wanted = only?.map((o) => o.replace(/^\.\//, "").replace(/\/+$/, ""));
  const files: Record<string, string> = {};
  const left: string[] = [];
  const secret: string[] = [];
  let chars = 0;
  for (const name of names(root).sort()) {
    if (wanted && !wanted.some((w) => name === w || name.startsWith(`${w}/`))) continue;
    const at = join(root, name);
    const hidden = name.split("/").some((p) => p.startsWith("."));
    if (hidden) left.push(`${name}: hidden`);
    else if (LOCKS.test(basename(name))) left.push(`${name}: a lock file, and there is no internet to install from`);
    else if (!lstatSync(at, { throwIfNoEntry: false })?.isFile() || !realpathSync(at).startsWith(root + sep)) left.push(`${name}: a link, or gone`);
    else {
      const raw = readFileSync(at);
      if (raw.includes(0)) {
        left.push(`${name}: not text`);
        continue;
      }
      const text = raw.toString("utf8");
      const why = secretIn(name, text);
      if (why) secret.push(`${name} (${why})`);
      files[name] = text;
      chars += text.length;
    }
  }
  if (secret.length) throw new NotRun(`Nothing was sent: ${secret.slice(0, 5).join(", ")} ${secret.length === 1 ? "looks" : "look"} like it holds a secret, and a program goes to somebody else's computer. Name only the files it needs.`);
  const n = Object.keys(files).length;
  if (!n) throw new NotRun(wanted ? `There is no ${wanted.join(" or ")} in ${dir}.` : `There is nothing to send in ${dir}.`);
  if (n > max.files || chars > max.chars) {
    const big = Object.entries(files).sort((a, b) => b[1].length - a[1].length).slice(0, 3).map(([k, v]) => `${k} (${v.length.toLocaleString("en-US")})`);
    throw new NotRun(`That is ${n.toLocaleString("en-US")} files with ${chars.toLocaleString("en-US")} characters, and the most is ${max.files} with ${max.chars.toLocaleString("en-US")}. Name only the files it needs. The biggest: ${big.join(", ")}.`);
  }
  return { files, left };
}
