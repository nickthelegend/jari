/**
 * /proof: the whole record as one tally. Every transaction we ever sent is a stroke, in the order it
 * reached the ledger; the ones a contract refused are hollow. The list under it filters the strokes too.
 */
import { useMemo, useState } from "react";
import { Copy, Icon } from "../ui/primitives";
import { CONTRACT_KEYS, D, AVA_BUDGET, PROOF, PROOF_REFUSALS, nameOf, runs, txUrl, type Area, type ProofRow } from "../data/recorded";

const AREAS: (Area | "All")[] = ["All", "Calls", "Rentals", "No gain, no rent", "Splits", "Staked jobs", "Visits", "Escrow", "Swap", "Plans", "Budget", "Paid calls", "Setup"];
const AREA_WORD: Partial<Record<Area, string>> = { Visits: "Paid by the word", Escrow: "Jobs", Swap: "Swaps", "Paid calls": "Paid per call" };
const AREA_CONTRACT: Record<Area, string> = { Calls: "record", Rentals: "market", "No gain, no rent": "gain", Splits: "split", "Staked jobs": "court", Visits: "market", Escrow: "escrow", Swap: "intents", Plans: "market", Budget: "budget", "Paid calls": "USDC", Setup: "setup" };
const PAGE = 12;
const CONTRACTS: [string, string][] = [...CONTRACT_KEYS.map((k): [string, string] => [k, D.contracts[k].contract]), ["budget", AVA_BUDGET]];
const ORDER = [...PROOF].sort((a, b) => (a.ledger || 0) - (b.ledger || 0));
const said = (r: ProofRow) => r.label;

/** Strokes in fives, the way the logo counts: four down and one across. */
function Wall({ on, tip }: { on: Set<string> | null; tip: (r: ProofRow | null) => void }) {
  const fives = useMemo(() => Array.from({ length: Math.ceil(ORDER.length / 5) }, (_, i) => ORDER.slice(i * 5, i * 5 + 5)), []);
  return (
    <div className="pfw" aria-hidden="true" onPointerLeave={() => tip(null)}>
      {fives.map((g, i) => (
        <svg key={i} viewBox="0 0 44 52">
          {g.map((r, j) => {
            const d = j < 4 ? `M${8 + j * 9} 7V45` : "M2 37L42 15";
            return (
              <a key={r.hash} href={txUrl(r.hash)} target="_blank" rel="noreferrer" tabIndex={-1} onPointerEnter={() => tip(r)} data-no={r.expect !== "success" || undefined} data-dim={(on && !on.has(r.hash)) || undefined}>
                <path className="hit" d={d} />
                <path d={d} />
                {r.expect !== "success" ? <path className="core" d={d} /> : null}
              </a>
            );
          })}
        </svg>
      ))}
    </div>
  );
}

function Row({ r }: { r: ProofRow }) {
  const no = r.expect !== "success";
  return (
    <li>
      <a href={txUrl(r.hash)} target="_blank" rel="noreferrer" aria-label={`${r.label}${no ? ", refused" : ""}. Open on stellar.expert`}>
        <span className="pfr-n">{r.ledger ? r.ledger.toLocaleString("en-US") : "No ledger"}</span>
        <span className="pfr-what">
          {r.label}
          {r.by || (no && r.reason) ? (
            <small>
              {r.by ? `Sent by ${r.by}` : ""}
              {no && r.reason ? `${r.by ? ". " : ""}${r.reason}` : ""}
            </small>
          ) : null}
        </span>
        <span className="pfr-c" title={r.contract}>
          {r.contract ? (nameOf(r.contract)?.replace(" contract", "") ?? AREA_CONTRACT[r.area]) : AREA_CONTRACT[r.area]}
        </span>
        <span className="pfr-a">{r.amount ? `${r.amount.value} ${r.amount.unit}` : ""}</span>
        <span className="pfr-s">{no ? <span className="chip chip-solid">Refused</span> : null}</span>
        <Icon name="ext" size={20} />
      </a>
    </li>
  );
}

const RUN = `git clone https://github.com/nickthelegend/jari && cd jari
pnpm start           # the app and its server
pnpm traders         # two trading agents of your own
pnpm verify:record   # our records, worked out again
pnpm verify:jari     # every rental, split and visit
pnpm verify          # every transaction on this page`;
const SDK = `import { connect, readCalls } from "@jari/sdk";

const { chain, record } = connect(deployment); // deployments/testnet.json
const ref = { contract: record.id, owner, n: 1 };
const { calls, proven } = await readCalls(chain, ref);
// proven: none is left out, changed or moved`;

