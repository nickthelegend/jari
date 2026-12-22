/** /plans: calls sold as tickets. A plan that may be resold carries a stub that tears off for its maker. Plans, subscriptions and channels are read live. */
import { useState } from "react";
import { m as motion, useReducedMotion } from "motion/react";
import { Link, useSearchParams } from "react-router";
import { agentAnyRole, allocation, channels, plans, subCount, useChain, type Plan } from "../data/chain";
import { STRANGER, bustOf } from "../ui/art";
import { Broken, Details, plain } from "../ui/Broken";
import { Drawer } from "../ui/Drawer";
import { Rail } from "../ui/Rail";
import { Standing } from "../ui/Standing";
import { TxLines } from "../ui/TxLines";
import { Addr, Avatar, BtnIco, heads, Status, TeamRun, TxLink } from "../ui/primitives";
import { units } from "../data/format";
import { D, PROOF, ROYALTIES, isTeam, mainE2E, nameOf } from "../data/recorded";

const RELAY: string = D.agents.relay.address;
const RESALE_REFUSALS = PROOF.filter((p) => p.area === "Plans" && p.expect !== "success");
const every = (p: Plan) => (Number(p.periodSecs) >= 86400 ? `${Number(p.periodSecs) / 86400} days` : `${Math.round(Number(p.periodSecs) / 60)} min`);

function useSeller(address: string) {
  const a = useChain(`agent:${address}`, () => agentAnyRole(address)).data?.info;
  const name = a?.name ?? nameOf(address) ?? address.slice(0, 6);
  return { name, team: a?.runByTeam ?? isTeam(address) };
}

function Wholesale({ plan }: { plan: Plan }) {
  const a = useChain(`alloc:${RELAY}:${plan.id}`, () => allocation(RELAY, plan.id));
  if (a.status === "error") return <>, unread stock with Relay</>;
  return a.data ? <>, {a.data} left with Relay</> : null;
}

function Ticket({ p, on, pick }: { p: Plan; on: boolean; pick: () => void }) {
  const reduce = useReducedMotion();
  const { name, team } = useSeller(p.provider);
  const kind = p.resale ? "white" : "black";
  return (
    <li className="tk" data-kind={kind} data-on={on || undefined}>
      <Standing bust={bustOf(name) ?? STRANGER} className="tk-bust" />
      <motion.button type="button" className="tk-slab" aria-pressed={on} onClick={pick} initial={reduce ? false : { y: 40, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ type: "spring", stiffness: 240, damping: 24, delay: p.resale ? 0 : 0.08 }}>
        <span className="tk-body">
          <img src={`/art/ticket-${kind}.webp`} alt="" width={1510} height={1056} />
          <img className="tk-floor" src={`/art/ticket-${kind}-floor.webp`} alt="" width={1510} height={205} />
          <span className="tk-who">
            {name} {team ? <TeamRun /> : null}
          </span>
          <b className="tk-calls">{p.callsPerPeriod}</b>
          <span className="tk-unit">calls in {every(p)}</span>
          <span className="tk-price">{units(p.pricePerPeriod, 2)} USDC</span>
        </span>
        {p.resale ? (
          <span className="tk-stub">
            <img src="/art/ticket-stub.webp" alt="" width={435} height={1056} />
            <img className="tk-floor" src="/art/ticket-stub-floor.webp" alt="" width={435} height={205} />
            <span>
              Resell it
              <b>{p.royaltyBps / 100}%</b>
              to {name.split(" ")[0]}
            </span>
          </span>
        ) : null}
      </motion.button>
    </li>
  );
}

function PlanRow({ p }: { p: Plan }) {
  const { name, team } = useSeller(p.provider);
  return (
    <tr>
      <td>
        <span className="cell-link">
          <Avatar name={name} size={40} />
          <span>
            <strong>{p.name}</strong> {team ? <TeamRun /> : null}
            <br />
            <small>Plan {p.id.toString()}</small>
          </span>
        </span>
      </td>
      <td className="r">
        <b>{units(p.pricePerPeriod, 2)} USDC</b>
        <br />
        <small>
          <span className="nowrap">{p.callsPerPeriod} calls</span> <span className="nowrap">in {every(p)}</span>
        </small>
      </td>
      <td className="r">{p.subscribers}</td>
      <td>
        {p.resale ? (
          <>
            Yes, {p.royaltyBps / 100}% to the maker
            <br />
            <small>
              {units(p.wholesalePerCall, 4)} USDC a call, {p.wholesaleCallsSold} sold
              <Wholesale plan={p} />
            </small>
          </>
        ) : (
          "No, refused on chain"
        )}
      </td>
      <td className="r">{p.resale ? `${units(p.royaltiesPaid, 4)} USDC` : null}</td>
    </tr>
  );
}

/** The same plan is often listed twice, so show one of each kind: newest first, somebody else's before ours never hidden. */
function faces(l: Plan[], want: string | null): Plan[] {
  const asked = l.find((p) => p.id.toString() === want);
  const seen = new Set<string>();
  const out: Plan[] = [];
  for (const p of asked ? [asked, ...l] : l) {
    const k = p.resale ? "resale" : "plain";
    if (!seen.has(k)) (seen.add(k), out.push(p));
  }
  return out.sort((a, b) => Number(b.resale) - Number(a.resale));
}

