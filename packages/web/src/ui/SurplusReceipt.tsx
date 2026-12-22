/**
 * Surplus-split receipt (the hero component). Reference and delivered on one scale,
 * the surplus hatched in kaki, the user/solver split as chips, CoW-explorer label|value
 * rows, and ONE tx link. Phone: Reference slab over Delivered slab with a seam knob.
 * States: loading, empty, error, and "REVERTED: delivered < reference".
 */
import { useMemo } from "react";
import { sha256Hex } from "@pumasi/sdk";
import { units, exact, bps } from "../data/format";
import { PAIR_CHECKS, quoteText } from "../data/recorded";
import { Addr, Copy, Icon, Status, TeamRun, TxLink } from "./primitives";
import { EmptyState, ErrorState } from "./States";

export interface ReceiptData {
  id: string;
  status: string;
  tokenIn: string;
  tokenOut: string;
  amountIn: bigint;
  quote: bigint;
  signedMin: bigint;
  quoteHash?: string;
  reference: bigint;
  delivered: bigint;
  userOut: bigint;
  solverOut: bigint;
  solverBps: number;
  ledger: number;
  postedLedger?: number;
  solver?: string | null;
  solverName?: string;
  solverTeam?: boolean;
  user?: string;
  settleTx?: string;
  legs?: { amountIn: string; pairs: string[] }[];
  quotePath?: string[];
  promisedOut?: bigint;
  source?: string;
}

const Info = ({ t }: { t: string }) => (
  <span className="info" title={t}>
    <Icon name="info" size={14} />
    <span className="sr-only">{t}</span>
  </span>
);

function Row({ k, tip, children }: { k: string; tip: string; children: React.ReactNode }) {
  return (
    <>
      <div className="k">
        <Info t={tip} />
        {k}
      </div>
      <div className="v">{children}</div>
    </>
  );
}

