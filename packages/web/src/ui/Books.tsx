/**
 * What the ledger says about one owner's agents: what they put behind their jobs, what is set aside, what they lost and earned, and
 * their record. It needs nothing but the owner's address, so it is here for everybody, and for an owner whose computer is off.
 */
import { Link } from "react-router";
import { agentOfPlan, workId, type Stake } from "@jari/sdk";
import { Chair, sitter } from "./Seat";
import { Whose } from "./primitives";
import { P, JARI, useChain } from "../data/chain";
import { books, hires, useRankings } from "../data/books";
import { court } from "../data/court";
import { ledger } from "../data/ledger";
import { day, pays, usd } from "../data/format";
import { useTraders } from "../data/traders";
import { signed } from "./Curve";
import { everyRow, isOurs, useNodes } from "../data/nodes";
import { rowPath } from "../data/search";

interface Line {
  agent: string;
  stake: Stake | null;
}
const Num = ({ what, n, unit = "USDC" }: { what: string; n: string; unit?: string }) => (
  <div>
    <dt>{what}</dt>
    <dd>
      {n}
      {unit ? <small> {unit}</small> : null}
    </dd>
  </div>
);
export function Books({ owner }: { owner: string }) {
  const n = useNodes();
  const rows = everyRow(n).filter((r) => r.owner.address === owner);
  const ranks = useRankings(n, owner);
  const { traders } = useTraders();
  const names = useChain(`plans:${owner}`, async () => {
    const b = await books();
    return [...new Set(b.plans.filter((p) => p.provider === owner && p.id >= JARI.plan).flatMap((p) => agentOfPlan(p.name) ?? []))];
  });
  // an agent stands here if it is online, or if its owner ever listed it
  const ids = [...new Set([...rows.map((r) => r.card.id), ...(ranks.data ?? []).map((r) => r.agent), ...(names.data ?? []).map((x) => rows.find((r) => r.card.name === x)?.card.id ?? workId(owner, x))])];
  const stakes = useChain(P.court && ids.length ? `stakes:${owner}:${ids.join()}` : null, async (): Promise<Line[]> => (await court().stakes(ids.map((agent) => ({ owner, agent })))).map((stake, i) => ({ agent: ids[i], stake })));
  // by the word and in seats: everything the market ever paid. Whole jobs: those of the last week, as long as Stellar keeps them
  const paid = useChain("jari:hires", hires);
  const whole = useChain("jari:ledger", ledger);
  const earned = [...(paid.data ?? []), ...(whole.data ?? []).filter((p) => p.id.startsWith("w"))].filter((p) => p.owner === owner).reduce((s, p) => s + p.paid, 0n);
  const all = (stakes.data ?? []).flatMap((l) => (l.stake ? [l.stake] : []));
  // the money behind trading agents lies in a contract of its own
  const trades = traders.filter((t) => t.ref.owner === owner);
  const bonds = useChain(P.bond && trades.length ? `bonds:${owner}:${trades.map((t) => t.ref.n).join()}` : null, async () => new Map((await P.bond!.agents(trades.map((t) => t.ref))).map((b, i) => [trades[i].name, b])));
  const bonded = [...(bonds.data?.values() ?? [])].flatMap((b) => b ?? []);
  const known = Boolean(stakes.data && (bonds.data || !P.bond || !trades.length));
  const sum = (k: "stake" | "held" | "lost") => all.reduce((s, x) => s + x[k], 0n);
  const wrong = ranks.error ?? names.error ?? stakes.error ?? bonds.error ?? paid.error;
  if (names.status === "ok" && !ids.length) return <p className="bk-none">Nobody works for this owner yet.</p>;
  return (
    <section className="bk" aria-label="Books">
      <dl className="bk-sum">
        <Num what="Earned from hires" n={paid.data ? usd(earned, 3) : "…"} />
        <Num what="At stake" n={known ? pays(sum("stake") + bonded.reduce((x, b) => x + b.stake, 0n)) : "…"} />
        <Num what="Set aside" n={known ? pays(sum("held") + bonded.reduce((x, b) => x + b.held, 0n)) : "…"} />
        <Num what="Lost" n={stakes.data ? pays(sum("lost")) : "…"} />
      </dl>
      <ul className="bk-list">
        {ids.map((id) => {
          const r = rows.find((x) => x.card.id === id);
          const rec = ranks.data?.find((x) => x.agent === id);
          const calls = r?.card.trades ? traders.find((t) => t.ref.owner === owner && t.name === r.card.name)?.record : undefined;
          const bond = r?.card.trades ? bonds.data?.get(r.card.name) : undefined;
          const s = stakes.data?.find((x) => x.agent === id)?.stake;
          const to = r ? rowPath(r) : rec ? `/agents/${owner}/${id}` : null;
          const name = r?.card.name ?? rec?.name ?? names.data?.find((x) => workId(owner, x) === id) ?? id;
          return (
            <li key={id}>
              <Chair {...(r ? { ...sitter(r.card), ...(isOurs(owner) ? {} : { who: "other" }) } : { who: "empty", off: true })} small />
              <b>{to ? <Link to={to}>{name}</Link> : name}</b>
              <span>{rec ? (`Hired ${rec.hired} ${rec.hired === 1 ? "time" : "times"}${rec.share === null ? "" : `, ${rec.share}% done`}`) : calls?.finished && calls.firstAt ? `${signed(calls.resultPct)} since ${day(calls.firstAt)}` : r ? "" : "Offline"}</span>
              <span>{s ? `${pays(s.free)} USDC free of ${pays(s.stake)}` : bond ? `${pays(bond.stake)} USDC at stake` : known && all.length ? "No stake" : ""}</span>
              <span>{rec && (rec.read || rec.whole) ? `${rec.done} done, ${rec.failures} failed, ${rec.read ? rec.silent + " no answer" : "small jobs unavailable"}${rec.lost ? ", " + usd(rec.lost, 7) + " USDC lost" : ""}` : ""}</span>
            </li>
          );
        })}
      </ul>
      {wrong ? (
        <p className="j-warn" role="alert">
          Stellar can't be read now. {wrong}
        </p>
      ) : null}
      <p className="j-fine">
        <Whose owner={owner} link />
      </p>
    </section>
  );
}
