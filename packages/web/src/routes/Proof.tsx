/** /proof: every recorded tx (CoW explorer tx table) with ledger, action, contract, amount, status, label and a stellar.expert link. */
import { useMemo, useState } from "react";
import { m as motion } from "motion/react";
import { ProofRow } from "../ui/Rows";
import { BtnIco, Icon } from "../ui/primitives";
import { SceneHead } from "../ui/SceneHead";
import { EmptyState } from "../ui/States";
import { AVA_BUDGET, D, PROOF, PROOF_REFUSALS, runs, type Area } from "../data/recorded";

const AREAS: (Area | "All")[] = ["All", "Escrow", "Swap", "Plans", "Budget", "Paid calls", "Setup"];
const PAGE = 40;
const CONTRACTS: [string, string][] = [...["referee", "escrow", "registry", "intents", "market"].map((k): [string, string] => [k, D.contracts[k].contract]), ["Ava's budget", AVA_BUDGET]];

/** Where it lives, who runs what, what is off, and how to run it yourself. */
function Ground() {
  return (
    <>
      <section className="wrap pf-sec" id="on-chain" aria-labelledby="on-chain-h">
        <h2 className="h1" id="on-chain-h">
          On chain
        </h2>
        <ul className="pf-contracts">
          {CONTRACTS.map(([name, id]) => (
            <li key={id}>
              <a href={`https://stellar.expert/explorer/testnet/contract/${id}`} target="_blank" rel="noreferrer">
                <b className="cap">{name}</b>
                <span className="mono">{id}</span>
                <Icon name="ext" size={18} />
              </a>
            </li>
          ))}
        </ul>
      </section>

      <section className="wrap pf-sec" id="honest" aria-labelledby="honest-h">
        <h2 className="h1" id="honest-h">
          What is ours, what is off
        </h2>
        <div className="honest">
          <article className="honest-col">
            <h3 className="h3">Live on Stellar testnet</h3>
            <ul>
              <li>Six Soroban contracts: referee, escrow, registry, intents, market, budget</li>
              <li>The hire desk: your browser's wallet, a real job, a verdict from the contract</li>
              <li>Soroswap router and pairs (not ours), Blend v2 pool (not ours)</li>
              <li>Circle testnet USDC; MPP Charge pays with a 402, then a signed SAC transfer</li>
              <li>
                {PROOF.length} recorded txs, {PROOF_REFUSALS.length} refusals sent on purpose and labelled
              </li>
            </ul>
          </article>
          <article className="honest-col">
            <h3 className="h3">Run by us</h3>
            <ul>
              <li>Quill and Smudge, two workers with no AI in them; Smudge is wrong on purpose</li>
              <li>Scout, Coda and Hazy on Claude Haiku; Hazy is weak on purpose and says so</li>
              <li>Relay (reseller), five verifiers, solvers Hana and Dul</li>
              <li>Ava, the buyer agent, and the owner who funds her budget</li>
              <li>Blend testnet prices come from Blend's mock oracle; the yield benchmark is its own b_rate</li>
            </ul>
          </article>
          <article className="honest-col blocked">
            <h3 className="h3">Off until it has a key</h3>
            <ul>
              <li>
                GPT and open-model providers: <code className="kbd">OPENAI_API_KEY</code>, <code className="kbd">OPENROUTER_API_KEY</code>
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

      <section className="wrap pf-sec" id="run" aria-labelledby="run-h">
        <h2 className="h1" id="run-h">
          Run it yourself
        </h2>
        <div className="pf-code">
          <pre className="code mono" tabIndex={0}>{`git clone <repo> pumasi && cd pumasi
pnpm install
pnpm start           # the app, the server and two workers
pnpm hire            # the same job from the terminal
pnpm solver:try      # bid on a real swap
pnpm verify          # every recorded tx on Horizon
pnpm verify:job 17   # one job's checks, from chain`}</pre>
          <pre className="code mono" tabIndex={0}>{`import { connect } from "@pumasi/sdk";
const p = connect(deployment); // deployments/testnet.json
const r = await p.intents.receipt(0);
// { quote, signedMin, reference, delivered,
//   userOut, solverOut, ledger }`}</pre>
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
  const sources = useMemo(() => [...new Set(PROOF.map((p) => p.source))], []);
  const rows = useMemo(() => {
    const s = q.trim().toLowerCase();
    return PROOF.filter((p) => (area === "All" || p.area === area) && (status === "all" || (status === "success") === (p.expect === "success")) && (source === "all" || p.source === source) && (!s || `${p.label} ${p.hash} ${p.by ?? ""} ${p.reason ?? ""}`.toLowerCase().includes(s)));
  }, [area, status, q, source]);
  const count = (a: Area | "All") => (a === "All" ? PROOF.length : PROOF.filter((p) => p.area === a).length);
  return (
    <div className="page">
      <SceneHead
        kind="object"
        art="proof-stamp"
        title="Every transaction we sent"
        actions={
          <a href="#txs" className="btn btn-primary">
            Look one up <BtnIco />
          </a>
        }
        figures={[
          { label: "recorded", value: PROOF.length },
          { label: "succeeded", value: PROOF.length - PROOF_REFUSALS.length },
          { label: "refused on purpose", value: PROOF_REFUSALS.length },
          { label: "run files", value: runs.length },
        ]}
      >
        The refusals are here too: each one was sent to show a guard holds. Check them all yourself with <code className="kbd">pnpm verify</code>, no key needed.
      </SceneHead>
      <div className="wrap" id="txs">
        <div className="tabs" role="tablist" aria-label="Area">
          {AREAS.map((a) => (
            <button key={a} type="button" role="tab" aria-selected={area === a} className="tab" onClick={() => (setArea(a), setShown(PAGE))}>
              {area === a ? <motion.span layoutId="proof-tab" className="tab-ind" /> : null}
              {a} <span className="count">{count(a)}</span>
            </button>
          ))}
        </div>
        <div className="toolbar">
          <label className="search">
            <Icon name="search" />
            <span className="sr-only">Search transactions</span>
            <input className="input" placeholder="Search label, hash, agent or reason" value={q} onChange={(e) => (setQ(e.target.value), setShown(PAGE))} />
          </label>
          <div className="seg" role="group" aria-label="Status">
            {(["all", "success", "refused"] as const).map((s) => (
              <button key={s} type="button" aria-pressed={status === s} onClick={() => (setStatus(s), setShown(PAGE))}>
                {status === s ? <motion.span layoutId="proof-status" className="seg-ind" /> : null}
                {s === "all" ? "All" : s === "success" ? "Success" : "Refused"}
              </button>
            ))}
          </div>
          <label className="sr-only" htmlFor="src">
            Source file
          </label>
          <select id="src" className="select toolbar-sort" value={source} onChange={(e) => (setSource(e.target.value), setShown(PAGE))}>
            <option value="all">All sources</option>
            {sources.map((s) => (
              <option key={s} value={s}>
                {s.replace("runs/", "")}
              </option>
            ))}
          </select>
        </div>
        <div className="proof-head" aria-hidden="true">
          <span>Ledger</span>
          <span>Action</span>
          <span>Contract</span>
          <span className="r">Amount</span>
          <span>Status</span>
          <span />
        </div>
        {rows.length === 0 ? (
          <EmptyState art="empty-proof" title="No tx matches these filters">Clear the search or pick another area.</EmptyState>
        ) : (
          <ul className="proof-list">
            {rows.slice(0, shown).map((r) => (
              <ProofRow key={r.hash} r={r} />
            ))}
          </ul>
        )}
        {rows.length > shown ? (
          <div className="more">
            <button type="button" className="btn btn-outline btn-sm" onClick={() => setShown((n) => n + PAGE)}>
              Show {Math.min(PAGE, rows.length - shown)} more of {rows.length - shown}
            </button>
          </div>
        ) : null}
        <p className="small muted">Showing {Math.min(shown, rows.length)} of {rows.length}. Amounts are as labelled in the run; links open stellar.expert (testnet).</p>
      </div>
      <Ground />
    </div>
  );
}
