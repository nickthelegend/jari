/**
 * A whole solver run from two throwaway Friendbot wallets: one posts a small
 * trade, the other registers as a solver, finds a route on the live Soroswap
 * graph, bids, wins and settles. The web app and `pnpm solver:try` share it,
 * so there are no Node imports here.
 */
import type { Keypair } from "@stellar/stellar-sdk";
import { Role, TESTNET, ensureFunded, sha256Hex, tokenBalance, trustUsdc, type Pumasi, type Receipt, type Submitted } from "@pumasi/sdk";
import { PairGraph } from "./graph.js";
import { Solver, type Quote, type SolverEvent } from "./solver.js";

export type GuestStep = "wallets" | "register" | "post" | "route" | "bid" | "window" | "settle";
export interface GuestUpdate {
  step: GuestStep;
  state: "start" | "done";
  /** Transactions this step sent. */
  txs?: { label: string; hash: string; ledger: number; by: string }[];
  [k: string]: unknown;
}
export interface GuestResult {
  intent: bigint;
  /** What one ordinary pool offered: the floor the trader signed. */
  floor: bigint;
  promised: bigint;
  receipt: Receipt;
  txs: { label: string; hash: string; ledger: number; by: string }[];
  legs: { amountIn: bigint; pairs: string[]; tokens: string[] }[];
  /** The router reading whose sha256 is the intent's quote_hash. */
  floorRecord: string;
}

export interface GuestOptions {
  p: Pumasi;
  trader: Keypair;
  solver: Keypair;
  name: string;
  /** Honest label: true when the Pumasi team is the one running this. */
  runByTeam: boolean;
  /** XLM to sell, 7-decimal units (default 20 XLM). */
  amountIn?: bigint;
  /** Ledgers bids are accepted for, about 5 s each (default 4). */
  bidLedgers?: number;
  onUpdate?: (u: GuestUpdate) => void;
  /** The simulated network cost of a step's transaction, before it is signed (stroops). */
  onCost?: (step: GuestStep, stroops: bigint) => void;
  log?: (e: SolverEvent) => void;
}

export async function runGuestSolver(o: GuestOptions): Promise<GuestResult> {
  const { p, trader, solver: key } = o;
  const say = o.onUpdate ?? (() => {});
  const costs = (step: GuestStep) => ({ onCost: (c: bigint) => o.onCost?.(step, c) });
  const txs: GuestResult["txs"] = [];
  const add = (label: string, r: Submitted<unknown>, by: string) => {
    const t = { label, hash: r.hash, ledger: r.ledger, by };
    txs.push(t);
    return t;
  };
  const amountIn = o.amountIn ?? 200_000_000n;
  const [tokenIn, tokenOut] = [TESTNET.xlm, TESTNET.usdc.sac];
  const ext = p.deployment.external;
  // reading every pool takes a few seconds: start now, use it at the route step
  const graph = new PairGraph(p.chain.server, ext.soroswapFactory, 180_000);
  const loading = graph.load();
  loading.catch(() => {});

  say({ step: "wallets", state: "start" });
  const ready = async (k: Keypair, by: string) => {
    await ensureFunded(p.chain, k.publicKey());
    const has = await tokenBalance(p.chain, tokenOut, k.publicKey()).then(
      () => true,
      () => false,
    );
    return has ? [] : [add(`${by}: USDC trustline`, await trustUsdc(p.chain, k), by)];
  };
  const opened = await Promise.all([ready(trader, "trader"), ready(key, "solver")]);
  say({ step: "wallets", state: "done", txs: opened.flat() });

  // the trader posts while the solver registers: two wallets, two sequence numbers
  const register = async () => {
    say({ step: "register", state: "start" });
    const known = await p.registry.is(key.publicKey(), Role.Solver);
    const t = known ? [] : [add(`registry.register(${o.name}, Solver, run_by_team=${o.runByTeam})`, await p.registry.register(key, { role: Role.Solver, name: o.name, model: "guest: graph", runByTeam: o.runByTeam }, costs("register")), "solver")];
    say({ step: "register", state: "done", txs: t });
  };
  const solver = new Solver({ chain: p.chain, intents: p.intents, keypair: key, name: o.name, strategy: "graph", factory: ext.soroswapFactory, router: ext.soroswapRouter, graph, log: o.log ?? (() => {}) });
  const post = async () => {
    say({ step: "post", state: "start" });
    const floor = await solver.routerQuote(amountIn, [tokenIn, tokenOut]);
    const floorRecord = JSON.stringify({ source: "Soroswap router_get_amounts_out", router: ext.soroswapRouter, path: [tokenIn, tokenOut], amountIn: amountIn.toString(), amountOut: floor.toString(), readAt: new Date().toISOString() });
    const r = await p.intents.postSwap(trader, { tokenIn, tokenOut, amountIn, signedMin: floor, quoteHash: sha256Hex(floorRecord), refPath: [tokenIn, tokenOut], solverBps: 3000, bidLedgers: o.bidLedgers ?? 4, fillLedgers: 60 }, costs("post"));
    const t = add(`intents.post_swap #${r.returnValue}`, r, "trader");
    say({ step: "post", state: "done", txs: [t], intent: r.returnValue, floor });
    return { id: r.returnValue, floor, floorRecord };
  };
  const [posted] = await Promise.all([post(), register()]);

  say({ step: "route", state: "start" });
  await loading;
  let i = await p.intents.intent(posted.id);
  const q: Quote = await solver.quote(i);
  say({ step: "route", state: "done", pools: graph.pairs.size, expected: q.plan.expectedOut, legs: q.plan.legs, floor: posted.floor });

  say({ step: "bid", state: "start" });
  const bid = await solver.bid(i, undefined, costs("bid").onCost);
  if (!bid) throw new Error(q.plan.expectedOut < q.reference ? "no route beats the single pool right now, so there is nothing to earn; try again later" : "another solver bid more, or the bid window closed");
  const bt = { label: `intents.bid #${i.id}`, hash: bid.hash, ledger: bid.ledger, by: "solver" };
  txs.push(bt);
  say({ step: "bid", state: "done", txs: [bt], promised: bid.promise });

  say({ step: "window", state: "start", until: i.bidUntil });
  await solver.waitForLedger(i.bidUntil + 1);
  i = await p.intents.intent(i.id);
  if (i.winner !== solver.address) throw new Error(`another solver won intent #${i.id} with a better bid`);
  say({ step: "window", state: "done", bids: i.bidCount });

  say({ step: "settle", state: "start" });
  const st = await solver.settle(i, undefined, costs("settle").onCost);
  const sTx = { label: `intents.settle #${i.id}`, hash: st.hash, ledger: st.ledger, by: "solver" };
  txs.push(sTx);
  say({ step: "settle", state: "done", txs: [sTx], receipt: st.receipt });
  return { intent: i.id, floor: posted.floor, promised: bid.promise, receipt: st.receipt, txs, legs: st.plan.legs.map((l) => ({ amountIn: l.amountIn, pairs: l.pairs, tokens: l.tokens })), floorRecord: posted.floorRecord };
}
