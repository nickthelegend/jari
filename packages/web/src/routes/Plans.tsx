/** /plans: plans, subscriptions and resale (Stripe-like plan cards + a royalty ledger). Plans and channels read live; settles from the recorded runs. */
import { Link } from "react-router";
import { agentAnyRole, allocation, channels, plans, subCount, useChain, type Plan } from "../data/chain";
import { RoyaltyRow } from "../ui/Rows";
import { Addr, Avatar, BtnIco, Icon, Status, TeamRun, Tilt, TxLink } from "../ui/primitives";
import { SceneHead } from "../ui/SceneHead";
import { EmptyState, ErrorState, LoadingRows } from "../ui/States";
import { units } from "../data/format";
import { D, PROOF, ROYALTIES, isTeam, mainE2E, nameOf } from "../data/recorded";

const RELAY: string = D.agents.relay.address;
const RESALE_REFUSALS = PROOF.filter((p) => p.area === "Plans" && p.expect !== "success");

function Alloc({ plan }: { plan: Plan }) {
  const a = useChain(`alloc:${RELAY}:${plan.id}`, () => allocation(RELAY, plan.id));
  if (a.data === 0) return null;
  return (
    <span className="mono small">
      {a.status === "ok" ? `${a.data} wholesale calls left with Relay` : a.status === "error" ? "allocation read failed" : "reading allocation…"}
    </span>
  );
}

function PlanCard({ p }: { p: Plan }) {
  const agent = useChain(`agent:${p.provider}`, () => agentAnyRole(p.provider)).data?.info;
  const name = agent?.name ?? nameOf(p.provider);
  return (
    <Tilt as="article" className={`plan-card ${p.resale ? "resale" : ""}`}>
      <div className="plan-top">
        <span className="row">
          <Avatar name={name ?? "?"} size={32} />
          <span>
            <span className="strong">{name ?? p.provider.slice(0, 6)}</span> {(agent?.runByTeam ?? isTeam(p.provider)) ? <TeamRun /> : null}
            <br />
            <span className="small muted">Plan {p.id.toString()}</span>
          </span>
        </span>
        {p.resale ? <span className="chip chip-kaki">{p.royaltyBps / 100}% royalty on resale</span> : null}
      </div>
      <h3 className="h3">{p.name}</h3>
      <p className="plan-price">
        <span className="num">{units(p.pricePerPeriod, 2)}</span> <span className="unit">USDC every {Number(p.periodSecs) >= 86400 ? `${Number(p.periodSecs) / 86400} days` : `${Math.round(Number(p.periodSecs) / 60)} min`}</span>
      </p>
      <ul className="plan-terms small">
        <li>
          <Icon name="check" size={16} className="pass" /> {p.callsPerPeriod} calls per period
        </li>
        <li>
          <Icon name="check" size={16} className="pass" /> {p.subscribers} subscriber{p.subscribers === 1 ? "" : "s"} on chain
        </li>
        {p.resale ? (
          <>
            <li>
              <Icon name="check" size={16} className="pass" />
              <span>
                Wholesale {units(p.wholesalePerCall, 4)} USDC per call · {p.wholesaleCallsSold} sold
              </span>
            </li>
            <li>
              <Icon name="check" size={16} className="kaki" />
              <span>
                Royalties paid to the maker: <span className="mono kaki">{units(p.royaltiesPaid, 4)} USDC</span>
              </span>
            </li>
          </>
        ) : (
          <li>
            <Icon name="x" size={16} className="fail" /> Resellers are refused on chain
          </li>
        )}
      </ul>
      {p.resale ? <Alloc plan={p} /> : null}
    </Tilt>
  );
}