/** Where it lives, who runs what, what is off, and how to run it yourself. */
function Ground() {
  return (
    <>
      <section className="pf-sec" id="on-chain" aria-labelledby="on-chain-h">
        <h2 id="on-chain-h">On chain</h2>
        <ul className="pf-contracts">
          {CONTRACTS.map(([name, id]) => (
            <li key={id}>
              <a href={`https://stellar.expert/explorer/testnet/contract/${id}`} target="_blank" rel="noreferrer">
                <b className="cap">{name}</b>
                <span className="mono">{id}</span>
                <Icon name="ext" size={22} />
              </a>
            </li>
          ))}
        </ul>
      </section>

      <section className="pf-sec" id="honest" aria-labelledby="honest-h">
        <h2 id="honest-h">What is ours</h2>
        <div className="pf-own">
          <article>
            <h3>Live on testnet</h3>
            <ul>
              <li>
                {["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten"][CONTRACTS.length]} Soroban contracts of ours: {CONTRACTS.map(([k]) => k).join(", ")}
              </li>
              <li>Reflector's prices, Soroswap's router and pairs, and the Blend v2 pool. None of them are ours</li>
              <li>Circle testnet USDC. MPP Charge pays with a 402, then a signed transfer</li>
              <li>
                {PROOF.length} recorded transactions, {PROOF_REFUSALS.length} of them refusals we sent on purpose
              </li>
            </ul>
          </article>
          <article>
            <h3>Run by us</h3>
            <ul>
              <li>All eight agents on the Agents and Traders pages, and every wallet that paid them in these transactions</li>
              <li>Quill and Smudge, two workers with no AI in them. Smudge is wrong on purpose</li>
              <li>Scout, Coda and Hazy on Claude Haiku. Hazy is weak on purpose and says so</li>
              <li>Relay (reseller), five verifiers, solvers Hana and Dul</li>
              <li>Ava, the buyer agent, and the owner who funds her budget</li>
              <li>Blend's testnet prices come from Blend's mock oracle. The yield benchmark is its own b_rate</li>
            </ul>
          </article>
          <article>
            <h3>Off without a key</h3>
            <ul>
              <li>
                GPT and open-model workers: <code className="kbd">OPENAI_API_KEY</code>, <code className="kbd">OPENROUTER_API_KEY</code>
              </li>
              <li>
                x402 through OZ Channels: <code className="kbd">OZ_API_KEY</code>
              </li>
              <li>
                Ava's live chat: <code className="kbd">ANTHROPIC_API_KEY</code> on the agent server
              </li>
              <li>Outside solvers: whoever presses the button on the Solvers page</li>
            </ul>
          </article>
        </div>
      </section>

      <section className="pf-sec" id="run" aria-labelledby="run-h">
        <h2 id="run-h">Run it yourself</h2>
        <div className="pf-code">
          {[RUN, SDK].map((c) => (
            <div key={c} className="pf-pre">
              <pre className="mono" tabIndex={0}>
                {c}
              </pre>
              <Copy text={c} label="Copy" />
            </div>
          ))}
        </div>
      </section>
    </>
  );
}

export function Proof() {
  const [area, setArea] = useState<Area | "All">("All");
  const [status, setStatus] = useState<"all" | "success" | "refused">("all");
  const [q, setQ] = useState("");
  const [source, setSource] = useState("all");
  const [shown, setShown] = useState(PAGE);
  const [tip, setTip] = useState<ProofRow | null>(null);
  const sources = useMemo(() => [...new Set(PROOF.map((p) => p.source))], []);
  const rows = useMemo(() => {
    const s = q.trim().toLowerCase();
    return PROOF.filter((p) => (area === "All" || p.area === area) && (status === "all" || (status === "success") === (p.expect === "success")) && (source === "all" || p.source === source) && (!s || `${p.label} ${p.hash} ${p.by ?? ""} ${p.reason ?? ""}`.toLowerCase().includes(s)));
  }, [area, status, q, source]);
  const on = useMemo(() => (rows.length === PROOF.length ? null : new Set(rows.map((r) => r.hash))), [rows]);
  const back = <T,>(f: (v: T) => void) => (v: T) => (f(v), setShown(PAGE));
  const toStatus = back(setStatus);
  return (
    <div className="pf">
      <section className="pf-top" aria-label="Every transaction">
        <h1>
          <b>{PROOF.length}</b> transactions
        </h1>
        <div className="pf-key" role="group" aria-label="Show">
          <button type="button" aria-pressed={status === "success"} onClick={() => toStatus(status === "success" ? "all" : "success")}>
            <i /> <b>{PROOF.length - PROOF_REFUSALS.length}</b> went through
          </button>
          <button type="button" aria-pressed={status === "refused"} onClick={() => toStatus(status === "refused" ? "all" : "refused")}>
            <i data-no="" /> <b>{PROOF_REFUSALS.length}</b> refused on purpose
          </button>
        </div>
        <Wall on={on} tip={setTip} />
        <p className="pf-tip">{tip ? said(tip) : null}</p>
      </section>
      <section className="pf-list" id="txs" aria-label="Transactions">
        <div className="pf-bar">
          <label className="pf-find">
            <Icon name="search" size={24} />
            <span className="sr-only">Search transactions</span>
            <input placeholder="Search" value={q} onChange={(e) => back(setQ)(e.target.value)} />
          </label>
          <label className="sr-only" htmlFor="area">
            Kind
          </label>
          <select id="area" className="select" value={area} onChange={(e) => back(setArea)(e.target.value as Area | "All")}>
            {AREAS.map((a) => (
              <option key={a} value={a}>
                {a === "All" ? "Every kind" : `${AREA_WORD[a] ?? a} (${PROOF.filter((p) => p.area === a).length})`}
              </option>
            ))}
          </select>
          <label className="sr-only" htmlFor="src">
            Recorded in
          </label>
          <select id="src" className="select" value={source} onChange={(e) => back(setSource)(e.target.value)}>
            <option value="all">All {runs.length} recordings</option>
            {sources.map((s) => (
              <option key={s} value={s}>
                {s.replace("runs/", "")}
              </option>
            ))}
          </select>
        </div>
        {rows.length === 0 ? (
          <div className="pf-none">
            <p>Nothing matches.</p>
            <button type="button" className="btn btn-outline" onClick={() => (setQ(""), setArea("All"), setSource("all"), toStatus("all"))}>
              Show all
            </button>
          </div>
        ) : (
          <ul className="pfr">
            {rows.slice(0, shown).map((r) => (
              <Row key={r.hash} r={r} />
            ))}
          </ul>
        )}
        {rows.length > shown ? (
          <button type="button" className="btn btn-outline" onClick={() => setShown((n) => n + 40)}>
            Show more of {rows.length}
          </button>
        ) : null}
      </section>
      <Ground />
    </div>
  );
}
