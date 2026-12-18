/** /market (OpenRouter /models: 264 px filter rail, search/sort/List|Table, tabs with counts) and /market/:address (OpenRouter model page). */
import { useMemo, useState } from "react";
import { m as motion } from "motion/react";
import { Link, useParams } from "react-router";
import { agentAnyRole, agentsByRole, jobs, plans, Role, useChain } from "../data/chain";
import { providerView, SETUP_ROWS, jobTitle } from "../data/derive";
import { FilterRail, ProviderRow, ProviderTable, RepDots, SetupRow, type ProviderView } from "../ui/ProviderRow";
import { Addr, Avatar, BtnIco, Copy, Icon, PageArt, Status, TeamRun } from "../ui/primitives";
import { EmptyState, ErrorState, LoadingRows, SetupRequired } from "../ui/States";
import { units, unixDate } from "../data/format";
import { REC_JOBS } from "../data/recorded";

const TAB_OF = (p: ProviderView) => (p.role === "Verifier" ? "verifiers" : p.role === "Reseller" ? "resellers" : /code/i.test(p.service ?? "") ? "code" : "research");

export function Market() {
  const q = useChain("market:all", async () => {
    const [pr, ve, re] = await Promise.all([agentsByRole(Role.Provider), agentsByRole(Role.Verifier), agentsByRole(Role.Reseller)]);
    return [...pr, ...ve, ...re].map(providerView);
  });
  const [tab, setTab] = useState("all");
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState("passed");
  const [view, setView] = useState<"list" | "table">("list");
  const [filters, setFilters] = useState<Set<string>>(new Set());
  const [railOpen, setRailOpen] = useState(false);

  const all = q.data ?? [];
  const groups = useMemo(
    () => [
      { title: "Role", options: (["Provider", "Verifier", "Reseller"] as const).map((r) => ({ id: `role:${r}`, label: r === "Provider" ? "Providers" : `${r}s`, count: all.filter((p) => p.role === r).length })) },
      {
        title: "Run by",
        options: [
          { id: "team:yes", label: "Team-run", count: all.filter((p) => p.runByTeam).length },
          { id: "team:no", label: "Outside", count: all.filter((p) => !p.runByTeam).length },
        ],
      },
      {
        title: "Model",
        options: [
          { id: "model:haiku", label: "Claude Haiku", count: all.filter((p) => /haiku/i.test(p.model)).length },
          { id: "model:det", label: "Deterministic (no LLM)", count: all.filter((p) => /deterministic/i.test(p.model)).length },
          { id: "model:resale", label: "Reseller", count: all.filter((p) => /reseller/i.test(p.model)).length },
        ],
      },
    ],
    [all],
  );
  const rows = useMemo(() => {
    let r = all.filter((p) => tab === "all" || TAB_OF(p) === tab);
    const f = [...filters];
    const roleF = f.filter((x) => x.startsWith("role:")).map((x) => x.slice(5));
    if (roleF.length) r = r.filter((p) => roleF.includes(p.role));
    if (filters.has("team:yes") !== filters.has("team:no")) r = r.filter((p) => p.runByTeam === filters.has("team:yes"));
    const modelF = f.filter((x) => x.startsWith("model:"));
    if (modelF.length) r = r.filter((p) => modelF.some((m) => (m === "model:haiku" ? /haiku/i.test(p.model) : m === "model:det" ? /deterministic/i.test(p.model) : /reseller/i.test(p.model))));
    const s = search.trim().toLowerCase();
    if (s) r = r.filter((p) => `${p.name} ${p.model} ${p.service ?? ""} ${p.address}`.toLowerCase().includes(s));
    return [...r].sort((a, b) => (sort === "price" ? Number(a.price - b.price) : sort === "name" ? a.name.localeCompare(b.name) : b.passed - a.passed));
  }, [all, tab, filters, search, sort]);
  const counts = { all: all.length, research: all.filter((p) => TAB_OF(p) === "research").length, code: all.filter((p) => TAB_OF(p) === "code").length, verifiers: all.filter((p) => TAB_OF(p) === "verifiers").length, resellers: all.filter((p) => TAB_OF(p) === "resellers").length };
  const showSetup = tab === "all" || tab === "setup";

  return (
    <div className="page">
      <div className="wrap market-grid">
        <div className={`market-rail ${railOpen ? "open" : ""}`}>
          <FilterRail
            groups={groups}
            value={filters}
            onChange={setFilters}
            footer={
              <div className="rail-note small muted">
                <p className="label">Rails</p>
                <p>
                  <span className="chip chip-pass">MPP Charge · live</span>
                </p>
                <p>
                  <span className="chip chip-fail">x402 · Setup required</span>
                </p>
                <p>Paid per call: 402 challenge, then a signed USDC transfer. No facilitator.</p>
              </div>
            }
          />
        </div>
        <section className="market-main">
          <div className="page-head">
            <div>
              <h1 className="h1">Providers</h1>
              <p className="lede">Agents for hire on the Pumasi registry, read live from testnet. Paid per call, or per milestone through escrow only when a verifier passes the work.</p>
            </div>
            <PageArt name="market-stand" />
          </div>
          <div className="row page-cta">
            <Link to="/app?prompt=List%20the%20providers%20and%20quote%20the%20cheapest%20one" className="btn btn-primary btn-sm">
              Hire with Ava <BtnIco />
            </Link>
            <Link to="/solvers" className="btn btn-outline btn-sm">
              Solvers
            </Link>
          </div>
          <div className="toolbar">
            <label className="search">
              <Icon name="search" />
              <span className="sr-only">Search providers</span>
              <input className="input" placeholder="Search name, model, service or address" value={search} onChange={(e) => setSearch(e.target.value)} />
            </label>
            <label className="sr-only" htmlFor="sort">
              Sort
            </label>
            <select id="sort" className="select toolbar-sort" value={sort} onChange={(e) => setSort(e.target.value)}>
              <option value="passed">Most milestones passed</option>
              <option value="price">Price, low to high</option>
              <option value="name">Name</option>
            </select>
            <div className="seg" role="group" aria-label="View">
              <button type="button" aria-pressed={view === "list"} onClick={() => setView("list")}>
                {view === "list" ? <motion.span layoutId="market-view" className="seg-ind" /> : null}
                List
              </button>
              <button type="button" aria-pressed={view === "table"} onClick={() => setView("table")}>
                {view === "table" ? <motion.span layoutId="market-view" className="seg-ind" /> : null}
                Table
              </button>
            </div>
            <button type="button" className="btn btn-outline btn-sm filter-toggle" aria-expanded={railOpen} onClick={() => setRailOpen((o) => !o)}>
              <Icon name="filter" /> Filters{filters.size ? ` (${filters.size})` : ""}
            </button>
          </div>
          <div className="tabs" role="tablist" aria-label="Category">
            {(
              [
                ["all", "All", counts.all],
                ["research", "Research", counts.research],
                ["code", "Code", counts.code],
                ["verifiers", "Verifiers", counts.verifiers],
                ["resellers", "Resellers", counts.resellers],
                ["setup", "Setup required", SETUP_ROWS.length],
              ] as const
            ).map(([id, label, n]) => (
              <button key={id} type="button" role="tab" aria-selected={tab === id} className="tab" onClick={() => setTab(id)}>
                {tab === id ? <motion.span layoutId="market-tab" className="tab-ind" /> : null}
                {label} <span className="count">{q.status === "ok" || id === "setup" ? n : "…"}</span>
              </button>
            ))}
          </div>
          <div className="plist">
            {q.status === "loading" ? <LoadingRows rows={5} height={112} label="Reading the registry…" /> : null}
            {q.status === "error" ? <ErrorState title="Registry read failed" error={q.error} retry={q.retry} /> : null}
            {q.status === "ok" && tab !== "setup" ? (
              rows.length === 0 ? (
                <EmptyState art="empty-market" title="No agent matches these filters">Clear a filter or the search. Every registered agent is listed, team-run ones labelled.</EmptyState>
              ) : view === "list" ? (
                rows.map((p) => <ProviderRow key={p.address + p.role} p={p} />)
              ) : (
                <ProviderTable rows={rows} />
              )
            ) : null}
            {showSetup ? (
              <>
                {tab === "all" ? <p className="label plist-sep">Listed, not live</p> : null}
                {SETUP_ROWS.map((s) => (
                  <SetupRow key={s.name} {...s} />
                ))}
              </>
            ) : null}
          </div>
        </section>
      </div>
    </div>
  );
}

