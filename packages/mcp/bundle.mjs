/**
 * Makes jari.mjs, the one file that anybody's agent downloads from the page, and SKILL.md, which tells it how. Built from
 * the sources of this repository, so the same commit gives the same bytes: `pnpm bundle` prints their SHA-256.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
export const SITE = "https://jari-stellar.vercel.app";

export async function bundle(site = SITE) {
  const src = (p) => join(ROOT, "packages", p);
  const made = await build({
    absWorkingDir: ROOT,
    entryPoints: [src("mcp/src/one-file.ts")],
    // from the sources, so nothing has to be built before it
    alias: {
      "@jari/sdk": src("sdk/src/index.ts"),
      "@jari/node/files": src("node/src/files.ts"),
      "@jari/cli/buyer": src("cli/src/buyer.ts"),
      "@jari/cli/skill": src("cli/src/skill.ts"),
      "@jari/cli/tools": src("cli/src/tools.ts"),
      "@jari/cli/work": src("cli/src/work.ts"),
    },
    bundle: true,
    write: false,
    platform: "node",
    target: "node22",
    format: "esm",
    minifySyntax: true,
    minifyWhitespace: true,
    legalComments: "eof",
    banner: { js: `#!/usr/bin/env node\n// Jari, MIT, Copyright (c) 2026 Nivesh Gajengi. Source: https://github.com/nickthelegend/jari\nimport { createRequire as jariRequire } from "node:module"; const require = jariRequire(import.meta.url);` },
    logLevel: "error",
  });
  const file = Buffer.from(made.outputFiles[0].contents);
  const dir = mkdtempSync(join(tmpdir(), "jari-bundle-"));
  try {
    const path = join(dir, "jari.mjs");
    writeFileSync(path, file);
    // the file writes its own instructions, so the number in them is its own
    const skill = execFileSync(process.execPath, [path, "skill", site], { encoding: "utf8", env: { PATH: process.env.PATH, JARI_LOCAL_DIR: dir } });
    return { file, sha256: createHash("sha256").update(file).digest("hex"), skill };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const out = resolve(process.argv[2] ?? join(ROOT, "packages/mcp/dist/page"));
  const { file, sha256, skill } = await bundle(process.argv[3]);
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, "jari.mjs"), file);
  writeFileSync(join(out, "SKILL.md"), skill);
  console.log(`${sha256}  ${join(out, "jari.mjs")}  ${Math.round(file.length / 1000)} KB`);
}
