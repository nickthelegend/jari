/**
 * Creates (if missing) and Friendbot-funds the stellar CLI identities Pumasi's
 * scripts use, and prints their public keys only.
 *
 *   pnpm identities
 */
import { execFileSync } from "node:child_process";
import { IDENTITIES, publicKeyOf } from "./lib.ts";

const env = { ...process.env, STELLAR_NO_UPDATE_CHECK: "1" };
for (const name of Object.values(IDENTITIES)) {
  let pk: string | null = null;
  try {
    pk = publicKeyOf(name);
  } catch {
    execFileSync("stellar", ["keys", "generate", name, "--network", "testnet", "--fund"], { stdio: ["ignore", "ignore", "ignore"], env });
    pk = publicKeyOf(name);
  }
  const res = await fetch(`https://horizon-testnet.stellar.org/accounts/${pk}`);
  if (res.status === 404) {
    const fb = await fetch(`https://friendbot.stellar.org/?addr=${pk}`);
    if (!fb.ok) throw new Error(`Friendbot refused ${name} (${pk}): HTTP ${fb.status}`);
  }
  console.log(`${name.padEnd(16)} ${pk}`);
}
