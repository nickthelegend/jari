import { OURS, readCustomers, type CustomerAgent, type CustomerLink, type CustomerReport } from "@jari/sdk";
import { books } from "../data/books";
import { P, useChain } from "../data/chain";
import { short } from "../data/format";
import { addrUrl } from "../data/recorded";
import { TxLink } from "./primitives";

const reason: Record<CustomerLink, string> = {
  owner: "Owner’s wallet",
  agent: "Agent’s wallet",
  created_by_owner: "Owner created this wallet",
  same_creator: "Same account created both wallets",
  direct_payment: "Direct payment with owner",
  ours: "Ours",
};
export const caution = "No link found doesn't prove two people.";

// Every run of our browser tests pays with new wallets, so the few that carry our name are not all of ours.
function summary(r: CustomerReport, owner: string) {
  const n = r.customers;
  if (n === null) return "Customers · Not checked";
  const count = n === 1 ? "1 customer" : `${n} customers`;
  const ours = OURS.includes(owner) ? (n ? ", mostly our own tests" : "") : r.ours ? (n === 1 ? " · Ours" : ` · ${r.ours} ours`) : "";
  const links = !r.complete ? " · Not checked" : r.linked ? `, ${r.linked} linked to owner` : "";
  return count + ours + links;
}

function Details({ data }: { data: CustomerReport }) {
  return (
    <>
      <div className="j-facts">
        {data.biggest_share_pct !== null ? <p>Largest customer paid {data.biggest_share_pct}%.</p> : null}
        {!data.complete ? <p>Not checked. Some history is missing.</p> : null}
        <p>Payments naming this agent count.</p>
        {data.details.length ? <p>Each paying address counts once.</p> : null}
      </div>
      <ul>
        {[...data.details].sort((a, b) => Number(b.paid_usdc) - Number(a.paid_usdc)).map((d) => (
          <li key={d.address}>
            <a className="mono" href={addrUrl(d.address)} target="_blank" rel="noreferrer" title={d.address}>{short(d.address, 6, 5)}</a>
            {" "}{d.paid_usdc} USDC
            {d.evidence.map((e) => (
              <div key={e.kind}>{reason[e.kind]} {e.transactions.map((tx) => <TxLink key={tx} hash={tx} />)}</div>
            ))}
            {!d.complete ? <div>Not checked</div> : !d.evidence.length ? <div>No link found</div> : null}
          </li>
        ))}
      </ul>
    </>
  );
}
const useReport = (agent: CustomerAgent) => {
  const { data, status } = useChain("customers:" + JSON.stringify([agent.owner, agent.id, agent.name, agent.trading?.n]), () => readCustomers(P, { ...agent, books: books() }));
  return { data, label: data ? summary(data, agent.owner) : status === "loading" ? "Checking customers…" : "Customers · Not checked" };
};

/** On an agent's page: read at once. */
export function Customers({ agent }: { agent: CustomerAgent }) {
  const { data, label } = useReport(agent);
  return (
    <div className="j-customers">
      <details>
        <summary aria-live="polite">{label}</summary>
        {data ? <Details data={data} /> : null}
        <p>{caution}</p>
      </details>
    </div>
  );
}

/** In the rankings: a row of its own under the agent's. Nothing is read before a visitor opens it; both places share one cached report. */
export function CustomerRow({ agent }: { agent: CustomerAgent }) {
  const { data, label } = useReport(agent);
  return (
    <tr className="rk-more">
      <td colSpan={99}>
        <div className="j-customers">
          <b role="status">{label}</b>
          {data ? <Details data={data} /> : null}
        </div>
      </td>
    </tr>
  );
}
export const CustomerButton = ({ name, open, set }: { name: string; open: boolean; set: (open: boolean) => void }) => (
  <button type="button" className="rk-check" aria-expanded={open} onClick={() => set(!open)}>
    {open ? "Hide" : "Check"} customers<span className="sr-only"> of {name}</span>
  </button>
);