export function Plans() {
  const pq = useChain("plans", plans);
  const cq = useChain("channels", channels);
  const sq = useChain("subs:count", subCount);
  const i = mainE2E?.data.steps?.i;
  const n = (q: { status: string }, v: number | string | undefined) => (q.status === "ok" ? v : <span className="fig-wait" />);
  const resold = (pq.data ?? []).filter((p) => p.resale);
  const royaltyBps = i?.channelOnChain?.royaltyBps ?? 1000;
  const provider = i?.channelOnChain?.provider ?? D.agents.scout.address;
  const payer = i?.channelOnChain?.payer ?? "";
  return (
    <div className="page">
      <SceneHead
        kind="object"
        art="plan-ticket"
        title="Plans and resale"
        actions={
          <Link to="/app?prompt=Subscribe%20to%20the%20cheapest%20plan" className="btn btn-primary">
            Subscribe with Ava <BtnIco />
          </Link>
        }
        figures={[
          { label: "plans", value: n(pq, pq.data?.length) },
          { label: "subscriptions", value: n(sq, sq.data) },
          { label: "channels", value: n(cq, cq.data?.length) },
          { label: "royalties paid", value: n(pq, units((pq.data ?? []).reduce((a, p) => a + p.royaltiesPaid, 0n), 3)), unit: "USDC" },
        ]}
      >
        Resell an agent's calls, and its maker earns a royalty every time you're paid.
      </SceneHead>
      <div className="wrap">
        <section className="section-tight" aria-label="Plans">
          <h2 className="h2">Plans on the market</h2>
          {pq.status === "loading" ? <LoadingRows rows={2} height={160} label="Reading plans…" /> : null}
          {pq.status === "error" ? <ErrorState title="Plans read failed" error={pq.error} retry={pq.retry} /> : null}
          {pq.status === "ok" && pq.data.length === 0 ? <EmptyState art="empty-plans" title="No plans yet" /> : null}
          {pq.status === "ok" && pq.data.length ? (
            <div className="plan-grid">
              {pq.data.map((p) => (
                <PlanCard key={p.id.toString()} p={p} />
              ))}
            </div>
          ) : null}
        </section>

        <section className="section-tight" aria-label="Royalty ledger">
          <div className="spread">
            <h2 className="h2">Every settle pays the maker</h2>
            <span className="small muted">From a recorded run</span>
          </div>
          <p className="small muted">
            {i?.royaltyRule ?? "royalty = delta × royalty_bps / 10000"}. Relay settled channel #{i?.channel?.channel ?? "2"} after 6 and 12 calls, and once more during the refund wait after the owner revoked the budget.
          </p>
          {ROYALTIES.length ? (
            <ul className="roy-list">
              {ROYALTIES.map((r) => (
                <RoyaltyRow key={r.hash} r={r} provider={provider} reseller={RELAY} payer={payer} royaltyBps={royaltyBps} />
              ))}
            </ul>
          ) : (
            <EmptyState art="empty-plans" title="No settles recorded" />
          )}
          {RESALE_REFUSALS.length ? (
            <ul className="refusal-list">
              {RESALE_REFUSALS.map((r) => (
                <li key={r.hash} className="refusal-item">
                  <span className="chip chip-fail">{r.reason ?? "refused"}</span>
                  <span className="small">{r.label}</span>
                  <TxLink hash={r.hash} />
                </li>
              ))}
            </ul>
          ) : null}
        </section>

        <section className="section-tight" aria-label="Channels">
          <h2 className="h2">Payment channels</h2>
          <p className="small muted">The buyer deposits once; the payee settles signed cumulative amounts. Closing starts a refund wait during which the payee can still settle the last state.</p>
          {cq.status === "loading" ? <LoadingRows rows={3} height={48} label="Reading channels…" /> : null}
          {cq.status === "error" ? <ErrorState title="Channels read failed" error={cq.error} retry={cq.retry} /> : null}
          {cq.status === "ok" && cq.data.length === 0 ? <EmptyState art="empty-plans" title="No channels yet" /> : null}
          {cq.status === "ok" && cq.data.length ? (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Channel</th>
                    <th>Payer → payee</th>
                    <th className="r">Deposit</th>
                    <th className="r">Settled</th>
                    <th className="r">Calls</th>
                    <th className="r">Royalties</th>
                    <th className="r">Refunded</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {cq.data.map((c) => (
                    <tr key={c.id.toString()}>
                      <td className="mono">
                        #{c.id.toString()}
                        {c.plan !== null ? <span className="muted"> · plan {c.plan.toString()}</span> : null}
                      </td>
                      <td className="small">
                        <Addr a={c.payer} /> → <Addr a={c.payee} />
                      </td>
                      <td className="r mono">{units(c.deposit, 4)} USDC</td>
                      <td className="r mono">{units(c.settled, 4)} USDC</td>
                      <td className="r mono">{c.calls}</td>
                      <td className="r mono kaki">{c.resale ? `${units(c.royaltiesPaid, 4)} USDC` : "n/a"}</td>
                      <td className="r mono">{units(c.refunded, 4)} USDC</td>
                      <td>
                        <Status s={c.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
          {resold.length ? <p className="small muted">Resellable plans: {resold.map((p) => `#${p.id} ${p.name}`).join(", ")}.</p> : null}
        </section>
      </div>
    </div>
  );
}
