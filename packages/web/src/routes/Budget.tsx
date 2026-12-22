/** /budget: Ava's budget live from chain (caps per day / provider / kind), the revoke flow, recorded revokes, spends and refusals. */
import { Link } from "react-router";
import { budget, budgetSpentBy, useChain } from "../data/chain";
import { BudgetMeter, Meter, RevokeButton } from "../ui/BudgetMeter";
import { Addr, BtnIco, Icon, TxLink } from "../ui/primitives";
import { SceneHead } from "../ui/SceneHead";
import { ErrorState, LoadingRows } from "../ui/States";
import { useHealth } from "../data/api";
import { units } from "../data/format";
import { AVA_BUDGET, D, OFFCHAIN_REFUSALS, PROOF, REVOKES, REVOKE_STORY, SPENDS, nameOf } from "../data/recorded";

const PROVIDER_IDS = ["scout", "coda", "hazy", "relay"];
const PROVIDERS: string[] = PROVIDER_IDS.map((k) => D.agents[k].address);
const BUDGET_REFUSALS = PROOF.filter((p) => p.area === "Budget" && p.expect !== "success");
const cli = (id: string) => `stellar contract invoke --id ${id} --source pumasi-owner --network testnet -- revoke`;

function PerProvider({ id, cap, providers }: { id: string; cap: bigint; providers: string[] }) {
  const q = useChain(`budget:${id}:by`, () => budgetSpentBy(id, providers));
  if (q.status === "loading") return <LoadingRows rows={2} height={40} label="Reading spend per provider…" />;
  if (q.status === "error") return <ErrorState title="Per-provider read failed" error={q.error} retry={q.retry} />;
  return (
    <ul className="caps caps-solo">
      {providers.map((p) => (
        <li key={p} className="cap-row">
          <div className="cap-top">
            <span className="cap-label">{nameOf(p) ?? p.slice(0, 6)}</span>
            <span className="cap-num">
              <span className="cap-spent">{units(q.data[p] ?? 0n, 2)}</span>
              <span className="muted"> / {units(cap, 2)} USDC</span>
            </span>
          </div>
          <Meter spent={q.data[p] ?? 0n} cap={cap} />
        </li>
      ))}
    </ul>
  );
}

