#!/usr/bin/env node
/** pumasi-agent: start the agent server (PORT, default 8787). Keys come from the environment / repo .env. */
import { startServer } from "./server.js";

const s = await startServer({ budget: process.env.PUMASI_BUDGET });
const stop = async () => {
  await s.close();
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
