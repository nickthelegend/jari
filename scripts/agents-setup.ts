/**
 * Phase 3 setup, idempotent: every team-run provider, verifier and the Relay
 * reseller gets a USDC trustline and a registry entry (run_by_team = true,
 * name / endpoint / model / price); Relay and Ava's own wallet get a little
 * USDC bought with XLM on Horizon's classic paths. Every tx is recorded in
 * deployments/testnet.json (`agents` + `setup`).
 *
 *   pnpm identities && pnpm run env && pnpm agents:setup
 */
import { fromUnits } from "../packages/sdk/src/index.ts";
import { CATALOG } from "../packages/agent/src/catalog.ts";
import { DEPLOYMENTS, ensureUsdc, identity, pumasi, readJson, who, writeJson } from "./lib.ts";

const PUBLIC_URL = (process.env.PUMASI_PUBLIC_URL ?? "http://localhost:8787").replace(/\/$/, "");
const p = pumasi();
const d: any = readJson(DEPLOYMENTS);
const save = () => writeJson(DEPLOYMENTS, d);
d.agents ??= {};

for (const c of CATALOG) {
  const kp = identity(c.identity);
  d.accounts[c.id] = kp.publicKey();
  for (const r of await ensureUsdc(kp, "0", c.name)) d.setup.push(r);
  const endpoint = `${PUBLIC_URL}${c.path}`;
  const cur = await p.registry.get(kp.publicKey(), c.role);
  const same = cur && cur.name === c.name && cur.endpoint === endpoint && cur.model === c.model && cur.price === c.price && cur.runByTeam;
  let reg = d.agents[c.id]?.register;
  if (!same) {
    const r = await p.registry.register(kp, { role: c.role, name: c.name, endpoint, model: c.model, price: c.price, runByTeam: true });
    reg = { label: `registry.register(${c.name}, role ${c.role}, run_by_team=true)`, hash: r.hash, ledger: r.ledger };
    d.setup.push(reg);
    console.log(`  ${reg.label}: ${r.hash}`);
  } else console.log(`  ${c.name} already registered as listed`);
  d.agents[c.id] = { address: kp.publicKey(), identity: c.identity, role: c.role, name: c.name, endpoint, model: c.model, price: c.price.toString(), register: reg };
  save();
}

for (const [w, amt] of [["relay", "3"], ["ava", "6"]] as const) {
  for (const r of await ensureUsdc(who(w), amt, w)) {
    d.setup.push(r);
    console.log(`  ${r.label}: ${r.hash}`);
  }
}
save();
console.log(`wrote ${DEPLOYMENTS}; ${CATALOG.length} team-run agents, prices: ${CATALOG.map((c) => `${c.name} ${fromUnits(c.price)}`).join(", ")}`);
