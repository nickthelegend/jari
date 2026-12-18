/**
 * Budget meter: a 3D dial (tick ring, porcelain sweep for what is spent today, a turned steel knob
 * whose pointer sits at spent/cap) beside recessed cap grooves, plus the Revoke switch and its
 * confirm sheet. The browser never holds the owner key: Revoke calls the agent server's owner
 * route when that server holds the owner key on this machine, otherwise it shows the CLI command.
 */
import { useEffect, useRef, useState } from "react";
import { m as motion, useReducedMotion } from "motion/react";
import { units, short } from "../data/format";
import { Addr, Icon, TxLink } from "./primitives";
import { ownerRevoke, type HealthState } from "../data/api";

export interface CapRow {
  label: string;
  spent: bigint;
  cap: bigint;
  note?: string;
}

export function Meter({ spent, cap }: { spent: bigint; cap: bigint }) {
  const p = cap > 0n ? Math.min(100, Number((spent * 1000n) / cap) / 10) : 0;
  const tone = p >= 100 ? "full" : p > 80 ? "hot" : "";
  return (
    <span className={`meter ${tone}`} role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(p)}>
      <span style={{ width: `${p}%` }} />
    </span>
  );
}

/** Spent share of the day cap as a 270 degree sweep. */
export function Dial({ spent, cap, revoked }: { spent: bigint; cap: bigint; revoked: boolean }) {
  const reduce = useReducedMotion();
  const share = revoked ? 1 : cap > 0n ? Math.min(1, Number((spent * 1000n) / cap) / 1000) : 0;
  const a = `${(share * 270).toFixed(1)}deg`;
  return (
    <motion.div
      className="dial"
      role="meter"
      aria-label="Spent today against the day cap"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(share * 100)}
      initial={reduce ? false : { ["--a" as any]: "0deg" }}
      whileInView={{ ["--a" as any]: a }}
      viewport={{ once: true }}
      transition={{ duration: 0.9, ease: [0.22, 1, 0.36, 1] }}
      style={reduce ? { ["--a" as any]: a } : undefined}
    >
      <span className="dial-ring" aria-hidden="true" />
      <span className="dial-fill" aria-hidden="true" />
      <span className="dial-knob" aria-hidden="true">
        <span className="dial-cap" />
      </span>
    </motion.div>
  );
}

