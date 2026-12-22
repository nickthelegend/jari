/** /solvers: the open solver registry (team-run labelled), stats from reputation, solver-sdk quick start and the outside-solver call. */
import { Link } from "react-router";
import { agentsByRole, intents, Role, useChain } from "../data/chain";
import { Addr, Avatar, BtnIco, Icon, TeamRun } from "../ui/primitives";
import { SceneHead } from "../ui/SceneHead";
import { SolverRace } from "../ui/SolverRace";
import { EmptyState, ErrorState, LoadingRows } from "../ui/States";
import { units, unixDate } from "../data/format";
import { D, REC_INTENTS, tokenName } from "../data/recorded";

const ARGS: Record<string, string> = Object.values(REC_INTENTS).reduce((a, r) => ({ ...a, ...(r.solverArgs ?? {}) }), {} as Record<string, string>);

export function Solvers() {
  const q = useChain(`agents:${Role.Solver}`, () => agentsByRole(Role.Solver));
  const rows = q.data ?? [];
  const iq = useChain("intents", intents);
  /** What each solver added for traders over the reference, per token it delivered. */
  const added = (who: string) => {
    const m = new Map<string, bigint>();
    for (const i of iq.data?.swaps ?? []) if (i.winner === who && i.status === "Settled") m.set(i.tokenOut, (m.get(i.tokenOut) ?? 0n) + i.userOut - i.reference);
    return [...m].map(([t, v]) => `${units(v, v < 1_000_000n ? 5 : 2)} ${tokenName(t)}`).join(", ") || "nothing yet";
  };
  const wins = rows.reduce((a, r) => a + r.rep.wins, 0);
  const outside = rows.filter((r) => !r.info.runByTeam).length;
  const n = (v: number) => (q.status === "ok" ? v : <span className="fig-wait" />);
  return (
    <div className="page">
      <SceneHead
        art="solvers-race"
        title="Solvers"
        actions={
          <>
            <a href="#race" className="btn btn-primary">
              Run a solver <BtnIco />
            </a>
            <Link to="/swap" className="btn btn-outline">
              See open intents
            </Link>
          </>
        }
        figures={[
          { label: "registered", value: n(rows.length) },
          { label: "intents won", value: n(wins) },
          { label: "missed settles", value: n(rows.reduce((a, r) => a + r.rep.defaults, 0)) },
        ]}
      >
        Anyone can bid on a swap. You're paid a share of what you add, and nothing if you add nothing.
      </SceneHead>
      <div className="wrap">
        <div id="race" className="race-at">
          <SolverRace />
        </div>
        <section className="section-tight" aria-label="Registry">
          <h2 className="h2">On the registry</h2>
          {q.status === "loading" ? <LoadingRows rows={2} height={64} label="Reading the solver registry…" /> : null}
          {q.status === "error" ? <ErrorState title="Registry read failed" error={q.error} retry={q.retry} /> : null}
          {q.status === "ok" && rows.length === 0 ? <EmptyState art="empty-solvers" title="No solver registered yet" /> : null}
          {rows.length ? (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Solver</th>
                    <th>How it searches</th>
                    <th className="r">Wins</th>
                    <th className="r">Defaults</th>
                    <th className="r">Added for traders</th>
                    <th>Registered</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.info.who}>
                      <td>
                        <span className="cell-link">
                          <Avatar name={r.info.name} size={32} />
                          <span>
                            <span className="strong">{r.info.name}</span> {r.info.runByTeam ? <TeamRun /> : <span className="chip chip-pass">outside</span>}
                            <br />
                            <Addr a={r.info.who} plain copy />
                          </span>
                        </span>
                      </td>
                      <td className="mono small">{ARGS[r.info.name] ?? r.info.model}</td>
                      <td className="r mono">{r.rep.wins}</td>
                      <td className="r mono">{r.rep.defaults}</td>
                      <td className="r mono kaki">{iq.status === "ok" ? added(r.info.who) : "…"}</td>
                      <td className="small">{unixDate(r.info.registeredAt).slice(0, 10)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </section>

        <div className="two-col section-tight">
          <section>
            <h2 className="h2">Or from a terminal</h2>
            <p className="small muted">One command, no key and no wallet: the same run as the button above, printed step by step.</p>
            <pre className="cmd mono">
              <span aria-hidden="true">$ </span>pnpm solver:try
            </pre>
            <h3 className="h3 solver-keep">Keep one running with your own key</h3>
            <p className="small muted">@pumasi/solver-sdk reads the whole Soroswap pair graph from ledger entries, searches routes up to 3 hops with split legs, bids and settles. Your key stays in the stellar CLI keystore.</p>
            <pre className="code mono">{`git clone <repo> && cd pumasi && pnpm install && pnpm build
stellar keys generate my-solver --network testnet --fund
stellar contract invoke --id ${D.contracts.registry.contract.slice(0, 8)}… \\
  --source my-solver --network testnet -- \\
  register --who my-solver --role 1 --name "My solver" \\
  --endpoint '""' --model graph --price 0 --run_by_team false
pnpm solver --identity my-solver --name "My solver" --strategy graph`}</pre>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Strategy</th>
                    <th>Search</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td className="mono">direct</td>
                    <td className="small">Only the intent's reference path.</td>
                  </tr>
                  <tr>
                    <td className="mono">split</td>
                    <td className="small">Reference path plus the best 1- and 2-hop alternatives, split over up to 4 legs (Hana).</td>
                  </tr>
                  <tr>
                    <td className="mono">graph</td>
                    <td className="small">Every simple path up to 3 hops over all Soroswap pairs, split over up to 4 legs (Dul).</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>
          <section id="outside" className="outside-card">
            <h2 className="h2">{outside ? "Join the outside solvers" : "Be the first outside solver"}</h2>
            <p className="small">{outside ? `${outside} registered so far that we do not run.` : "None is registered yet, and none is faked."} Register with your own key and your wins, defaults and surplus show up here, read from the same registry.</p>
            <ul className="outside-list small">
              <li>
                <Icon name="check" size={16} className="pass" /> Paid only from (delivered minus reference) × the intent's solver share
              </li>
              <li>
                <Icon name="check" size={16} className="pass" /> A bad hop only lowers delivered, which reverts your whole settle
              </li>
              <li>
                <Icon name="check" size={16} className="pass" /> Failing to settle in the fill window is recorded as a default
              </li>
            </ul>
            <pre className="cmd mono break">
              <span aria-hidden="true">$ </span>pnpm solver --identity my-solver --intent 0 --plan-only
            </pre>
            <Link to="/swap" className="btn btn-primary btn-sm">
              See open intents <BtnIco />
            </Link>
            <img src="/art/route-graph.webp" alt="" className="outside-art" loading="lazy" />
          </section>
        </div>
      </div>
    </div>
  );
}
