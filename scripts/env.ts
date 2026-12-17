/**
 * Writes the gitignored .env the agent server reads: PUMASI_<WHO>_SECRET for
 * every identity, loaded from the stellar CLI keystore. Prints names only.
 *
 *   pnpm run env      (plain `pnpm env` is pnpm's own Node version manager)
 */
import { existsSync, readFileSync, writeFileSync, chmodSync } from "node:fs";
import { IDENTITIES, ROOT, identity } from "./lib.ts";

/** verSchema -> PUMASI_VER_SCHEMA_SECRET */
const envName = (w: string) => `PUMASI_${w.replace(/([a-z])([A-Z])/g, "$1_$2").toUpperCase()}_SECRET`;

const file = `${ROOT}.env`;
const keep = existsSync(file)
  ? readFileSync(file, "utf8")
      .split("\n")
      .filter((l) => l.trim() && !/^PUMASI_[A-Z0-9_]+_SECRET=/.test(l))
  : [];
const lines: string[] = [];
for (const [w, name] of Object.entries(IDENTITIES)) {
  lines.push(`${envName(w)}=${identity(name).secret()}`);
}
writeFileSync(file, [...keep, ...lines].join("\n") + "\n", { mode: 0o600 });
chmodSync(file, 0o600);
console.log(`wrote ${file} (mode 600) with ${lines.map((l) => l.split("=")[0]).join(", ")}`);