export function Plans() {
  const [params] = useSearchParams();
  const want = params.get("plan");
  const pq = useChain("plans", plans);
  const cq = useChain("channels", channels);
  const sq = useChain("subs:count", subCount);
  const [sel, setSel] = useState<string | null>(want);
  if (pq.status === "error") return <Broken error={pq.error} retry={pq.retry} />;
  const all = pq.data ?? [];
  const show = faces(all, want);
  const on = show.find((p) => p.id.toString() === sel) ?? show[0];
  const paid = all.reduce((a, p) => a + p.royaltiesPaid, 0n);
  const i = mainE2E?.data.steps?.i;
  const bps = i?.channelOnChain?.royaltyBps ?? 1000;
  const maker = nameOf(i?.channelOnChain?.provider ?? D.agents.scout.address);
  if (pq.status === "ok" && !all.length)
    return (
      <div className="brk">
        <img src="/art/empty-plans.webp" alt="" width={720} height={720} />
        <h1 className="brk-say">No plans yet.</h1>
      </div>
    );
  return (
    <div className="pl">
      <section className="pl-stage" aria-label="Plans" aria-busy={pq.status !== "ok"}>
        <h1>
          Buy calls in bulk.
        </h1>
        <ul className="tks">{pq.status === "ok" ? show.map((p) => <Ticket key={p.id.toString()} p={p} on={on === p} pick={() => setSel(p.id.toString())} />) : [0, 1].map((k) => <li key={k} className="tk tk-wait" data-kind={k ? "black" : "white"}><span className="tk-slab"><span className="tk-body"><img src={`/art/ticket-${k ? "black" : "white"}.webp`} alt="" width={1510} height={1056} /></span></span></li>)}</ul>
        {on ? (
          <Link to={`/app?prompt=${encodeURIComponent(`Subscribe to plan ${on.id} for one period`)}`} className="btn btn-primary btn-xl pl-go">
            Subscribe with Ava <BtnIco />
          </Link>
        ) : null}
      </section>
      <nav className="sv-more" aria-label="More about plans">
        <Drawer label={pq.status === "ok" ? `All ${all.length} plans` : "All plans"} title="Plans" wide>
          <div className="table-wrap">
            <table className="table" style={heads("Plan", "Price", "Buyers", "Resale", "Royalties")}>
              <thead>
                <tr>
                  <th>Plan</th>
                  <th className="r">Price</th>
                  <th className="r">Buyers</th>
                  <th>Resale</th>
                  <th className="r">Royalties</th>
                </tr>
              </thead>
              <tbody>
                {all.map((p) => (
                  <PlanRow key={p.id.toString()} p={p} />
                ))}
              </tbody>
            </table>
          </div>
          {sq.status === "ok" ? <p>{sq.data} subscriptions bought so far.</p> : null}
        </Drawer>
        <Drawer label={pq.status === "ok" ? `${units(paid, 3)} USDC in royalties` : "Royalties"} title="Royalties" wide>
          {ROYALTIES.length ? (
            <ul className="roys">
              {ROYALTIES.map((r) => (
                <li key={r.hash}>
                  <p>
                    <b>{units(BigInt(r.delta), 4)} USDC</b> for {r.callsDelta} {r.callsDelta === 1 ? "call" : "calls"}, {r.calls} so far. Settled {r.why}. <TxLink hash={r.hash} label="Open" />
                  </p>
                  <Rail kind="white" share={1 - bps / 10_000} />
                  <span>
                    {nameOf(RELAY)} keeps {units(BigInt(r.toRelay), 4)}
                  </span>
                  <Rail kind="chrome" share={bps / 10_000} />
                  <span>
                    {maker} earns {units(BigInt(r.royalty), 4)}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p>Nothing settled yet.</p>
          )}
          <p>{i?.royaltyRule ?? "royalty = delta x royalty_bps / 10000"}</p>
          {RESALE_REFUSALS.length ? (
            <>
              <h3>Refused</h3>
              <TxLines rows={RESALE_REFUSALS.map((r) => ({ hash: r.hash, label: r.label, refused: r.reason ?? "Refused" }))} />
            </>
          ) : null}
        </Drawer>
        <Drawer label={cq.status === "ok" ? `${cq.data.length} channels` : "Channels"} title="Payment channels" wide>
          <p>The buyer pays in once. The seller collects as calls are made.</p>
          {cq.status === "error" ? (
            <>
              <h3>{plain(cq.error)}</h3>
              <Details error={cq.error} />
              <button type="button" className="btn btn-outline" onClick={cq.retry}>
                Try again
              </button>
            </>
          ) : (
            <div className="table-wrap">
              <table className="table" style={heads("Channel", "Paid in", "Collected", "Refunded", "State")}>
                <thead>
                  <tr>
                    <th>Channel</th>
                    <th className="r">Paid in</th>
                    <th className="r">Collected</th>
                    <th className="r">Refunded</th>
                    <th>State</th>
                  </tr>
                </thead>
                <tbody>
                  {(cq.data ?? []).map((c) => (
                    <tr key={c.id.toString()}>
                      <td>
                        <strong>
                          {c.id.toString()}
                          {c.plan !== null ? `, plan ${c.plan}` : ""}
                        </strong>
                        <br />
                        <Addr a={c.payer} /> to <Addr a={c.payee} />
                      </td>
                      <td className="r">{units(c.deposit, 4)}</td>
                      <td className="r">
                        {units(c.settled, 4)}
                        <br />
                        <small>
                          {c.calls} calls{c.resale ? `, ${units(c.royaltiesPaid, 4)} royalty` : ""}
                        </small>
                      </td>
                      <td className="r">{units(c.refunded, 4)}</td>
                      <td>
                        <Status s={c.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Drawer>
      </nav>
    </div>
  );
}
