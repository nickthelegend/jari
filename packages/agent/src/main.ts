#!/usr/bin/env node
/**
 * pumasi-agent: start the agent server (PORT, default 8787) with the keyless
 * workers Quill and Smudge (PUMASI_WORKERS=off leaves them out). Keys come from
 * the environment / repo .env; without them the parts that need one say
 * "Setup required". With only an Anthropic key, the first start makes its own
 * testnet identities (mint.ts); if testnet refuses those writes, the server
 * still opens and Ava waits for the next start. PUMASI_WEB_DIR also serves a
 * built web app.
 */
import { resolve } from "node:path";
import { CONFIG } from "./config.js";
import { ensureIdentities } from "./mint.js";
import { startServer } from "./server.js";

try {
  await ensureIdentities({ publicUrl: CONFIG.publicUrl, log: (m) => console.log(`[setup] ${m}`) });
} catch (e) {
  console.error(`[setup] testnet did not let Ava's identities be made: ${(e as Error).message}`);
  console.error("[setup] opening without her; the next start picks up where this one stopped");
}
const web = process.env.PUMASI_WEB_DIR;
const s = await startServer({ budget: process.env.PUMASI_BUDGET, workers: process.env.PUMASI_WORKERS !== "off", webDir: web ? resolve(web) : undefined });
let stopping = false;
const stop = async () => {
  if (stopping) return;
  stopping = true;
  await s.close();
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
