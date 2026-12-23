/** An answer from before, for when a new one can't be had: its owner's computer is off, or testnet is too dear. It always says what it is. */
import { TxLink } from "./primitives";
import { Said } from "./Said";
import { usd } from "../data/format";
import { runs } from "../data/recorded";
import type { AgentRow } from "../data/nodes";

const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const pastOf = (agent: string) =>
  runs
    .map((r) => r.data as any)
    .filter((d) => d.kind === "jari-ask" && d.agent.id === agent)
    .sort((a, b) => b.at.localeCompare(a.at))[0];

export function Past({ r }: { r: AgentRow }) {
  const d = pastOf(r.card.id);
  if (!d) return null;
  const { asked, events } = d.seat.finished as { asked: string; events: [number, { type: string; delta?: string }][] };
  // the same agent run by somebody else: this answer was Jari's, and it says so
  const whose = d.owner === r.owner.address ? "Recorded" : `Jari's ${d.agent.name},`;
  return (
    <section className="j-past" aria-label={`An answer from ${day(d.at)}`}>
      <span className="j-tag">
        {whose} {day(d.at)}
      </span>
      <div className="j-you">{asked}</div>
      <Said text={events.map(([, e]) => (e.type === "text" ? e.delta : "")).join("")} />
      <p className="j-past-paid">
        <TxLink hash={d.seat.subscribeTx} label={`${usd(BigInt(d.seat.pricePerPeriod) * BigInt(d.seat.periods), 2)} USDC for a seat`} />
        <TxLink hash={d.metered.closed.hash} label={`${usd(d.metered.closed.paid, 3)} USDC by the word`} />
      </p>
    </section>
  );
}
