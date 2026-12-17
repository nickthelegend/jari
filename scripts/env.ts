/**
 * Writes the gitignored .env the agent server reads: PUMASI_<WHO>_SECRET for
 * every identity, loaded from the stellar CLI keystore. Prints names only.
 *
 *   pnpm env
 */
import { existsSync, readFileSync, writeFileSync, chmodSync } from "node:fs";
import { IDENTITIES, ROOT, identity } from "./lib.ts";

const file = `${ROOT}.env`;
const keep = existsSync(file)
  ? readFileSync(file, "utf8")
      .split("\n")
      .filter((l) => l.trim() && !/^PUMASI_[A-Z0-9]+_SECRET=/.test(l))
  : [];
const lines: string[] = [];
for (const [w, name] of Object.entries(IDENTITIES)) {
  lines.push(`PUMASI_${w.toUpperCase()}_SECRET=${identity(name).secret()}`);
}
writeFileSync(file, [...keep, ...lines].join("\n") + "\n", { mode: 0o600 });
chmodSync(file, 0o600);
console.log(`wrote ${file} (mode 600) with ${lines.map((l) => l.split("=")[0]).join(", ")}`);
