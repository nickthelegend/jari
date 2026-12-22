/**
 * Run a solver in under a minute, with no key and no .env: two Friendbot
 * wallets, one small XLM -> USDC trade, and your solver bidding on it.
 *
 *   pnpm solver:try [--name "Your name"] [--xlm 20] [--record]
 *
 * --team registers the solver as team-run (we pass it for our own runs).
 * --record writes runs/solver-*.json. To keep solving afterwards, use
 * `pnpm solver --identity <stellar-cli-name>`.
 */
import { Keypair } from "@stellar/stellar-sdk";
import { TESTNET, connect, explorer, fromUnits, strictSendQuote, toUnits } from "../packages/sdk/dist/index.js";
import { runGuestSolver, type GuestUpdate } from "../packages/solver-sdk/src/index.ts";
import { DEPLOYMENTS, ROOT, readJson, writeJson } from "./lib.ts";

const arg = (n: string) => (process.argv.includes(`--${n}`) ? process.argv[process.argv.indexOf(`--${n}`) + 1] : undefined);
const p = connect(readJson(DEPLOYMENTS));
const team = process.argv.includes("--team");
const [trader, solver] = [Keypair.random(), Keypair.random()];
const name = arg("name") ?? `${team ? "Team test" : "Guest"} ${solver.publicKey().slice(-4)}`;
const amountIn = toUnits(arg("xlm") ?? "20");
const started = Date.now();
const secs = () => `${((Date.now() - started) / 1000).toFixed(0).padStart(3)}s`;
const TEXT: Record<string, (u: GuestUpdate) => string> = {
  wallets: () => "two wallets funded by Friendbot, both can hold USDC",
  register: () => `"${name}" is a registered solver`,
  post: (u) => `trade #${u.intent} posted: ${fromUnits(amountIn)} XLM for at least ${fromUnits(u.floor as bigint)} USDC, what one pool pays`,
  route: (u) => `${u.pools} pools searched, best route pays ${fromUnits(u.expected as bigint)} USDC`,
  bid: (u) => `bid ${fromUnits(u.promised as bigint)} USDC`,
  window: (u) => `bidding closed with ${u.bids} bid${u.bids === 1 ? "" : "s"}; your solver won`,
  settle: () => "settled",
};
console.log(`solver ${solver.publicKey()}\ntrader ${trader.publicKey()}\n`);
const r = await runGuestSolver({
  p,
  trader,
  solver,
  name,
  runByTeam: team,
  amountIn,
  onCost: (step, c) => console.log(`${secs()}  signing ${step}: the network takes about ${fromUnits(c)} XLM`),
  onUpdate: (u) => {
    if (u.state !== "done") return;
    console.log(`${secs()}  ${TEXT[u.step](u)}`);
    for (const t of u.txs ?? []) console.log(`      ${explorer.tx(t.hash)}`);
  },
});
const usdc = { code: TESTNET.usdc.code, issuer: TESTNET.usdc.issuer };
const classic = await strictSendQuote("native", amountIn, usdc).catch(() => null);
console.log(`\nthe trader got ${fromUnits(r.receipt.userOut)} USDC, ${fromUnits(r.receipt.userOut - r.receipt.reference)} more than one pool would have paid`);
console.log(`your solver earned ${fromUnits(r.receipt.solverOut)} USDC, its 30% of the extra, in ${secs().trim()}`);
if (classic) console.log(`(Stellar's classic order books would pay about ${fromUnits(classic.destAmount)} USDC for this trade today; a contract cannot reach them.)`);
if (process.argv.includes("--record")) {
  const file = `runs/solver-${new Date(started).toISOString().replace(/[:.]/g, "-")}.json`;
  writeJson(`${ROOT}${file}`, {
    kind: "pumasi-guest-solver",
    network: "testnet",
    startedAt: new Date(started).toISOString(),
    seconds: Math.round((Date.now() - started) / 1000),
    solver: { address: solver.publicKey(), name, runByTeam: team },
    trader: trader.publicKey(),
    intent: r.intent,
    receipt: r.receipt,
    legs: r.legs,
    floorRecord: r.floorRecord,
    horizonStrictSend: classic ? { destAmount: classic.destAmount, sha256: classic.sha256, fetchedAt: classic.fetchedAt } : null,
    txs: r.txs.map((t) => ({ ...t, expect: "success" })),
  });
  console.log(`wrote ${file}`);
}
