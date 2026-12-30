import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { SITE, bundle } from "../mcp/bundle.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));

/**
 * virtual:jari-runs — the committed recorded runs (runs/*.json), the Horizon
 * quote files they reference (runs/quotes/*.json, raw text so the browser can
 * re-hash them), the small content-addressed files in runs/content (job specs,
 * delivered results, verifier reports; <= 8 KB each) and deployments/testnet.json,
 * bundled at build time. Each run carries the sha256 of its file as committed.
 */
function jariRuns(): Plugin {
  const id = "virtual:jari-runs";
  return {
    name: "jari-runs",
    resolveId: (s) => (s === id ? "\0" + id : null),
    load(s) {
      if (s !== "\0" + id) return null;
      const runs = readdirSync(`${ROOT}runs`)
        .filter((f) => f.endsWith(".json"))
        .sort()
        .map((f) => {
          const raw = readFileSync(`${ROOT}runs/${f}`);
          this.addWatchFile(`${ROOT}runs/${f}`);
          return { file: `runs/${f}`, sha256: createHash("sha256").update(raw).digest("hex"), bytes: raw.length, data: JSON.parse(raw.toString("utf8")) };
        });
      const quotes = Object.fromEntries(
        readdirSync(`${ROOT}runs/quotes`)
          .filter((f) => f.endsWith(".json"))
          .map((f) => [f.replace(/\.json$/, ""), readFileSync(`${ROOT}runs/quotes/${f}`, "utf8")]),
      );
      const content = Object.fromEntries(
        readdirSync(`${ROOT}runs/content`)
          .filter((f) => /^[0-9a-f]{64}$/.test(f))
          .map((f) => [f, readFileSync(`${ROOT}runs/content/${f}`)] as const)
          .filter(([, b]) => b.length <= 8192)
          .map(([f, b]) => [f, b.toString("utf8")]),
      );
      const deployment = JSON.parse(readFileSync(`${ROOT}deployments/testnet.json`, "utf8"));
      return `export const runs = ${JSON.stringify(runs)};\nexport const quotes = ${JSON.stringify(quotes)};\nexport const content = ${JSON.stringify(content)};\nexport const deployment = ${JSON.stringify(deployment)};\n`;
    },
  };
}

/** Where the page will live. SITE_URL says it; Vercel says so by itself. */
const site = (process.env.SITE_URL ?? (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "")).replace(/\/$/, "");

/**
 * /SKILL.md and /jari.mjs: what "Give this to your agent" leads to. Both are made from this repository when the page is
 * built, and virtual:jari-one-file has the SHA-256 for the page to show.
 */
function oneFile(): Plugin {
  const id = "virtual:jari-one-file";
  const made = new Map<string, ReturnType<typeof bundle>>();
  const at = (where: string) => made.get(where) ?? made.set(where, bundle(where)).get(where)!;
  return {
    name: "jari-one-file",
    resolveId: (s) => (s === id ? "\0" + id : null),
    async load(s) {
      if (s !== "\0" + id) return null;
      const { sha256, file } = await at(site || SITE);
      return `export const sha256 = ${JSON.stringify(sha256)};\nexport const bytes = ${file.length};\n`;
    },
    async generateBundle() {
      const { file, skill } = await at(site || SITE);
      this.emitFile({ type: "asset", fileName: "jari.mjs", source: file });
      this.emitFile({ type: "asset", fileName: "SKILL.md", source: skill });
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = (req.url ?? "").split("?")[0];
        if (path !== "/jari.mjs" && path !== "/SKILL.md") return next();
        at(`http://${req.headers.host}`).then(({ file, skill }) => {
          res.setHeader("content-type", path === "/SKILL.md" ? "text/markdown; charset=utf-8" : "text/javascript; charset=utf-8");
          res.end(path === "/SKILL.md" ? skill : file);
        }, next);
      });
    },
  };
}

/** Link previews only take a full address for the share card. */
function shareCard(): Plugin {
  return { name: "jari-share-card", transformIndexHtml: (html) => html.replace('content="/art/og-card', () => `content="${site}/art/og-card`) };
}

/** A page on the web says which commit it was built from: <meta name="commit">. */
function builtFrom(): Plugin {
  const commit = process.env.JARI_COMMIT ?? process.env.VERCEL_GIT_COMMIT_SHA ?? "";
  return { name: "jari-commit", transformIndexHtml: () => (/^[0-9a-f]{7,40}$/.test(commit) ? [{ tag: "meta", attrs: { name: "commit", content: commit }, injectTo: "head" }] : []) };
}

export default defineConfig({
  plugins: [react(), jariRuns(), oneFile(), shareCard(), builtFrom()],
  define: { global: "globalThis" },
  resolve: { alias: { buffer: "buffer/" } },
  server: { port: Number(process.env.JARI_WEB_PORT ?? 5188) },
  build: { target: "es2022", chunkSizeWarningLimit: 3000, sourcemap: false },
});