export function BudgetMeter({ left, leftOf, unit, rows, revoked, balance, rail = false }: { left: bigint; leftOf: bigint; unit: string; rows: CapRow[]; revoked: boolean; balance: bigint; rail?: boolean }) {
  return (
    <div className={`bmeter ${rail ? "rail" : ""}`}>
      <div className={`btile ${revoked ? "revoked" : ""}`}>
        <Dial spent={leftOf - left} cap={leftOf} revoked={revoked} />
        <p className="label btile-label">{revoked ? "Revoked" : "Left today"}</p>
        <p className="btile-num num">
          {revoked ? "0" : units(left, 2)}
          <span className="unit">
            of {units(leftOf, 0)} {unit}
          </span>
        </p>
        <p className="btile-sub small">
          Balance in the contract: {units(balance, 4)} {unit}
        </p>
      </div>
      <ul className="caps">
        {rows.map((r) => (
          <li key={r.label} className="cap-row">
            <div className="cap-top">
              <span className="cap-label">{r.label}</span>
              <span className="cap-num">
                <span className="cap-spent">{units(r.spent, 2)}</span>
                <span className="muted"> / {units(r.cap, 2)} {unit}</span>
              </span>
            </div>
            <Meter spent={r.spent} cap={r.cap} />
            {r.note ? <p className="small muted cap-note">{r.note}</p> : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function RevokeButton({ budgetId, owner, health, disabled }: { budgetId: string; owner: string; health: HealthState; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="btn btn-danger revoke-btn" onClick={() => setOpen(true)} disabled={disabled} aria-haspopup="dialog">
        <span className={`kill ${disabled ? "off" : ""}`} aria-hidden="true">
          <span className="kill-track">
            <span className="kill-thumb" />
          </span>
        </span>
        {disabled ? "Agent access revoked" : "Revoke agent access"}
      </button>
      {open ? <RevokeSheet budgetId={budgetId} owner={owner} health={health} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function RevokeSheet({ budgetId, owner, health, onClose }: { budgetId: string; owner: string; health: HealthState; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [st, setSt] = useState<{ s: "idle" | "sending" | "done" | "error"; msg?: string; tx?: string; returned?: string }>({ s: "idle" });
  useEffect(() => {
    const d = ref.current;
    d?.showModal();
    const close = () => onClose();
    d?.addEventListener("close", close);
    return () => d?.removeEventListener("close", close);
  }, [onClose]);
  const server = health.state === "up" && health.health.owner === "ready" && health.health.contracts?.budget === budgetId;
  const cli = `stellar contract invoke --id ${budgetId} --source pumasi-owner --network testnet -- revoke`;
  return (
    <dialog ref={ref} className="sheet" aria-labelledby="revoke-title">
      <div className="sheet-body">
        <p className="label fail">Owner action · one tx · cannot be undone</p>
        <h2 id="revoke-title" className="h2">
          Revoke Ava's budget
        </h2>
        <p className="small muted">
          The budget contract stops every new spend at once, sends its idle USDC to the owner and calls <code className="kbd">close_start</code> on each channel it opened. Payees may still settle commitments signed before the revoke during the refund wait; <code className="kbd">finalize</code> then returns the rest and <code className="kbd">sweep</code> sends late refunds to the owner.
        </p>
        <div className="sheet-call">
          <p className="label">Exact contract call</p>
          <pre className="cmd mono break">
            budget({short(budgetId, 6, 6)}).revoke(){"\n"}auth: owner {short(owner, 6, 6)} (require_auth){"\n"}network: Stellar testnet
          </pre>
        </div>
        {server ? (
          <p className="small">
            The agent server at this address holds the owner key and accepts the owner role from this machine ({health.state === "up" ? health.health.ownerRoute : ""}). Confirming sends the tx from that server, not from this browser.
          </p>
        ) : (
          <div className="sheet-cli">
            <p className="small">
              {health.state === "up"
                ? health.health.owner !== "ready"
                  ? `The agent server is up but has no owner key (${health.health.owner}).`
                  : "The agent server spends through a different budget, so it cannot revoke this one."
                : "No agent server with the owner role is reachable, and this browser never holds the owner key."}{" "}
              Run this as the owner:
            </p>
            <pre className="cmd mono break">
              <span aria-hidden="true">$ </span>
              {cli}
            </pre>
          </div>
        )}
        {st.s === "error" ? (
          <p className="small fail" role="alert">
            Revoke failed: {st.msg}
          </p>
        ) : null}
        {st.s === "done" ? (
          <p className="small pass" role="status">
            Revoked. {st.returned} back to the owner. <TxLink hash={st.tx!} />
          </p>
        ) : null}
        <div className="sheet-actions">
          <button type="button" className="btn btn-outline" onClick={() => ref.current?.close()}>
            {st.s === "done" ? "Close" : "Cancel"}
          </button>
          {server && st.s !== "done" ? (
            <button
              type="button"
              className="btn btn-danger-solid"
              disabled={st.s === "sending"}
              onClick={async () => {
                setSt({ s: "sending" });
                try {
                  const r = await ownerRevoke(budgetId);
                  setSt({ s: "done", tx: r.tx.hash, returned: r.returned });
                } catch (e) {
                  setSt({ s: "error", msg: (e as Error).message });
                }
              }}
            >
              {st.s === "sending" ? "Sending revoke…" : "Revoke now"}
            </button>
          ) : null}
        </div>
        <p className="small muted">
          Owner on chain: <Addr a={owner} plain />
        </p>
      </div>
    </dialog>
  );
}
