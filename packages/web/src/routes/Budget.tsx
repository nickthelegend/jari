/** /budget: one dial and one stop button. Pick a limit and the dial turns to what Ava may still spend on it, read live from the contract. */
import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import { budget, budgetSpentBy, useChain } from "../data/chain";
import { Spending } from "./Spending";
import { Broken, Details, plain } from "../ui/Broken";
import { Dial } from "../ui/Dial";
import { Drawer, Facts } from "../ui/Drawer";
import { Rail, part } from "../ui/Rail";
import { StopButton, revokeCmd } from "../ui/Stop";
import { TxLines } from "../ui/TxLines";
import { Addr, Avatar, Copy, TxLink } from "../ui/primitives";
import { useHealth } from "../data/api";
import { units } from "../data/format";
import { AVA_BUDGET, D, OFFCHAIN_REFUSALS, PROOF, REVOKES, REVOKE_STORY, SPENDS, nameOf } from "../data/recorded";

const PROVIDER_IDS = ["scout", "coda", "hazy", "relay"];
const PROVIDERS: string[] = PROVIDER_IDS.map((k) => D.agents[k].address);
const BUDGET_REFUSALS = PROOF.filter((p) => p.area === "Budget" && p.expect !== "success");
/** The contract's own word for each kind of spend, and ours. */
const KIND: Record<string, string> = { swap: "Swaps", job: "Jobs", channel: "Pay per call", sub: "Plans", buy: "Purchases", task: "Open tasks" };
const least = (...v: bigint[]) => v.reduce((a, b) => (b < a ? b : a));

function PerAgent({ id, cap, providers }: { id: string; cap: bigint; providers: string[] }) {
  const q = useChain(`budget:${id}:by`, () => budgetSpentBy(id, providers));
  if (q.status === "error")
    return (
      <>
        <h3>{plain(q.error)}</h3>
        <Details error={q.error} />
        <button type="button" className="btn btn-outline" onClick={q.retry}>
          Try again
        </button>
      </>
    );
  return (
    <>
      <p>She may pay any one agent {units(cap, 2)} USDC a day.</p>
      <ul className="lines per-agent" aria-busy={q.status === "loading"}>
        {providers.map((p) => (
          <li key={p}>
            <Avatar name={nameOf(p) ?? "?"} size={48} />
            <strong>{nameOf(p) ?? p.slice(0, 6)}</strong>
            <Rail kind="white" share={q.data ? part(cap - (q.data[p] ?? 0n), cap) : 0.04} />
            <b>{q.data ? `${units(cap - (q.data[p] ?? 0n), 2)} left` : null}</b>
          </li>
        ))}
      </ul>
    </>
  );
}

/** What happened after the main run's stop, step by step. */
function Story() {
  const r = REVOKE_STORY;
  if (!r) return null;
  const rows = [
    r.revoke?.tx?.hash ? { hash: r.revoke.tx.hash, label: `${r.revoke.returned} back with the owner, channel ${r.channelAtRevoke?.id} starts closing` } : null,
    r.settleDuringWait ? { hash: r.settleDuringWait.hash, label: `Relay settles call ${r.settleDuringWait.calls} while it closes (${r.settleDuringWait.why}). Scout still gets a royalty` } : null,
    r.agentSpendAfterRevoke?.onChain ? { hash: r.agentSpendAfterRevoke.onChain.hash, label: "Ava tries to open a job", refused: r.agentSpendAfterRevoke.code } : null,
  ].filter((x) => !!x);
  return (
    <>
      <h3>After one of them</h3>
      <TxLines rows={rows} />
      <Facts
        rows={[
          ...(r.gatewayAfterRevoke ? ([["Paid call", <>Scout turned Ava away before asking for money: <code className="kbd">{r.gatewayAfterRevoke.code}</code></>]] as [string, React.ReactNode][]) : []),
          ...(r.finalChannel ? ([["Channel", `${r.finalChannel.id} closed with ${units(BigInt(r.finalChannel.settled), 2)} USDC paid for ${r.finalChannel.calls} calls`]] as [string, React.ReactNode][]) : []),
        ]}
      />
    </>
  );
}

