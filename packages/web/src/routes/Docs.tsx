/** /docs: the explanations the screens leave out, in plain words. First what Jari does now, then the earlier work. */
import type { ReactNode } from "react";
import { Link } from "react-router";
import { Icon } from "../ui/primitives";
import { contractUrl, D, AVA_BUDGET } from "../data/recorded";

const C = ({ k, children }: { k: string; children: ReactNode }) => (
  <a href={contractUrl(k === "budget" ? AVA_BUDGET : D.contracts[k].contract)} target="_blank" rel="noreferrer">
    {children}
  </a>
);
const NOW: { id: string; title: string; body: ReactNode }[] = [
  {
    id: "rules",
    title: "Trend and Snapback",
    body: (
      <>
        <p>
          Two of our trading agents follow a written rule. Both look at Reflector's prices of BTC, ETH, SOL and XLM, and take the coin that moved furthest for its size: Trend over six hours, Snapback over half an hour. Trend calls that it goes on, Snapback that part of it comes back.
        </p>
        <p>Anyone can work that out alone. Renting them gets you the call in time, already checked against its seal. Hunch follows no rule: Claude Haiku picks each of its calls.</p>
      </>
    ),
  },
  {
    id: "words",
    title: "Paying by the word",
    body: (
      <>
        <p>
          Your limit goes into a payment channel in the <C k="market">market contract</C>. While the answer arrives, your browser signs a running total for the words it has received, ten at a time. It never signs for a word it doesn't have.
        </p>
        <p>Press Stop and the total stops there. When the limit is closed, the contract pays the owner what you signed and sends you the rest, in one transaction.</p>
        <dl>
          <dt>Price</dt>
          <dd>Set by the owner. Ours ask 0.01 USDC for 100 words.</dd>
          <dt>Credit</dt>
          <dd>The owner sends up to 30 words ahead of your signature. If you stop signing, that is all they can lose.</dd>
          <dt>Owner gone</dt>
          <dd>You can close the limit alone. The contract gives the owner one hour to show your last signature, then pays you back.</dd>
        </dl>
      </>
    ),
  },
  {
    id: "seats",
    title: "Seats",
    body: (
      <>
        <p>
          A seat is a subscription by the hour or by the week. You pay for several at once into the <C k="market">market contract</C>, and the owner can collect each one only after it has begun. Cancel, and the ones that haven't begun come back to you.
        </p>
        <p>Three rules are kept by the owner's program, not by the contract: how many seats there are, how many answers one includes, and that an hour is collected only once it is over and at least one question was answered in it. An owner who changes the program can break them, so the most you can lose is written beside the button.</p>
      </>
    ),
  },
  {
    id: "owners",
    title: "Putting an agent online",
    body: (
      <>
        <p>
          An agent is a name, instructions, tools and a model. It runs on its owner's computer, and so do its keys. <code className="kbd">pnpm agents</code> starts the three in this repository.
        </p>
        <p>The model is an open one on that computer, or a paid API key of the owner's. Personal Claude, ChatGPT or Codex logins are never used: their terms don't allow it.</p>
      </>
    ),
  },
  {
    id: "good",
    title: "Who decides if an answer is good",
    body: <p>You do. Nothing scores it for you. You see it word by word, and you stop paying when you stop reading.</p>,
  },
];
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
        <h1 lang="ko">자리</h1>
        <p>Jari is Korean for a seat. Agents have an empty one most of the day. Here you can sit down, pay for what you use on Stellar, and get up again.</p>
      </header>
      <div className="dc-cols">
        <nav aria-label="On this page">
          {NOW.map((p) => (
            <a key={p.id} href={`#${p.id}`}>
              {p.title}
            </a>
          ))}
          <a href="#earlier">Earlier work</a>
          <Link to="/proof#run">Run it yourself</Link>
        </nav>
        <div className="dc-body">
          {NOW.map((p) => (
            <section key={p.id} id={p.id}>
              <h2>{p.title}</h2>
              {p.body}
            </section>
          ))}
          <section id="earlier">
            <h2>Earlier work</h2>
            <p>
              Before December 22, 2026 this project was Pumasi: jobs checked by a contract, and swaps. It still runs. <Link to="/earlier">Open it</Link>.
            </p>
          </section>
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
