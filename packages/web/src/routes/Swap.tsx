/** /swap (CoW Swap ticket + intents list + live bid ladder + labelled refusals) and /swap/:id (CoW explorer order page). */
import { useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import { strictSendQuote, toUnits, type StrictSendQuote } from "@pumasi/sdk";
import { intentFull, intents, latestLedger, useChain, type Intent } from "../data/chain";
import { receiptFrom } from "../data/derive";
import { SurplusReceipt } from "../ui/SurplusReceipt";
import { BidLadder, type LadderRefusal } from "../ui/BidLadder";
import { Addr, BtnIco, Copy, Icon, PageArt, Status, TeamRun, TxLink } from "../ui/primitives";
import { EmptyState, ErrorState, LoadingRows } from "../ui/States";
import { units, bps } from "../data/format";
import { PROOF, REC_INTENTS, D, nameOf, tokenName } from "../data/recorded";
import { useHealth } from "../data/api";

const SWAP_REFUSALS = PROOF.filter((p) => p.area === "Swap" && p.expect !== "success");
const reasonOf = (label: string, reason?: string) => reason ?? /BidTooLow|NotWinner|BelowReference/.exec(label)?.[0] ?? "refused";

function Ticket() {
  const health = useHealth();
  const [amt, setAmt] = useState("1");
  const [q, setQ] = useState<{ s: "idle" | "loading" | "ok" | "error"; v?: StrictSendQuote; e?: string }>({ s: "idle" });
  useEffect(() => {
    if (!/^\d+(\.\d{1,7})?$/.test(amt) || Number(amt) <= 0) return setQ({ s: "idle" });
    let live = true;
    setQ({ s: "loading" });
    const t = setTimeout(() => {
      strictSendQuote({ code: "USDC", issuer: D.tokens.usdcClassic.split(":")[1] }, toUnits(amt), "native", D.horizon)
        .then((v) => live && setQ({ s: "ok", v }))
        .catch((e) => live && setQ({ s: "error", e: (e as Error).message }));
    }, 350);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [amt]);
  const ok = health.state === "up";
  return (
    <section className="ticket card" aria-label="Swap ticket">
      <div className="ticket-top">
        <div className="seg" role="group" aria-label="Intent kind">
          <button type="button" aria-pressed="true">
            <span className="seg-ind" aria-hidden="true" />
            Swap
          </button>
          <a className="seg-link" href="#yield">
            Yield
          </a>
        </div>
        <span className="chip chip-muted">Stellar testnet</span>
      </div>
      <div className="ticket-field">
        <label htmlFor="sell" className="label">
          You sell
        </label>
        <div className="ticket-row">
          <input id="sell" className="ticket-input mono" inputMode="decimal" value={amt} onChange={(e) => setAmt(e.target.value.replace(/[^0-9.]/g, ""))} />
          <span className="token-pill">USDC</span>
        </div>
        <p className="small muted">Escrowed by the intents contract until a solver settles or the window ends.</p>
      </div>
      <div className="ticket-knob" aria-hidden="true">
        <Icon name="arrow" />
      </div>
      <div className="ticket-field">
        <span className="label">Signed floor (Horizon strict-send, live)</span>
        <div className="ticket-row">
          <span className="ticket-out mono">{q.s === "ok" ? units(q.v!.destAmount, 4) : q.s === "loading" ? "…" : "n/a"}</span>
          <span className="token-pill">XLM</span>
        </div>
        <p className={`small ${q.s === "error" ? "fail" : "muted"}`}>
          {q.s === "ok" ? `best of ${q.v!.paths} Horizon paths via ${q.v!.path.map((p) => p.split(":")[0]).join(" → ") || "direct"} · sha256 ${q.v!.sha256.slice(0, 10)}…` : q.s === "error" ? q.e : "Enter an amount to fetch Horizon's quote."}
        </p>
      </div>
      <ul className="ticket-terms small">
        <li>
          <span>Solver share of surplus</span>
          <span className="mono">30%</span>
        </li>
        <li>
          <span>Reference at settle</span>
          <span className="mono">max(Soroswap quote, floor)</span>
        </li>
        <li>
          <span>Bid / fill window</span>
          <span className="mono">12 / 60 ledgers</span>
        </li>
      </ul>
      <Link to={`/app?prompt=${encodeURIComponent(`Swap ${amt || "1"} USDC to XLM with a swap intent and wait for it to settle`)}`} className="btn btn-primary ticket-cta">
        {ok ? "Ask Ava to post this intent" : "Post with Ava (agent server needed)"} <BtnIco />
      </Link>
      <p className="small muted">The browser holds no key: Ava posts through the owner's budget, under its swap cap. The floor is a floor, not proof of best price.</p>
    </section>
  );
}

function Latest({ list }: { list: Intent[] }) {
  const pick = list.find((i) => i.status === "Open") ?? list.find((i) => i.status === "Settled");
  const f = useChain(pick ? `intent:${pick.id}` : null, () => intentFull(String(pick!.id)));
  const led = useChain("ledger", latestLedger);
  if (!pick) return <EmptyState art="empty-swap" title="No intents yet">Ask Ava to post one; solvers bid during the next 12 ledgers.</EmptyState>;
  if (f.status === "loading") return <LoadingRows rows={3} height={48} label={`Reading bids on #${pick.id}…`} />;
  if (f.status === "error") return <ErrorState title="Bids read failed" error={f.error} retry={f.retry} />;
  const i = f.data.intent;
  const rec = REC_INTENTS[i.id.toString()];
  const refusals: LadderRefusal[] = (rec?.txs ?? []).filter((t) => t.expect !== "success").map((t) => ({ who: t.by ?? "", label: t.label, hash: t.hash, reason: reasonOf(t.label, t.reason) }));
  const win = i.status === "Open" && led.status === "ok" ? `bids until L${i.bidUntil} · now L${led.data}` : `posted L${i.postedLedger.toLocaleString("en-US")}`;
  return (
    <BidLadder
      title={`#${i.id} · ${units(i.amountIn, 4)} ${tokenName(i.tokenIn)} → ${tokenName(i.tokenOut)}`}
      status={i.status}
      bids={f.data.bids}
      line={i.status === "Settled" ? i.reference : i.signedMin}
      lineLabel={i.status === "Settled" ? "Reference (max of quote, floor)" : "Signed floor"}
      unit={tokenName(i.tokenOut)}
      solverBps={i.solverBps}
      winner={i.winner}
      window={win}
      refusals={refusals}
    />
  );
}

export function Swap() {
  const q = useChain("intents", intents);
  return (
    <div className="page">
      <div className="wrap">
        <div className="page-head">
          <div>
            <h1 className="h1">Swap intents</h1>
            <p className="lede">Solvers compete to fill a swap and are paid only from the surplus the contract measures over a reference it reads itself. Routes run through Soroswap pools created by outside accounts.</p>
          </div>
          <PageArt name="split-coin" />
        </div>
        <div className="row page-cta">
          <Link to="/solvers" className="btn btn-outline btn-sm">
            Run a solver <BtnIco />
          </Link>
        </div>
        <div className="swap-grid">
          <Ticket />
          <div className="swap-side">
            {q.status === "loading" ? <LoadingRows rows={3} height={56} label="Reading the intents contract…" /> : null}
            {q.status === "error" ? <ErrorState title="Intents read failed" error={q.error} retry={q.retry} /> : null}
            {q.status === "ok" ? <Latest list={q.data.swaps} /> : null}
          </div>
        </div>

        <section className="section-tight" aria-label="All swap intents">
          <h2 className="h2">All swap intents</h2>
          {q.status === "ok" && q.data.swaps.length === 0 ? <EmptyState art="empty-swap" title="No settled intents yet">Post one with Ava; the receipt appears after the winner settles.</EmptyState> : null}
          {q.status === "ok" && q.data.swaps.length ? (
            <div className="table-wrap">
              <table className="table intents-table">
                <thead>
                  <tr>
                    <th>Intent</th>
                    <th className="r">Sell</th>
                    <th className="r">Signed floor</th>
                    <th className="r">Reference</th>
                    <th className="r">Delivered</th>
                    <th className="r">Surplus</th>
                    <th>Solved by</th>
                    <th>Status</th>
                    <th>
                      <span className="sr-only">Open</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {q.data.swaps.map((i) => {
                    const out = tokenName(i.tokenOut);
                    const s = i.status === "Settled" ? i.delivered - i.reference : 0n;
                    return (
                      <tr key={i.id.toString()}>
                        <td className="mono">
                          <Link to={`/swap/${i.id}`}>#{i.id.toString()}</Link>
                        </td>
                        <td className="r mono">
                          {units(i.amountIn, 4)} {tokenName(i.tokenIn)}
                        </td>
                        <td className="r mono">
                          {units(i.signedMin, 2)} {out}
                        </td>
                        <td className="r mono">{i.status === "Settled" ? `${units(i.reference, 2)} ${out}` : "n/a"}</td>
                        <td className="r mono">{i.status === "Settled" ? `${units(i.delivered, 2)} ${out}` : "n/a"}</td>
                        <td className="r mono kaki">{i.status === "Settled" ? `+${units(s, 2)}` : "n/a"}</td>
                        <td className="small">{i.winner ? <>{nameOf(i.winner) ?? i.winner.slice(0, 6)} <TeamRun /></> : "n/a"}</td>
                        <td>
                          <Status s={i.status} />
                        </td>
                        <td>
                          <Link to={`/swap/${i.id}`} className="arrow-btn" aria-label={`Open the receipt of intent ${i.id}`}>
                            <Icon name="arrow" />
                          </Link>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : null}
        </section>

        <section className="section-tight" aria-label="Refusals">
          <h2 className="h2">Refused on chain, on purpose</h2>
          <p className="small muted">Each one was sent as a real tx to show the guard holds, and is labelled in the recorded run.</p>
          <ul className="refusal-list">
            {SWAP_REFUSALS.map((r) => (
              <li key={r.hash} className="refusal-item">
                <span className="chip chip-fail">{reasonOf(r.label, r.reason)}</span>
                <span className="small">{r.label}</span>
                <span className="mono small muted">L{r.ledger.toLocaleString("en-US")}</span>
                <TxLink hash={r.hash} />
              </li>
            ))}
          </ul>
        </section>

        <section id="yield" className="section-tight" aria-label="Yield intents">
          <h2 className="h2">Yield intents</h2>
          <p className="small muted">The user parks USDC; the solver is paid only from yield above Blend's own b_rate change over the same period. Blend testnet prices come from Blend's mock oracle, said plainly.</p>
          {q.status === "ok" && q.data.yields.length ? (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Intent</th>
                    <th className="r">Amount</th>
                    <th className="r">Got</th>
                    <th className="r">Benchmark</th>
                    <th className="r">Surplus</th>
                    <th>Solver</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {q.data.yields.map((y) => (
                    <tr key={y.id.toString()}>
                      <td className="mono">#{y.id.toString()}</td>
                      <td className="r mono">
                        {units(y.amount, 4)} {tokenName(y.token)}
                      </td>
                      <td className="r mono">{y.got > 0n ? `${units(y.got, 7)} ${tokenName(y.token)}` : "n/a"}</td>
                      <td className="r mono">{y.benchmark > 0n ? `${units(y.benchmark, 7)} ${tokenName(y.token)}` : "n/a"}</td>
                      <td className="r mono">{y.status === "Closed" ? `${units(y.surplus, 7)} ${tokenName(y.token)} (solver ${bps(y.solverBps)} of it)` : "n/a"}</td>
                      <td className="small">{y.solver ? <>{nameOf(y.solver) ?? y.solver.slice(0, 6)} <TeamRun /></> : "n/a"}</td>
                      <td>
                        <Status s={y.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : q.status === "ok" ? (
            <EmptyState art="empty-swap" title="No yield intents yet" />
          ) : null}
        </section>
      </div>
    </div>
  );
}

export function SwapDetail() {
  const { id = "" } = useParams();
  const f = useChain(`intent:${id}`, () => intentFull(id));
  const rec = REC_INTENTS[id];
  const refusals: LadderRefusal[] = (rec?.txs ?? []).filter((t) => t.expect !== "success").map((t) => ({ who: t.by ?? "", label: t.label, hash: t.hash, reason: reasonOf(t.label, t.reason) }));
  return (
    <div className="page">
      <div className="wrap">
        <nav className="crumbs" aria-label="Breadcrumb">
          <Link to="/swap">Swap</Link> <span aria-hidden="true">›</span> <span>Intent #{id}</span>
        </nav>
        <header className="sd-head">
          <h1 className="h2">Intent details</h1>
          <span className="mono small muted">#{id}</span>
          <Copy text={id} label="Copy intent id" />
          <a className="btn btn-outline btn-sm sd-ext" href={`https://stellar.expert/explorer/testnet/contract/${D.contracts.intents.contract}`} target="_blank" rel="noreferrer">
            intents contract <Icon name="ext" size={16} />
          </a>
        </header>
        <div className="tabs sd-tabs" role="tablist">
          <span className="tab active" role="tab" aria-selected="true">
            Overview
          </span>
        </div>
        {f.status === "loading" ? <SurplusReceipt state="loading" /> : null}
        {f.status === "error" ? <SurplusReceipt state="error" error={f.error} retry={f.retry} /> : null}
        {f.status === "ok" ? (
          <div className="sd-grid">
            <SurplusReceipt r={receiptFrom(f.data)} />
            <div className="sd-side">
              <BidLadder
                title={`${units(f.data.intent.amountIn, 4)} ${tokenName(f.data.intent.tokenIn)} → ${tokenName(f.data.intent.tokenOut)}`}
                status={f.data.intent.status}
                bids={f.data.bids}
                line={f.data.intent.status === "Settled" ? f.data.intent.reference : f.data.intent.signedMin}
                lineLabel={f.data.intent.status === "Settled" ? "Reference" : "Signed floor"}
                unit={tokenName(f.data.intent.tokenOut)}
                solverBps={f.data.intent.solverBps}
                winner={f.data.intent.winner}
                window={`bid ≤ L${f.data.intent.bidUntil} · fill ≤ L${f.data.intent.fillUntil}`}
                refusals={refusals}
              />
              {rec?.quote?.url ? (
                <div className="card-flat sd-quote">
                  <p className="label">Signed floor source</p>
                  <p className="small break">
                    <a href={rec.quote.url} target="_blank" rel="noreferrer">
                      Horizon strict-send
                    </a>{" "}
                    {rec.quote.fetchedAt ? `fetched ${rec.quote.fetchedAt.slice(0, 19).replace("T", " ")} UTC` : ""}
                  </p>
                  {rec.quote.path?.length ? <p className="small muted">best path via {rec.quote.path.map((p) => p.split(":")[0]).join(" → ")} (classic pools a contract cannot touch)</p> : null}
                  {rec.quote.file ? <p className="mono small muted">{rec.quote.file}</p> : null}
                </div>
              ) : null}
              {rec?.notes?.length ? (
                <div className="card-flat sd-notes">
                  <p className="label">Run notes (recorded)</p>
                  {rec.notes.map((n) => (
                    <p key={n} className="small muted">
                      {n}
                    </p>
                  ))}
                </div>
              ) : null}
              {rec?.txs.length ? (
                <div className="card-flat sd-notes">
                  <p className="label">Every tx of this intent</p>
                  <ul className="tx-list">
                    {rec.txs.map((t) => (
                      <li key={t.hash}>
                        <span className={`dot ${t.expect === "success" ? "pass" : "fail"}`} />
                        <span className="small">{t.label}</span>
                        <TxLink hash={t.hash} />
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              <p className="small muted">
                Posted by <Addr a={f.data.intent.user} />. Read live from Soroban RPC.
              </p>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
