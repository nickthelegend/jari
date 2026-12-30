import { useState } from "react";
import { readCustomers, type CustomerAgent, type CustomerLink, type CustomerReport } from "@jari/sdk";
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

function summary(r: CustomerReport) {
  const n = r.customers;
  if (n === null) return "Customers · Not checked";
  const count = n === 1 ? "1 customer" : `${n} customers`;
  const ours = r.ours ? (n === 1 ? " · Ours" : ` · ${r.ours} ours`) : "";
  const links = !r.complete ? " · Not checked" : r.linked ? `, ${r.linked} linked to owner` : "";
  return count + links + ours;
}

/** Rankings don't start a read until the visitor opens this row. The agent page
 * starts immediately. Both reuse the market books and the same cached report. */
export function Customers({ agent, row = false }: { agent: CustomerAgent; row?: boolean }) {
  const [opened, setOpened] = useState(!row);
  const key = JSON.stringify([agent.owner, agent.id, agent.name, agent.trading?.n]);
  const { data, status } = useChain(opened ? "customers:" + key : null, () => readCustomers(P, { ...agent, books: books() }));
  const label = !opened ? "Check customers" : data ? summary(data) : status === "loading" ? "Checking customers…" : "Customers · Not checked";
  return (
    <div className="j-customers">
      <details onToggle={(e) => e.currentTarget.open && setOpened(true)}>
        <summary aria-live="polite">{label}</summary>
        {data ? (
          <>
            {data.biggest_share_pct !== null ? <p>Largest customer paid {data.biggest_share_pct}%.</p> : null}
            {!data.complete ? <p>Not checked. Some history is missing.</p> : null}
            <p>Payments naming this agent count.</p>
            {data.details.length ? <p>Each paying address counts once.</p> : null}
            <ul>
              {data.details.map((d) => (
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
        ) : null}
      </details>
      {!row ? <p>{caution}</p> : null}
    </div>
  );
}