export function SurplusReceipt({ r, state = "ok", error, retry, variant = "full" }: { r?: ReceiptData; state?: "ok" | "loading" | "empty" | "error"; error?: string; retry?: () => void; variant?: "full" | "compact" }) {
  const quoteCheck = useMemo(() => {
    if (!r?.quoteHash) return null;
    const txt = quoteText(r.quoteHash);
    if (!txt) return { has: false, ok: false };
    return { has: true, ok: sha256Hex(txt) === r.quoteHash };
  }, [r?.quoteHash]);

  if (state === "loading")
    return (
      <div className={`receipt receipt-${variant}`} aria-busy="true">
        <div className="receipt-head">
          <p className="label">Surplus receipt</p>
        </div>
        <div className="receipt-bars">
          <div className="skeleton" style={{ height: 14, width: "40%" }} />
          <div className="skeleton" style={{ height: 14, width: "100%" }} />
        </div>
        <p className="small muted">Waiting for the winning solver's tx… reading the intents contract.</p>
      </div>
    );
  if (state === "error") return <ErrorState title="Receipt read failed" error={error ?? "unknown error"} retry={retry} />;
  if (state === "empty" || !r)
    return (
      <div className="receipt receipt-empty dots">
        <EmptyState art="empty-swap" title="No settled intents yet">
          Post one on <a href="/swap">/swap</a>; the receipt appears once the winning solver's settle tx lands.
        </EmptyState>
      </div>
    );

  const settled = r.status === "Settled";
  const reverted = r.status === "Reverted";
  const surplus = r.delivered > r.reference ? r.delivered - r.reference : 0n;
  const userSurplus = surplus - r.solverOut;
  const scale = r.delivered > r.reference ? r.delivered : r.reference || 1n;
  const refPct = Math.max(1.5, Number((r.reference * 10000n) / scale) / 100);
  const userPct = 100 - r.solverBps / 100;
  const quoteIsRef = r.quote >= r.signedMin;

  return (
    <div className={`receipt-3d receipt-3d-${variant}`}>
    <span className="receipt-sheet receipt-sheet-2" aria-hidden="true" />
    <span className="receipt-sheet receipt-sheet-1" aria-hidden="true" />
    <article className={`receipt receipt-${variant}`} aria-label={`Surplus receipt for intent #${r.id}`}>
      <header className="receipt-head">
        <p className="label">{settled ? "Settled in one transaction" : reverted ? "Settle reverted" : `Intent ${r.status.toLowerCase()}`}</p>
        <Status s={settled ? "Settled" : reverted ? "Failed" : r.status}>{settled ? "Settled" : reverted ? "Reverted: delivered < reference" : r.status}</Status>
              </header>

      <div className="receipt-pair">
        <span className="h3">
          {units(r.amountIn, 7)} {r.tokenIn} <span className="muted">→</span> {r.tokenOut}
        </span>
        {settled ? (
          <p className="receipt-surplus">
            <span className="num kaki">+{units(surplus, 2)}</span>
            <span className="unit">{r.tokenOut} more than it had to beat</span>
          </p>
        ) : null}
      </div>

      {settled ? (
        <>
          <div className="receipt-bars" role="img" aria-label={`Reference ${exact(r.reference)} ${r.tokenOut}; delivered ${exact(r.delivered)} ${r.tokenOut}`}>
            <div className="bar-row">
              <span className="bar-label">Reference</span>
              <div className="bar-track">
                <div className="bar bar-ref" style={{ width: `${refPct}%` }} />
              </div>
              <span className="bar-val mono">{units(r.reference, 2)}</span>
            </div>
            <div className="bar-row">
              <span className="bar-label">Delivered</span>
              <div className="bar-track">
                <div className="bar bar-del" style={{ ["--ref" as any]: `${(refPct / 100) * 100}%` }}>
                  <span className="bar-del-base" style={{ width: `${refPct}%` }} />
                  <span className="bar-del-surplus" style={{ left: `${refPct}%` }} />
                </div>
              </div>
              <span className="bar-val mono">{units(r.delivered, 2)}</span>
            </div>
            <div className="bar-scale mono" aria-hidden="true">
              <span>0</span>
              <span>
                {units(scale, 0)} {r.tokenOut}
              </span>
            </div>
          </div>

          <div className="receipt-slabs" aria-hidden="true">
            <div className="slab slab-ref">
              <span className="label">Reference</span>
              <span className="slab-num num">{units(r.reference, 2)}</span>
              <span className="small muted">{r.tokenOut} · max(quote, signed floor)</span>
            </div>
            <div className="slab-knob">
              <span className="kaki">+{units(surplus, 1)}</span>
            </div>
            <div className="slab slab-del">
              <span className="label">Delivered</span>
              <span className="slab-num num">{units(r.delivered, 2)}</span>
              <span className="small">{r.tokenOut} · measured by the contract</span>
            </div>
          </div>

          <div className="receipt-split">
            <span className="split-chip split-user">
              Trader +{units(userSurplus, userSurplus < 1_000_000n ? 5 : 2)} {r.tokenOut} <span className="split-pct">{userPct}%</span>
            </span>
            <span className="split-chip split-solver">
              Solver +{units(r.solverOut, r.solverOut < 1_000_000n ? 5 : 2)} {r.tokenOut} <span className="split-pct">{bps(r.solverBps)}</span>
            </span>
          </div>
          <p className="small muted receipt-total">
            The trader received {units(r.userOut, 2)} {r.tokenOut} in all.
          </p>
        </>
      ) : reverted ? (
        <p className="small muted">The contract measured less than the reference, so the whole settle reverted: no pool state, no payout. The user's escrow is untouched.</p>
      ) : (
        <p className="small muted">No settle yet. The winner must settle before ledger {r.ledger || "n/a"}; otherwise anyone can expire it and the user is refunded.</p>
      )}

      {variant === "full" ? (
        <>
        <div className="kv receipt-rows">
          <Row k="Reference" tip="max(Soroswap quote, signed floor), computed on chain in the settle tx">
            <span className="mono strong">
              {exact(r.reference)} {r.tokenOut}
            </span>
            <span className="chip chip-cobalt">= max: {quoteIsRef ? "Soroswap quote" : "signed floor"}</span>
          </Row>
          <Row k="Delivered" tip="The intents contract's own balance delta after walking the solver's legs">
            <span className="mono strong">
              {exact(r.delivered)} {r.tokenOut}
            </span>
            {r.promisedOut ? <span className="muted small">bid promised {units(r.promisedOut, 4)}</span> : null}
          </Row>
          <Row k="To user" tip="delivered − solver cut, paid in the same tx">
            <span className="mono">
              {exact(r.userOut)} {r.tokenOut}
            </span>
          </Row>
          <Row k="To solver" tip="(delivered − reference) × solver_bps / 10 000">
            <span className="mono">
              {exact(r.solverOut)} {r.tokenOut}
            </span>
            <span className="muted small">{bps(r.solverBps)} of the surplus, nothing of the reference</span>
          </Row>
          {r.solver ? (
            <Row k="Solved by" tip="The winning bid's solver, from the on-chain registry">
              <Addr a={r.solver} copy />
              {r.solverTeam && !r.solverName ? <TeamRun /> : null}
            </Row>
          ) : null}
          {r.settleTx ? (
            <Row k="Transaction" tip="The one settle tx: quote read, legs walked, delivered measured, user and solver paid, settled event emitted">
              <TxLink hash={r.settleTx} full />
              <Copy text={r.settleTx} label="Copy tx hash" />
            </Row>
          ) : null}
        </div>
        <details className="behind receipt-more">
          <summary>
            <Icon name="arrow" size={16} /> How each number was worked out
          </summary>
          <div className="kv receipt-rows">
          <Row k="Intent" tip="Swap intent id on the intents contract">
            <span className="mono">#{r.id}</span>
            {r.postedLedger ? <span className="muted small">posted at ledger {r.postedLedger.toLocaleString("en-US")}</span> : null}
          </Row>
          {r.user ? (
            <Row k="From" tip="Who escrowed amount_in (Ava's budget contract when Ava posts it)">
              <Addr a={r.user} copy />
            </Row>
          ) : null}
          <Row k="Soroswap quote" tip="router_get_amounts_out(amount_in, reference path), read by the contract at the settle ledger before it touched any pool">
            <span className="mono">
              {exact(r.quote)} {r.tokenOut}
            </span>
            <span className="muted small">at ledger {r.ledger ? r.ledger.toLocaleString("en-US") : "n/a"}</span>
          </Row>
          <Row k="Signed floor" tip="Horizon strict-send quote taken when the intent was posted, signed by the user; its sha256 is stored on chain">
            <span className="mono">
              {exact(r.signedMin)} {r.tokenOut}
            </span>
            {r.quoteHash ? (
              <span className="quote-hash">
                <span className="mono muted small">quote {r.quoteHash.slice(0, 10)}…</span>
                <Copy text={r.quoteHash} label="Copy quote hash" />
                {quoteCheck?.has ? (
                  <span className={`chip ${quoteCheck.ok ? "chip-pass" : "chip-fail"}`} title={`runs/quotes/${r.quoteHash}.json re-hashed with sha256 in your browser`}>
                    <Icon name={quoteCheck.ok ? "check" : "x"} size={14} /> {quoteCheck.ok ? "re-hashed here: match" : "hash mismatch"}
                  </span>
                ) : (
                  <span className="chip chip-muted">quote file not in runs/quotes</span>
                )}
              </span>
            ) : null}
          </Row>
          <Row k="Surplus" tip="delivered − reference">
            <span className="mono kaki strong">
              +{exact(surplus)} {r.tokenOut}
            </span>
          </Row>
          {r.legs?.length ? (
            <Row k="Route" tip="Each leg = amount + Soroswap pairs walked by the contract itself. Pair creators from stellar.expert, LP balances from Soroban RPC (runs/pools-*.json)">
              <div className="route">
                {r.legs.map((l, i) => (
                  <div key={i} className="route-leg">
                    <span className="muted small">
                      Leg {i + 1}: {units(l.amountIn, 4)} {r.tokenIn}, {l.pairs.length} hop{l.pairs.length > 1 ? "s" : ""}
                    </span>
                    {l.pairs.map((p) => {
                      const c = PAIR_CHECKS[p];
                      return (
                        <div key={p} className="route-pair">
                          <span className="chip chip-muted">pair</span>
                          <Addr a={p} plain />
                          {c ? (
                            <span className={`small ${c.ok ? "pass" : "fail"}`}>
                              created by <Addr a={c.creator} plain /> on {c.created.slice(0, 10)} · not ours · our 20 accounts hold 0 LP
                            </span>
                          ) : (
                            <span className="small muted">creator not in the recorded pools check</span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                ))}
              </div>
            </Row>
          ) : null}
          </div>
        </details>
        </>
      ) : (
        <footer className="receipt-foot">
          {r.settleTx ? <TxLink hash={r.settleTx} /> : null}
          {r.solverName ? (
            <span className="small muted">
              solved by {r.solverName} <TeamRun />
            </span>
          ) : null}
        </footer>
      )}
    </article>
    </div>
  );
}
