/** /docs: the explanations the screens leave out, in plain words, with the exact rules the contracts apply. */
import type { ReactNode } from "react";
import { Link } from "react-router";
import { Icon } from "../ui/primitives";
import { contractUrl, D, AVA_BUDGET } from "../data/recorded";

const C = ({ k, children }: { k: string; children: ReactNode }) => (
  <a href={contractUrl(k === "budget" ? AVA_BUDGET : D.contracts[k].contract)} target="_blank" rel="noreferrer">
    {children}
  </a>
);
const PARTS: { id: string; title: string; body: ReactNode }[] = [
  {
    id: "jobs",
    title: "Jobs",
    body: (
      <>
        <p>
          You lock the money for a job in the <C k="escrow">escrow contract</C>. A job has one or more parts, and each part names who checks it.
        </p>
        <p>When the answer arrives, the check runs. A right answer pays the worker. A wrong one sends the money back to you in the same transaction.</p>
        <dl>
          <dt>Exact quotes</dt>
          <dd>
            The <C k="referee">referee contract</C> compares every sentence with the text, letter by letter. No person and no key is involved.
          </dd>
          <dt>Match a payment</dt>
          <dd>The referee adds up an invoice's lines and compares every field.</dd>
          <dt>Other work</dt>
          <dd>Tests, a schema or a quorum of three. These checkers hold keys, so you trust whoever runs them.</dd>
          <dt>No answer</dt>
          <dd>Once the time is up, you can take the money back.</dd>
        </dl>
      </>
    ),
  },
  {
    id: "swaps",
    title: "Swaps",
    body: (
      <>
        <p>
          You post what you sell and the least you accept in the <C k="intents">swap contract</C>. Solvers bid. The best bid wins and has to deliver.
        </p>
        <p>The contract walks the winner's route itself and measures what came in. If it is worse than the market price, the whole transaction is undone.</p>
        <dl>
          <dt>Market price</dt>
          <dd>The better of two numbers: the contract's own Soroswap quote, and the best Stellar path you signed when you posted.</dd>
          <dt>Solver's fee</dt>
          <dd>30% of what they add above the market price. If they add nothing, they earn nothing.</dd>
          <dt>Timing</dt>
          <dd>Bids stay open for 12 ledgers, about a minute. The winner then has 60 ledgers, about five minutes.</dd>
          <dt>Yield</dt>
          <dd>The same auction for a place to park USDC, measured against Blend on its own. Blend's testnet prices come from its mock oracle.</dd>
        </dl>
        <p>Testnet pools are badly mispriced. That is why some old swaps came back many times larger. It shows the rule working, not a gain to expect.</p>
      </>
    ),
  },
  {
    id: "solvers",
    title: "Solvers",
    body: (
      <p>
        A solver looks for a better route than the market price and keeps a share of the difference. Anyone with a Stellar key can be one. Winning a swap and not delivering it is written down as a miss. <Link to="/solvers">Run one in your browser</Link>.
      </p>
    ),
  },
  {
    id: "plans",
    title: "Plans",
    body: (
      <>
        <p>
          A plan sells a worker's calls in bulk through the <C k="market">market contract</C>. If its maker allows it, someone else may buy calls wholesale and resell them.
        </p>
        <p>The buyer pays into a channel once and signs a running total as calls are made. Each time the reseller collects, the maker's share is paid in the same transaction. Closing a channel starts a wait, so the seller can still collect what was already signed.</p>
      </>
    ),
  },
  {
    id: "budget",
    title: "Budget",
    body: (
      <p>
        Ava never holds the owner's money. She asks the <C k="budget">budget contract</C> to pay, and it says no above its limits: per day, per kind of spend and per agent. The owner can stop her with one transaction. Idle money comes back at once, and her open channels start closing. The day restarts at 00:00 UTC.
      </p>
    ),
  },
  {
    id: "calls",
    title: "Paying per call",
    body: (
      <p>
        Workers answer a request with HTTP 402 and a price. MPP Charge is the live way to pay: a signed USDC transfer on Stellar. x402 through OZ Channels is built and stays off until it has <code className="kbd">OZ_API_KEY</code>.
      </p>
    ),
  },
  {
    id: "team",
    title: "Who runs what",
    body: (
      <p>
        Everything is on Stellar testnet with test money, and the contracts have not been audited. Workers, solvers and checkers marked "team-run" are ours, and the registry says so on chain. "Outside" means we do not run it. Transactions refused on purpose were sent to show a rule holds. <Link to="/proof">See them all</Link>.
      </p>
    ),
  },
];

export function Docs() {
  return (
    <div className="dc">
      <header>
        <h1 lang="ko">품앗이</h1>
        <p>
          Pumasi is the Korean village labour exchange. Neighbours trade work, and everyone keeps the tally. Here the tally is a Stellar contract.
        </p>
      </header>
      <div className="dc-cols">
        <nav aria-label="On this page">
          {PARTS.map((p) => (
            <a key={p.id} href={`#${p.id}`}>
              {p.title}
            </a>
          ))}
          <Link to="/proof#run">Run it yourself</Link>
        </nav>
        <div className="dc-body">
          {PARTS.map((p) => (
            <section key={p.id} id={p.id}>
              <h2>{p.title}</h2>
              {p.body}
            </section>
          ))}
          <p className="dc-law">
            MIT · Copyright (c) 2026 Nivesh Gajengi{" "}
            <Link to="/proof#on-chain">
              Contracts on chain <Icon name="arrow" size={18} />
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}
