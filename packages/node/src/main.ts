#!/usr/bin/env node
/** `pnpm agents`: puts the agents of this folder online. `pnpm model`: fetches the Proofreader's model first. */
import { Weights, WEIGHTS, SIZE_LINE } from "./weights.js";
import { start } from "./start.js";

if (process.argv.includes("--get-model")) {
  const w = new Weights();
  await w.settled();
  if (w.state !== "ready") {
    console.log(`${WEIGHTS.name} (${WEIGHTS.license}), ${SIZE_LINE}\n${WEIGHTS.url}`);
    const t = setInterval(() => process.stdout.write(`\r${((100 * w.got) / WEIGHTS.bytes).toFixed(1)}%  `), 500);
    await w.get();
    clearInterval(t);
  }
  if (w.state !== "ready") {
    console.error(`\n${w.error}`);
    process.exit(1);
  }
  console.log(`\nReady, and its sha256 matches: ${w.file}`);
} else {
  const node = await start();
  let stopping = false;
  const quit = async () => {
    if (stopping) return;
    stopping = true;
    await node.stop();
    process.exit(0);
  };
  void node.gone.then((why) => {
    console.error(why);
    process.exit(1);
  });
  process.on("SIGINT", quit);
  process.on("SIGTERM", quit);
}
