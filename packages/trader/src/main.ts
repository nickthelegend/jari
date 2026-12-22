#!/usr/bin/env node
/** `jari-trader [name ...]`: runs the trading agents of this folder's owner, all of them by default. */
import { plainSay, start } from "./start.js";

try {
  const t = await start({ names: process.argv.slice(2) });
  plainSay(`${t.agents.join(" and ")} at work for ${t.owner}`);
  for (const s of ["SIGINT", "SIGTERM"] as const) process.on(s, () => void t.stop().then(() => process.exit(0)));
  await t.all;
  process.exit(0);
} catch (e) {
  console.error((e as Error).message);
  process.exit(1);
}
