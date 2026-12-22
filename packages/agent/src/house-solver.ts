/**
 * This server's own solver. It bids on the swaps Ava posts through this
 * server's budget, so a swap asked for in the chat fills without a second
 * terminal. It plans its route over the live Soroswap pools like any solver
 * and gets no head start: anyone on the registry can outbid it while the bid
 * window is open. PUMASI_SOLVER=off leaves it out.
 */
import { explorer, fromUnits } from "@pumasi/sdk";
import { PairGraph, Solver, type SolverEvent } from "@pumasi/solver-sdk";
import type { Ctx } from "./ctx.js";

export class HouseSolver {
  private readonly solver: Solver;

  constructor(
    readonly c: Ctx,
    graph: PairGraph,
    readonly quiet = false,
  ) {
    const ext = c.d.external;
    this.solver = new Solver({ chain: c.p.chain, intents: c.p.intents, keypair: c.key("hana"), name: "Hana", strategy: "graph", factory: ext.soroswapFactory, router: ext.soroswapRouter, graph, log: (e) => this.log(e) });
  }

  private log(e: SolverEvent) {
    const say = (m: string) => this.quiet || console.log(`[Hana] swap #${e.intent}: ${m}`);
    if (e.event === "bid") {
      this.c.record({ label: `Hana bids ${fromUnits(BigInt(e.promisedOut as string))} XLM on swap intent #${e.intent}`, hash: String(e.hash), ledger: Number(e.ledger), by: "Hana" });
      say(`bid, ${explorer.tx(String(e.hash))}`);
    }
    if (e.event === "settle") {
      this.c.record({ label: `Hana settles swap intent #${e.intent}`, hash: String(e.hash), ledger: Number(e.ledger), by: "Hana" });
      say(`settled, ${explorer.tx(String(e.hash))}`);
    }
    if (e.event === "skip" || e.event === "error") say(String(e.reason ?? e.message));
    if (e.event === "lost") say("another solver won it");
  }

  /** Bid on one intent now, and settle it if the bid wins. */
  fill(id: bigint) {
    void this.solver.handle(id).catch((e) => this.quiet || console.log(`[Hana] swap #${id}: ${(e as Error).message}`));
  }
}
