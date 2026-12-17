/** /solvers: the open solver registry (team-run labelled), stats from reputation, solver-sdk quick start and the outside-solver call. */
import { Link } from "react-router";
import { agentsByRole, Role, useChain } from "../data/chain";
import { Addr, Avatar, Icon, SectionIndex, TeamRun } from "../ui/primitives";
import { EmptyState, ErrorState, LoadingRows } from "../ui/States";
import { StatStrip } from "../ui/StatStrip";
import { units, unixDate } from "../data/format";
import { D, REC_INTENTS } from "../data/recorded";

const ARGS: Record<string, string> = Object.values(REC_INTENTS).reduce((a, r) => ({ ...a, ...(r.solverArgs ?? {}) }), {} as Record<string, string>);

export function Solvers() {
  const q = useChain(`agents:${Role.Solver}`, () => agentsByRole(Role.Solver));
  const rows = q.data ?? [];
  const wins = rows.reduce((a, r) => a + r.rep.wins, 0);
  const paid = rows.reduce((a, r) => a + r.rep.surplusPaid, 0n);
  const outside = rows.filter((r) => !r.info.runByTeam).length;
  return (
    <div className="page">
      <div className="wrap">
        <div className="page-head">
          <div>
            <h1 className="h1">Solvers</h1>
            <p className="lede">Anyone can register as a solver and bid on swap intents. The contract pays a solver only its share of the surplus it delivered over the reference. Both solvers today are run by the Pumasi team and say so on chain.</p>
          </div>
          <a href="#outside" className="btn btn-primary btn-sm">
            Be the first outside solver
          </a>
        </div>
        <StatStrip
          compact
          stats={[
            { label: "Registered solvers", value: q.status === "ok" ? rows.length : null, error: q.error, source: "registry.list(role 1)" },
            { label: "Outside solvers", value: q.status === "ok" ? outside : null, error: q.error, source: "run_by_team = false" },
            { label: "Intents won", value: q.status === "ok" ? wins : null, error: q.error, source: "registry rep.wins" },
            { label: "Surplus paid to users", value: q.status === "ok" ? units(paid, 2) : null, unit: "XLM", error: q.error, source: "registry rep.surplus_paid", tone: "kaki" },
          ]}
        />
        <section className="section-tight" aria-label="Registry">
          {q.status === "loading" ? <LoadingRows rows={2} height={64} label="Reading the solver registry…" /> : null}
          {q.status === "error" ? <ErrorState title="Registry read failed" error={q.error} retry={q.retry} /> : null}
          {q.status === "ok" && rows.length === 0 ? <EmptyState title="No solver registered yet" /> : null}
          {rows.length ? (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Solver</th>
                    <th>Strategy (recorded run)</th>
                    <th className="r">Wins</th>
                    <th className="r">Defaults</th>
                    <th className="r">Surplus paid to users</th>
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
                      <td className="r mono kaki">{units(r.rep.surplusPaid, 4)} XLM</td>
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
            <SectionIndex n={1} of={2} name="Quick start" />
            <h2 className="h2">Run your own solver</h2>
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
          <section id="outside" className="outside-card dots">
            <SectionIndex n={2} of={2} name="Open seat" />
            <h2 className="h2">Be the first outside solver</h2>
            <p className="small">No outside solver is registered yet, and none is faked. Register with your own key and your wins, defaults and surplus show up here, read from the same registry.</p>
            <ul className="outside-list small">
              <li>
                <Icon name="check" size={16} className="pass" /> Paid only from (delivered − reference) × the intent's solver share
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
              See open intents
            </Link>
          </section>
        </div>
      </div>
    </div>
  );
}
