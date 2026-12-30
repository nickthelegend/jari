/** The Runner's container starts this, and only this (deploy/runner.Dockerfile). */
import { chmodSync, rmSync } from "node:fs";
import { ready } from "./box.js";
import { serve } from "./serve.js";

const at = process.argv[2];
if (!at?.startsWith("/")) throw new Error("runner <socket file>");
const s = await ready();
if (!s.ok) {
  console.error(`The Runner doesn't start: ${s.why}`);
  process.exit(1);
}
rmSync(at, { force: true });
const server = serve().listen(at, () => {
  chmodSync(at, 0o600);
  console.log(`The Runner waits at ${at}, with ${s.with.join(" and ")}`);
});
for (const sig of ["SIGTERM", "SIGINT"] as const)
  process.once(sig, () => {
    server.closeAllConnections();
    server.close(() => process.exit(0));
  });
