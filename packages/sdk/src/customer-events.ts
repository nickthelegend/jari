/** Public settlement receipts. The market stores totals, the court stores jobs by hash,
 * and gain has no index of its renters. Preserve their event ids before RPC expires them. */
import type { Jari } from "./deployments.js";
import { hex, native, sv } from "./scval.js";

export interface Settlements {
  market: Record<string, string>;
  jobs: Record<string, string>;
  rents: { owner: string; n: number; who: string; k: number; tx: string }[];
}
export interface Archive extends Settlements {
  contracts: string[];
  from: number;
  through: number;
}
export const venues = (c: Jari) => [c.market.id, c.court?.id, c.gain?.id].filter((v): v is string => !!v);

/** A page may be empty even when more ledgers remain. Stop at the server's cursor,
 * never infer coverage from the number of events. One scan serves every agent. */
export async function settlements(c: Jari, from: number, through: number, pages: number): Promise<Archive> {
  const contracts = venues(c);
  const out: Archive = { contracts, from, through: from - 1, market: {}, jobs: {}, rents: [] };
  const topics = [["channel", "settle", "*"], ["sub", "claim", "*"], ["court", "end", "*", "*"], ["gain", "settle", "*", "*"]]
    .map((path) => path.map((t) => t === "*" ? t : sv.symbol(t).toXDR("base64")));
  const filters = [{ type: "contract" as const, contractIds: contracts, topics }];
  let cursor: string | undefined;
  for (let i = 0; i < pages && out.through < through; i++) {
    const page = await c.chain.server.getEvents({ filters, ...(cursor ? { cursor } : { startLedger: from, endLedger: through + 1 }), limit: 1000 });
    for (const e of page.events) {
      if (e.ledger > through) continue;
      const id = e.contractId?.toString();
      const [kind, , key, n] = e.topic.map(native);
      const data = native(e.value);
      if (id === c.market.id && (kind === "sub" || (kind === "channel" && data.delta > 0n))) out.market[kind + key] = e.txHash;
      if (id === c.court?.id && kind === "court" && data[2] > 0n) out.jobs[hex(key)!] = e.txHash;
      if (id === c.gain?.id && kind === "gain" && data[2]) out.rents.push({ owner: key, n, who: data[0], k: data[1], tx: e.txHash });
    }
    if (!page.cursor || page.cursor === cursor) break;
    cursor = page.cursor;
    // A full page might stop part way through its last ledger.
    out.through = Math.min(through, Number(BigInt(cursor.split("-")[0]) >> 32n) - (page.events.length === 1000 ? 1 : 0));
  }
  return out;
}