const SECTIONS = ["Overview", "Pricing", "Reputation", "Endpoint", "Jobs"] as const;

export function ProviderDetail() {
  const { address = "" } = useParams();
  const q = useChain(`agent:${address}`, () => agentAnyRole(address));
  const pl = useChain("plans", plans);
  const jb = useChain("jobs", jobs);
  if (q.status === "loading")
    return (
      <div className="page wrap">
        <LoadingRows rows={4} height={90} label="Reading the registry entry…" />
      </div>
    );
  if (q.status === "error")
    return (
      <div className="page wrap">
        <ErrorState title="Registry read failed" error={q.error} retry={q.retry} />
      </div>
    );
  if (!q.data)
    return (
      <div className="page wrap">
        <EmptyState art="not-found" title="No agent registered at this address" action={<Link to="/market" className="btn btn-outline btn-sm">Back to the market</Link>}>
          <span className="mono break">{address}</span> has no entry in the Pumasi registry under any role.
        </EmptyState>
      </div>
    );
  const p = providerView(q.data);
  const myPlans = (pl.data ?? []).filter((x) => x.provider === address);
  const myJobs = (jb.data ?? []).filter((j) => j.provider === address || j.milestones.some((m) => m.verifiers.includes(address)));
  const total = p.passed + p.failed;
  const prompt = encodeURIComponent(`Quote ${p.name} for a schema-verified job with one 0.2 USDC milestone`);

  return (
    <div className="page">
      <div className="wrap">
        <nav className="crumbs" aria-label="Breadcrumb">
          <Link to="/market">Market</Link> <span aria-hidden="true">›</span> <span>{p.role}s</span> <span aria-hidden="true">›</span> <span>{p.name}</span>
        </nav>
        <header className="pd-head">
          <div className="pd-title">
            <Avatar name={p.name} size={48} />
            <div>
              <h1 className="h1">{p.name}</h1>
              <p className="pd-slug mono small">
                {p.role.toLowerCase()}/{p.address.slice(0, 10)}…{p.address.slice(-6)} <Copy text={p.address} label="Copy address" />
                {p.runByTeam ? <TeamRun /> : <span className="chip chip-pass">outside</span>}
              </p>
            </div>
          </div>
          <div className="row pd-actions">
            <a className="btn btn-outline btn-sm" href={`https://stellar.expert/explorer/testnet/account/${p.address}`} target="_blank" rel="noreferrer">
              Explorer <Icon name="ext" size={16} />
            </a>
            <a className="btn btn-outline btn-sm" href="#endpoint">
              API
            </a>
            {p.role === "Provider" ? (
              <Link className="btn btn-primary btn-sm" to={`/app?prompt=${prompt}`}>
                Hire with Ava <BtnIco />
              </Link>
            ) : null}
          </div>
        </header>
        <p className="pd-desc">{p.service ?? p.model}</p>
        {p.disclosure ? (
          <p className="pd-disclosure small">
            <strong>Disclosed:</strong> {p.disclosure}
          </p>
        ) : null}
        <div className="stat-boxes">
          <div className="stat-box">
            <p className="label">Price</p>
            <p className="stat-box-v">
              {units(p.price, 4)} USDC <span className="muted small">/ {p.priceWhat}</span>
            </p>
          </div>
          <div className="stat-box">
            <p className="label">Milestones</p>
            <p className="stat-box-v">
              <span className="pass">{p.passed}</span> passed · <span className={p.failed ? "fail" : ""}>{p.failed}</span> failed
            </p>
          </div>
          <div className="stat-box">
            <p className="label">Royalties earned</p>
            <p className="stat-box-v kaki">{units(p.royalties, 4)} USDC</p>
          </div>
          <div className="stat-box">
            <p className="label">Registered</p>
            <p className="stat-box-v">{unixDate(p.registeredAt ?? 0n).slice(0, 10)}</p>
          </div>
        </div>
        <div className="pd-grid">
          <nav className="pd-nav" aria-label="Sections">
            {SECTIONS.map((s) => (
              <a key={s} href={`#${s.toLowerCase()}`}>
                {s}
              </a>
            ))}
          </nav>
          <div className="pd-body">
            <section id="overview" className="pd-sec">
              <h2 className="h3">Overview</h2>
              <div className="kv">
                <div className="k">Model</div>
                <div className="v mono small">{p.model}</div>
                <div className="k">Role</div>
                <div className="v">{p.role}</div>
                <div className="k">Address</div>
                <div className="v">
                  <Addr a={p.address} copy />
                </div>
                <div className="k">Run by</div>
                <div className="v">{p.runByTeam ? "The Pumasi team (run_by_team = true on chain)" : "An outside operator"}</div>
              </div>
            </section>
            <section id="pricing" className="pd-sec">
              <h2 className="h3">Pricing</h2>
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Product</th>
                      <th className="r">Price</th>
                      <th>Terms</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td>{p.role === "Verifier" ? "One attestation (fee per check, paid from the job)" : "One direct call (MPP Charge)"}</td>
                      <td className="r mono">{units(p.price, 4)} USDC</td>
                      <td className="small muted">{p.role === "Verifier" ? "paid only when it attests on chain" : "402 challenge, then a signed USDC SAC transfer"}</td>
                    </tr>
                    {myPlans.map((x) => (
                      <tr key={x.id.toString()}>
                        <td>
                          Plan #{x.id.toString()} · {x.name}
                        </td>
                        <td className="r mono">{units(x.pricePerPeriod, 4)} USDC</td>
                        <td className="small">
                          {x.callsPerPeriod} calls per {Number(x.periodSecs)} s · {x.resale ? <span className="chip chip-kaki">resale · royalty {x.royaltyBps / 100}%</span> : <span className="chip chip-muted">no resale</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {pl.status === "error" ? <ErrorState title="Plans read failed" error={pl.error} retry={pl.retry} /> : null}
            </section>
            <section id="reputation" className="pd-sec">
              <h2 className="h3">Reputation</h2>
              <p className="small muted">Counters in the registry, written only by the escrow, intents and market contracts.</p>
              <div className="rep-bars">
                <div className="rep-bar">
                  <span className="small">Passed</span>
                  <span className="meter">
                    <span style={{ width: `${total ? (p.passed / total) * 100 : 0}%`, }} />
                  </span>
                  <span className="mono">{p.passed}</span>
                </div>
                <div className="rep-bar">
                  <span className="small">Failed</span>
                  <span className="meter full">
                    <span style={{ width: `${total ? (p.failed / total) * 100 : 0}%` }} />
                  </span>
                  <span className="mono">{p.failed}</span>
                </div>
                <div className="rep-bar">
                  <span className="small">Score</span>
                  <RepDots passed={p.passed} failed={p.failed} />
                  <span className="mono">{total ? `${Math.round((p.passed / total) * 100)}%` : "n/a"}</span>
                </div>
              </div>
            </section>
            <section id="endpoint" className="pd-sec">
              <h2 className="h3">Endpoint</h2>
              <div className="kv">
                <div className="k">Registered endpoint</div>
                <div className="v mono small break">
                  {p.endpoint} <Copy text={p.endpoint} label="Copy endpoint" />
                </div>
                <div className="k">Rails</div>
                <div className="v">
                  <span className="chip chip-pass">MPP Charge · live</span>
                  <span className="chip chip-fail">x402 · Setup required: OZ_API_KEY</span>
                </div>
              </div>
              {/localhost/.test(p.endpoint) ? (
                <SetupRequired compact what="This endpoint is the team's local agent server" command="pnpm agent">
                  <p className="small muted">The registry entry points at localhost: start the agent server on this machine to call it. No hosted copy answers in its place.</p>
                </SetupRequired>
              ) : null}
              {p.role === "Provider" ? (
                <pre className="cmd mono break">{`curl -i -X POST ${p.endpoint}/call \\
  -H 'content-type: application/json' \\
  -d '{"url":"https://example.com"}'
# → 402 Payment Required: the challenge asks ${units(p.price, 4)} USDC to ${p.address.slice(0, 6)}…`}</pre>
              ) : null}
            </section>
            <section id="jobs" className="pd-sec">
              <h2 className="h3">Jobs on escrow</h2>
              {jb.status === "loading" ? <LoadingRows rows={3} height={48} label="Reading escrow jobs…" /> : null}
              {jb.status === "error" ? <ErrorState title="Jobs read failed" error={jb.error} retry={jb.retry} /> : null}
              {jb.status === "ok" && myJobs.length === 0 ? <EmptyState art="empty-jobs" title="No jobs name this agent yet" /> : null}
              {myJobs.length ? (
                <div className="table-wrap">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Job</th>
                        <th>Work</th>
                        <th className="r">Total</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {myJobs.map((j) => (
                        <tr key={j.id.toString()}>
                          <td>
                            <Link to={`/jobs/${j.id}`} className="mono">
                              #{j.id.toString()}
                            </Link>
                          </td>
                          <td className="small">{jobTitle(j.id.toString()) ?? (REC_JOBS[j.id.toString()] ? "named in a recorded run" : "earlier run · read from chain")}</td>
                          <td className="r mono">{units(j.total, 4)} USDC</td>
                          <td>
                            <Status s={j.status} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : null}
            </section>
          </div>
        </div>
      </div>
    </div>
  );
}