export function Budget() {
  const health = useHealth();
  // the server on this machine may have made a budget of its own
  const up = health.state === "up" ? health.health : null;
  const [params] = useSearchParams();
  const id = params.get("budget") || up?.contracts?.budget || AVA_BUDGET;
  const providers = PROVIDER_IDS.map((k, i) => up?.agents?.[k]?.address ?? PROVIDERS[i]);
  const q = useChain(`budget:${id}`, () => budget(id));
  const [pick, setPick] = useState("day");
  if (q.status === "error") return <Broken error={q.error} retry={q.retry} />;
  const s = q.data?.status;
  if (s?.rules) return <Spending key={id} id={id} initial={s} />;
  // asked for by its address: nothing of our own budget may flash up before it is read
  if (!s && params.get("budget"))
    return (
      <div className="j-page wrap bd-rules" aria-busy="true">
        <p>Stellar testnet · Test USDC</p>
        <h1 className="j-h1">Reading the budget…</h1>
      </div>
    );
  const day = s ? (s.revoked ? 0n : s.caps.perDay - s.spentToday) : 0n;
  const limits: { k: string; label: string; left: bigint; cap: bigint }[] = s
    ? [
        { k: "day", label: "Anything", left: day, cap: s.caps.perDay },
        ...Object.entries(s.caps.perKind)
          .map(([k, cap]) => ({ k, label: KIND[k] ?? k, left: s.revoked ? 0n : least((cap ?? 0n) - (q.data!.spentOn[k] ?? 0n), day), cap: cap ?? 0n }))
          .sort((a, b) => Number(b.cap - a.cap)),
      ]
    : [];
  const on = limits.find((l) => l.k === pick) ?? limits[0];
  const full = s?.caps.perDay ?? 20_0000000n;
  return (
    <div className="bd">
      <section className="bd-stage" aria-label="Ava's budget" aria-busy={!s}>
        <Dial share={on ? part(on.left, full) : 0} marks={[0n, 1n, 2n, 3n, 4n].map((n) => units((full * n) / 4n, 1))} label={on ? `${units(on.left, 2)} of ${units(full, 0)} USDC` : "Reading the budget"} />
        <div className="bd-say">
          <h1 aria-live="polite">
            <span className="sr-only">Budget: </span>
            {on ? units(on.left, 2) : <span className="bd-wait" />}
          </h1>
          <p>{s?.revoked ? "Ava is stopped" : on && on.k !== "day" ? `USDC on ${on.label.toLowerCase()} today` : "USDC Ava can spend today"}</p>
          <div className="bd-limits" role="group" aria-label="Limits">
            {limits.map((l) => (
              <button key={l.k} type="button" aria-pressed={on?.k === l.k} onClick={() => setPick(l.k)}>
                {l.label} <b>{units(l.cap, 2)}</b>
              </button>
            ))}
          </div>
          <div className="bd-stop" id="revoke">
            {s ? (
              <>
                <StopButton budgetId={id} owner={s.owner} balance={s.balance} health={health} revoked={s.revoked} />
                <p>
                  <b>{units(s.balance, 2)}</b> {s.revoked ? "USDC left inside" : "USDC comes back"}
                </p>
              </>
            ) : null}
          </div>
        </div>
      </section>
      <nav className="sv-more" aria-label="More about the budget">
        <Drawer label="Spending rules" title="Spending rules">
          <p>This budget uses the original caps.</p>
          <p>Open your own budget locally.</p>
          <code>pnpm jari budget --page</code>
          {D.contracts.budgets.rules ? <p><Link to={`/budget?budget=${D.contracts.budgets.rules.contract}`}>See our closed test budget</Link></p> : null}
        </Drawer>
        <Drawer label="Per agent" title="Per agent">
          {s ? <PerAgent id={id} providers={providers} cap={s.caps.perProviderDay} /> : null}
        </Drawer>
        <Drawer label={`Stopped ${REVOKES.length} times`} title="Stopped for real" wide>
          <TxLines
            rows={REVOKES.map((r) => ({
              hash: r.hash,
              label: `${r.returned} back${r.channelsClosing.length ? `, channel ${r.channelsClosing.join(", ")} closing` : ""}. ${nameOf(r.budget) ?? r.budget.slice(0, 8)}, ledger ${r.ledger.toLocaleString("en-US")}`,
            }))}
          />
          <Story />
        </Drawer>
        <Drawer label={`${BUDGET_REFUSALS.length + OFFCHAIN_REFUSALS.length} refused`} title="Spends refused" wide>
          <TxLines rows={BUDGET_REFUSALS.map((r) => ({ hash: r.hash, label: r.label, refused: r.reason ?? "Refused on chain" }))} />
          <h3>Before any transaction</h3>
          <ul className="lines">
            {OFFCHAIN_REFUSALS.map((r) => (
              <li key={r.label}>
                <span>
                  {r.label} <b className="chip chip-solid">{r.code}</b>
                  <br />
                  <small>{r.error}</small>
                </span>
              </li>
            ))}
          </ul>
          <p>
            <Link to="/app?tab=ava">Ask Ava</Link> for a job over 3 USDC to see one live. Her server allows 3 USDC on a job or a swap, and 10 a day.
          </p>
        </Drawer>
        <Drawer label="On chain" title="On chain" wide>
          {s ? (
            <Facts
              rows={[
                ["Budget", <Addr key="b" a={id} copy />],
                ["Owner", <Addr key="o" a={s.owner} copy />],
                ["Agent", <Addr key="a" a={s.agent} copy />],
                ["New day", "00:00 UTC"],
                ["Open channels", s.channels.length ? s.channels.map((c) => c.id).join(", ") : "None"],
                [
                  "Stop her",
                  <span key="c" className="term">
                    <code>{revokeCmd(id)}</code>
                    <Copy text={revokeCmd(id)} label="Copy command" />
                  </span>,
                ],
              ]}
            />
          ) : null}
          <h3>Paid from budgets</h3>
          <ul className="lines tx-lines">
            {SPENDS.map((p) => (
              <li key={p.hash}>
                <span>
                  {p.label}
                  {p.amount ? <b className="lines-amt"> {p.amount.value} {p.amount.unit}</b> : null}
                  {p.expect === "success" ? null : <b className="chip chip-solid">Refused</b>}
                </span>
                <TxLink hash={p.hash} label="Open" />
              </li>
            ))}
          </ul>
        </Drawer>
      </nav>
    </div>
  );
}
