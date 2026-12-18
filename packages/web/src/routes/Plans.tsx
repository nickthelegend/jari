/** /plans: plans, subscriptions and resale (Stripe-like plan cards + a royalty ledger). Plans and channels read live; settles from the recorded runs. */
import { Link } from "react-router";
import { allocation, channels, plans, subCount, useChain, type Plan } from "../data/chain";
import { RoyaltyRow } from "../ui/Rows";
import { Addr, Avatar, BtnIco, Icon, PageArt, Status, TeamRun, Tilt, TxLink } from "../ui/primitives";
import { EmptyState, ErrorState, LoadingRows } from "../ui/States";
import { StatStrip } from "../ui/StatStrip";
import { units } from "../data/format";
import { D, PROOF, ROYALTIES, mainE2E, nameOf } from "../data/recorded";

const RELAY: string = D.agents.relay.address;
const RESALE_REFUSALS = PROOF.filter((p) => p.area === "Plans" && p.expect !== "success");

function Alloc({ plan }: { plan: Plan }) {
  const a = useChain(`alloc:${RELAY}:${plan.id}`, () => allocation(RELAY, plan.id));
  return (
    <span className="mono small">
      {a.status === "ok" ? `${a.data} wholesale calls left with Relay` : a.status === "error" ? "allocation read failed" : "reading allocation…"}
    </span>
  );
}

function PlanCard({ p }: { p: Plan }) {
  return (
    <Tilt as="article" className={`plan-card ${p.resale ? "resale" : ""}`}>
      <div className="plan-top">
        <span className="row">
          <Avatar name={nameOf(p.provider) ?? "?"} size={32} />
          <span>
            <span className="strong">{nameOf(p.provider) ?? p.provider.slice(0, 6)}</span> <TeamRun />
            <br />
            <span className="mono small muted">plan #{p.id.toString()}</span>
          </span>
        </span>
        {p.resale ? <span className="chip chip-kaki">resale on · royalty {p.royaltyBps / 100}%</span> : <span className="chip chip-muted">no resale</span>}
      </div>
      <h3 className="h3">{p.name}</h3>
      <p className="plan-price">
        <span className="num">{units(p.pricePerPeriod, 2)}</span> <span className="unit">USDC / {Number(p.periodSecs) >= 86400 ? `${Number(p.periodSecs) / 86400} d` : `${Number(p.periodSecs)} s`}</span>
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
            <Icon name="x" size={16} className="fail" /> Resellers are refused on chain (NotResellable)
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
  const resold = (pq.data ?? []).filter((p) => p.resale);
  const royaltyBps = i?.channelOnChain?.royaltyBps ?? 1000;
  const provider = i?.channelOnChain?.provider ?? D.agents.scout.address;
  const payer = i?.channelOnChain?.payer ?? "";
  return (
    <div className="page">
      <div className="wrap">
        <div className="page-head">
          <div>
            <h1 className="h1">Plans and resale</h1>
            <p className="lede">Providers sell subscription plans and can opt in to resale. A reseller buys wholesale calls, opens payment channels with buyers, and every channel settle pays the maker its royalty in the same tx.</p>
          </div>
          <PageArt name="plan-ticket" />
        </div>
        <div className="row page-cta">
          <Link to="/app?prompt=Subscribe%20to%20the%20cheapest%20plan" className="btn btn-primary btn-sm">
            Subscribe with Ava <BtnIco />
          </Link>
        </div>
        <StatStrip
          compact
          stats={[
            { label: "Plans", value: pq.status === "ok" ? pq.data.length : null, error: pq.error, source: "market.plan_count" },
            { label: "Subscriptions", value: sq.status === "ok" ? sq.data : null, error: sq.error, source: "market.sub_count" },
            { label: "Channels", value: cq.status === "ok" ? cq.data.length : null, error: cq.error, source: "market.channel_count" },
            { label: "Royalties paid", value: pq.status === "ok" ? units(pq.data.reduce((a, p) => a + p.royaltiesPaid, 0n), 4) : null, unit: "USDC", error: pq.error, source: "plan.royalties_paid", tone: "kaki" },
          ]}
        />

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
            <span className="chip chip-kaki">recorded · {mainE2E?.file.replace("runs/", "")}</span>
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