export function Budget() {
  const health = useHealth();
  // the server on this machine may have made a budget of its own
  const up = health.state === "up" ? health.health : null;
  const id = up?.contracts?.budget ?? AVA_BUDGET;
  const providers = PROVIDER_IDS.map((k, i) => up?.agents?.[k]?.address ?? PROVIDERS[i]);
  const q = useChain(`budget:${id}`, () => budget(id));
  const s = q.data?.status;
  return (
    <div className="page">
      <SceneHead
        kind="object"
        art="budget-dial"
        title="A budget with a stop button"
        actions={
          <>
            <a href="#revoke" className="btn btn-primary">
              Stop Ava <BtnIco />
            </a>
            <a href={`https://stellar.expert/explorer/testnet/contract/${id}`} target="_blank" rel="noreferrer" className="btn btn-outline">
              Budget contract <Icon name="ext" size={16} />
            </a>
          </>
        }
        figures={[
          { label: "in the budget", value: s ? units(s.balance, 2) : <span className="fig-wait" />, unit: "USDC" },
          { label: "she can spend today", value: s ? units(s.revoked ? 0n : s.caps.perDay - s.spentToday, 2) : <span className="fig-wait" />, unit: "USDC" },
        ]}
      >
        Ava never holds the owner's money. The contract caps what she spends, and one transaction takes it all back.
      </SceneHead>
      <div className="wrap">
        <div className="budget-grid">
          <section className="card" aria-label="Ava's budget, live">
            <div className="spread">
              <h2 className="h3">Ava's budget today</h2>
              {s ? <span className={`status ${s.revoked ? "status-fail" : "status-pass"}`}>{s.revoked ? "revoked" : "active"}</span> : null}
            </div>
            {q.status === "loading" ? <LoadingRows rows={4} height={44} label="Reading the budget contract…" /> : null}
            {q.status === "error" ? <ErrorState title="Budget read failed" error={q.error} retry={q.retry} /> : null}
            {s && q.data ? (
              <>
                <BudgetMeter
                  unit="USDC"
                  revoked={s.revoked}
                  balance={s.balance}
                  left={s.caps.perDay - s.spentToday}
                  leftOf={s.caps.perDay}
                  rows={[
                    { label: "Today, all kinds", spent: s.spentToday, cap: s.caps.perDay },
                    ...Object.entries(s.caps.perKind).map(([k, cap]) => ({ label: k, spent: q.data.spentOn[k] ?? 0n, cap: cap ?? 0n })),
                  ]}
                />
                <div className="kv">
                  <div className="k">Owner</div>
                  <div className="v">
                    <Addr a={s.owner} copy />
                  </div>
                  <div className="k">Agent</div>
                  <div className="v">
                    <Addr a={s.agent} copy />
                  </div>
                  <div className="k">Day (UTC)</div>
                  <div className="v">Resets at 00:00 UTC</div>
                  <div className="k">Open channels</div>
                  <div className="v mono small">{s.channels.length ? s.channels.map((c) => `#${c.id}`).join(", ") : "none"}</div>
                </div>
              </>
            ) : null}
          </section>
          <aside className="budget-side">
            <section className="card" aria-label="Per provider">
              <h2 className="h3">Per agent today</h2>
              {s ? <PerProvider id={id} providers={providers} cap={s.caps.perProviderDay} /> : <LoadingRows rows={2} height={40} />}
            </section>
            <section id="revoke" className="card revoke-card" aria-label="Revoke">
              <h2 className="h3">One transaction stops Ava</h2>
              <ol className="revoke-steps small">
                <li>The budget marks itself revoked: every later spend fails on chain (budget.Revoked).</li>
                <li>Idle USDC goes back to the owner in the same tx.</li>
                <li>Every channel the budget opened starts closing; payees can settle the last signed state during the refund wait, then the rest comes back.</li>
              </ol>
              {s ? <RevokeButton budgetId={id} owner={s.owner} health={health} disabled={s.revoked} /> : null}
              <p className="small muted">The browser never holds the owner key. Without the agent server's owner route this is the command:</p>
              <pre className="cmd mono break">{cli(id)}</pre>
            </section>
          </aside>
        </div>

        <section className="section-tight" aria-label="Recorded revokes">
          <h2 className="h2">Revoked for real, {REVOKES.length} time{REVOKES.length === 1 ? "" : "s"}</h2>
          <ul className="tx-list rich">
            {REVOKES.map((r) => (
              <li key={r.hash}>
                <span className="mono muted small">L{r.ledger.toLocaleString("en-US")}</span>
                <span className="small">
                  {r.label} · <span className="strong">{r.returned} back</span>
                  {r.channelsClosing.length ? ` · channel ${r.channelsClosing.map((c) => `#${c}`).join(", ")} starts closing` : ""}
                  <span className="muted"> · {nameOf(r.budget) ?? r.budget.slice(0, 8)}</span>
                </span>
                <TxLink hash={r.hash} />
              </li>
            ))}
          </ul>
          {REVOKE_STORY ? (
            <div className="story">
              <p className="label">What happened after the main run's revoke</p>
              <ol className="story-steps small">
                <li>
                  <span className="mono">{REVOKE_STORY.revoke?.returned}</span> returned to the owner; channel #{REVOKE_STORY.channelAtRevoke?.id} went to <span className="mono">Closing</span>. <TxLink hash={REVOKE_STORY.revoke?.tx?.hash} />
                </li>
                {REVOKE_STORY.settleDuringWait ? (
                  <li>
                    Relay settled call {REVOKE_STORY.settleDuringWait.calls} during the refund wait ({REVOKE_STORY.settleDuringWait.why}); Scout still got its royalty. <TxLink hash={REVOKE_STORY.settleDuringWait.hash} />
                  </li>
                ) : null}
                {REVOKE_STORY.gatewayAfterRevoke ? (
                  <li>
                    Scout's paid-call gateway refused Ava before any 402: <span className="mono fail">{REVOKE_STORY.gatewayAfterRevoke.code}</span>.
                  </li>
                ) : null}
                {REVOKE_STORY.agentSpendAfterRevoke?.onChain ? (
                  <li>
                    Ava's job through the revoked budget failed on chain: <span className="mono fail">{REVOKE_STORY.agentSpendAfterRevoke.code}</span>. <TxLink hash={REVOKE_STORY.agentSpendAfterRevoke.onChain.hash} />
                  </li>
                ) : null}
                {REVOKE_STORY.finalChannel ? <li>Channel #{REVOKE_STORY.finalChannel.id} closed after the wait: {units(BigInt(REVOKE_STORY.finalChannel.settled), 2)} USDC settled over {REVOKE_STORY.finalChannel.calls} calls.</li> : null}
              </ol>
            </div>
          ) : null}
        </section>

        <div className="two-col section-tight">
          <section aria-label="Spends">
            <h2 className="h2">Spends through budgets</h2>
            <ul className="tx-list">
              {SPENDS.map((p) => (
                <li key={p.hash}>
                  <span className={`dot ${p.expect === "success" ? "pass" : "fail"}`} />
                  <span className="small">
                    {p.label}
                    {p.amount ? <span className="mono muted"> · {p.amount.value} {p.amount.unit}</span> : null}
                  </span>
                  <TxLink hash={p.hash} />
                </li>
              ))}
            </ul>
          </section>
          <section aria-label="Refusals">
            <h2 className="h2">Caps that said no</h2>
            <ul className="refusal-list">
              {BUDGET_REFUSALS.map((r) => (
                <li key={r.hash} className="refusal-item">
                  <span className="chip chip-fail">{r.reason ?? "refused on chain"}</span>
                  <span className="small">{r.label}</span>
                  <TxLink hash={r.hash} />
                </li>
              ))}
              {OFFCHAIN_REFUSALS.map((r) => (
                <li key={r.label} className="refusal-item">
                  <span className="chip chip-muted">{r.code} · no tx</span>
                  <span className="small">
                    {r.label}
                    <span className="mono muted"> · {r.error}</span>
                  </span>
                </li>
              ))}
            </ul>
            <p className="small muted">
              Want to see one live? <Link to="/app">Ask Ava</Link> for a job over 3 USDC: the server refuses before any tx.
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}
