/** What `jari start` and `jari doctor` look at. Each line says what was really seen, never what should be there. */
import { existsSync } from "node:fs";
import { relative, resolve } from "node:path";
import { TESTNET, connect, spendable, tokenBalance, fromUnits } from "@jari/sdk";
import { checkSandbox, deployment, localDir, ownerKey, type Agent, type Claude } from "@jari/node";
import { row, short } from "./term.js";

export async function sandboxCheck(all = false): Promise<boolean> {
  ownerKey(); // made on the first start, so there is a real key to try to read
  const secret = resolve(localDir(), "node/owner.secret");
  const c = await checkSandbox(secret);
  const bad = c.tried.filter((t) => !t.ok);
  if (all && c.kind) for (const t of c.tried) row(t.ok, t.ok ? "refused" : "ALLOWED", `${t.what}: ${t.saw}`);
  else if (c.ok) row(true, "sandbox", `cat ${relative(process.cwd(), secret) || secret}: ${c.tried[0].saw}. Same for ${c.tried.slice(1).map((t) => SHORT[t.what] ?? t.what).join(", ")}`);
  else for (const t of bad) row(false, "sandbox", c.kind ? `a job could ${t.what}: ${t.saw}` : t.saw);
  return c.ok;
}
const SHORT: Record<string, string> = { "list your home folder": "your home folder", "read another job": "other jobs", "write outside its folder": "writing outside", "open a connection": "the network" };

export function modelCheck(agents: Agent[], claude: Claude): boolean {
  let any = false;
  for (const a of agents) {
    // the Runner may work for this computer only; that is no trouble
    const s = a.state(true);
    // one that only waits for its model can go online without it: the owner can fetch it from the page.
    // A trading agent waits for its own program, and that one needs the wallet this server makes
    // One that hires others makes its budget on Stellar once the server is up
    const makes = Boolean(a.open) && claude.ready;
    any ||= s.state !== "offline" || Boolean(a.trades) || makes;
    const ok = s.state === "online" || s.state === "getting-model" || makes;
    const on = a.model.runs === "computer" ? "on this computer" : `on your API key, $${claude.spend.usd.toFixed(2)} of $${claude.spend.dailyUsd.toFixed(2)} used today`;
    row(ok, "model", s.state === "online" ? `${a.name}: ${a.model.name} ${on}` : s.state === "offline" ? `${a.name}: ${a.model.runs === "api" && !claude.ready ? "needs ANTHROPIC_API_KEY in .env" : `${s.reason}${a.trades ? ". Run: pnpm traders" : ""}`}` : `${a.name}: ${s.reason}${s.state === "needs-model" ? ". Run: pnpm model" : ""}`);
  }
  return any;
}

export async function walletCheck(): Promise<boolean> {
  const c = connect(deployment());
  const me = ownerKey().publicKey();
  try {
    const xlm = await spendable(c.chain.server, me).catch((e: Error) => (/not found/i.test(e.message) ? null : Promise.reject(e)));
    if (xlm === null) row(true, "wallet", `${short(me)} is new; testnet's faucet fills it in a moment`);
    else row(true, "wallet", `${short(me)}, ${fromUnits(await tokenBalance(c.chain, TESTNET.usdc.sac, me).catch(() => 0n))} USDC, ${Math.floor(Number(xlm) / 1e7).toLocaleString("en-US")} test XLM`);
    return true;
  } catch (e) {
    row(false, "wallet", `${short(me)}: testnet doesn't answer (${(e as Error).message.slice(0, 80)})`);
    return false;
  }
}
export const hasEnv = () => existsSync(".env");
